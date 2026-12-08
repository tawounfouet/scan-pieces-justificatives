//! Watches the configured folders. File-system events give speed; a rescan every minute
//! catches what events miss (network shares, files copied while the app was closed).
//! A file is only considered once its size has stopped changing: copiers and browsers
//! write in several passes.

use crate::store::{is_candidate, Store};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

const SETTLE: Duration = Duration::from_secs(2);
const RESCAN: Duration = Duration::from_secs(60);
const TICK: Duration = Duration::from_millis(700);

enum Msg {
    Fs(notify::Result<notify::Event>),
    Reconfigure,
    Rescan,
}

#[derive(Clone)]
pub struct Watch {
    tx: Sender<Msg>,
}

impl Watch {
    /// Starts the watcher thread. `on_new` receives the number of pending files after new ones arrive.
    pub fn start(store: Arc<Mutex<Store>>, on_new: impl Fn(usize) + Send + 'static) -> Watch {
        let (tx, rx) = channel::<Msg>();
        let fs_tx = tx.clone();
        thread::spawn(move || {
            let mut watcher: Option<RecommendedWatcher> = notify::recommended_watcher(move |res| {
                let _ = fs_tx.send(Msg::Fs(res));
            })
            .ok();
            let mut watched: Vec<PathBuf> = vec![];
            let mut settling: HashMap<PathBuf, (u64, Instant)> = HashMap::new();
            let mut seen: HashSet<(PathBuf, u64, u64)> = HashSet::new();
            let mut last_scan: Option<Instant> = None;

            let apply = |watcher: &mut Option<RecommendedWatcher>, watched: &mut Vec<PathBuf>| {
                let wanted: Vec<PathBuf> = store
                    .lock()
                    .unwrap()
                    .active_folders()
                    .into_iter()
                    .map(|f| f.path)
                    .collect();
                if let Some(w) = watcher.as_mut() {
                    for p in watched.iter().filter(|p| !wanted.contains(p)) {
                        let _ = w.unwatch(p);
                    }
                    for p in wanted.iter().filter(|p| !watched.contains(p)) {
                        // A share that refuses events is still covered by the periodic rescan.
                        let _ = w.watch(p, RecursiveMode::NonRecursive);
                    }
                }
                *watched = wanted;
            };
            apply(&mut watcher, &mut watched);

            loop {
                let mut rescan_now = false;
                match rx.recv_timeout(TICK) {
                    Ok(Msg::Fs(Ok(event))) => {
                        for p in event.paths {
                            if is_candidate(&p) {
                                let len = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                                settling.insert(p, (len, Instant::now()));
                            }
                        }
                    }
                    Ok(Msg::Fs(Err(_))) => rescan_now = true,
                    Ok(Msg::Reconfigure) => {
                        apply(&mut watcher, &mut watched);
                        seen.clear();
                        rescan_now = true;
                    }
                    Ok(Msg::Rescan) => rescan_now = true,
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => break,
                }

                if rescan_now || last_scan.is_none_or(|t| t.elapsed() >= RESCAN) {
                    last_scan = Some(Instant::now());
                    for dir in &watched {
                        let Ok(read) = fs::read_dir(dir) else {
                            continue;
                        };
                        for item in read.flatten() {
                            let p = item.path();
                            let Ok(meta) = item.metadata() else { continue };
                            if !meta.is_file() || !is_candidate(&p) || settling.contains_key(&p) {
                                continue;
                            }
                            let mtime = meta
                                .modified()
                                .ok()
                                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                .map(|d| d.as_secs())
                                .unwrap_or(0);
                            if seen.insert((p.clone(), meta.len(), mtime)) {
                                // Seen stable since the last pass: eligible as soon as it is checked again.
                                settling.insert(p, (meta.len(), Instant::now() - SETTLE));
                            }
                        }
                    }
                }

                let mut ready = vec![];
                settling.retain(|p, (len, since)| match fs::metadata(p) {
                    Err(_) => false,
                    Ok(meta) if meta.len() != *len => {
                        *len = meta.len();
                        *since = Instant::now();
                        true
                    }
                    Ok(_) if since.elapsed() >= SETTLE && fs::File::open(p).is_ok() => {
                        ready.push(p.clone());
                        false
                    }
                    Ok(_) => true,
                });
                if !ready.is_empty() {
                    let mut s = store.lock().unwrap();
                    let added = ready.iter().filter(|p| s.consider(p)).count();
                    if added > 0 {
                        s.save();
                        let pending = s.pending().len();
                        drop(s);
                        on_new(pending);
                    }
                }
            }
        });
        Watch { tx }
    }

    /// Folder list or pause state changed.
    pub fn reconfigure(&self) {
        let _ = self.tx.send(Msg::Reconfigure);
    }

    pub fn rescan(&self) {
        let _ = self.tx.send(Msg::Rescan);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{AfterSend, Folder};
    use std::sync::mpsc;

    #[test]
    fn detects_a_new_file_once_it_is_fully_written() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::load(dir.path().join("state.json"));
        let watched = dir.path().join("Scans");
        fs::create_dir_all(&watched).unwrap();
        s.folders.push(Folder {
            id: "f".into(),
            path: watched.clone(),
            family: "purchase".into(),
            after_send: AfterSend::Keep,
            paused: false,
            since: 0,
        });
        let store = Arc::new(Mutex::new(s));
        let (tx, rx) = mpsc::channel();
        let _w = Watch::start(store.clone(), move |n| {
            let _ = tx.send(n);
        });
        thread::sleep(Duration::from_millis(300));
        // Written in two passes, like a copier: must not be picked up half-written.
        let f = watched.join("scan_0001.pdf");
        fs::write(&f, b"%PDF-1.4 part one").unwrap();
        thread::sleep(Duration::from_millis(800));
        fs::write(&f, b"%PDF-1.4 part one and part two").unwrap();
        fs::write(watched.join("notes.txt"), b"ignored").unwrap();
        let pending = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("file detected");
        assert_eq!(pending, 1);
        let s = store.lock().unwrap();
        assert_eq!(s.entries.len(), 1);
        assert_eq!(s.entries[0].size, 30);
        assert_eq!(s.entries[0].family, "purchase");
    }
}
