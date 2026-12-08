//! Watched folders and the ledger of files already seen, saved as JSON in the app data folder.
//! The ledger is keyed by content (SHA-256): a file renamed, copied or scanned twice is sent once.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const SENT_DIR: &str = "Envoyées";
const MAX_ENTRIES: usize = 1000;
const EXTENSIONS: [&str; 4] = ["pdf", "jpg", "jpeg", "png"];

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AfterSend {
    Keep,
    Move,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Folder {
    pub id: String,
    pub path: PathBuf,
    /// Family hint sent with each file ("auto" lets the backend classify).
    pub family: String,
    pub after_send: AfterSend,
    pub paused: bool,
    /// Files older than this (seconds since epoch) were already there and are not sent.
    pub since: u64,
}

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Pending,
    Sent,
    Error,
    /// Same content as a file already sent: not sent again.
    Skipped,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Entry {
    pub path: PathBuf,
    pub name: String,
    pub folder_id: String,
    pub family: String,
    pub sha256: String,
    pub size: u64,
    pub status: Status,
    pub document_id: Option<String>,
    pub error: Option<String>,
    pub moved_to: Option<PathBuf>,
    pub detected_at: u64,
    pub updated_at: u64,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Store {
    pub folders: Vec<Folder>,
    pub entries: Vec<Entry>,
    pub paused: bool,
    /// Set by IT in settings to point the app at the deployed web app.
    pub app_url: Option<String>,
    #[serde(skip)]
    file: Option<PathBuf>,
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// PDF or image, not hidden, not an Office lock file or a partial download.
pub fn is_candidate(path: &Path) -> bool {
    let name = match path.file_name().and_then(|n| n.to_str()) {
        Some(n) => n,
        None => return false,
    };
    if name.starts_with('.') || name.starts_with("~$") {
        return false;
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    EXTENSIONS.contains(&ext.as_str())
}

pub fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut f = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

fn modified_secs(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

impl Store {
    pub fn load(file: PathBuf) -> Store {
        let mut s: Store = fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        s.file = Some(file);
        s
    }

    /// Atomic write: a crash never leaves a half-written ledger.
    pub fn save(&self) {
        let Some(file) = &self.file else { return };
        if let Some(dir) = file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let tmp = file.with_extension("tmp");
        if let Ok(json) = serde_json::to_vec_pretty(self) {
            if fs::write(&tmp, json).is_ok() {
                let _ = fs::rename(&tmp, file);
            }
        }
    }

    pub fn folder_of(&self, path: &Path) -> Option<&Folder> {
        let parent = path.parent()?;
        self.folders.iter().find(|f| f.path == parent)
    }

    pub fn active_folders(&self) -> Vec<Folder> {
        if self.paused {
            return vec![];
        }
        self.folders.iter().filter(|f| !f.paused).cloned().collect()
    }

    pub fn pending(&self) -> Vec<Entry> {
        let active: Vec<String> = self.active_folders().into_iter().map(|f| f.id).collect();
        self.entries
            .iter()
            .filter(|e| e.status == Status::Pending && active.contains(&e.folder_id))
            .cloned()
            .collect()
    }

    pub fn is_pending(&self, path: &Path) -> bool {
        self.entries
            .iter()
            .any(|e| e.status == Status::Pending && e.path == path)
    }

    /// Records a settled file. Returns true when it became a new pending entry.
    pub fn consider(&mut self, path: &Path) -> bool {
        let Some(folder) = self.folder_of(path).cloned() else {
            return false;
        };
        if !is_candidate(path) {
            return false;
        }
        let Ok(meta) = fs::metadata(path) else {
            return false;
        };
        if !meta.is_file() || meta.len() == 0 {
            return false;
        }
        if modified_secs(&meta) < folder.since {
            return false; // was already in the folder when it started being watched
        }
        let Ok(sha) = sha256_file(path) else {
            return false;
        };
        // Same path, same content: already known whatever its status.
        if self
            .entries
            .iter()
            .any(|e| e.path == path && e.sha256 == sha)
        {
            return false;
        }
        let duplicate = self
            .entries
            .iter()
            .any(|e| e.sha256 == sha && matches!(e.status, Status::Pending | Status::Sent));
        let t = now();
        self.entries.push(Entry {
            path: path.to_path_buf(),
            name: path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            folder_id: folder.id.clone(),
            family: folder.family.clone(),
            sha256: sha,
            size: meta.len(),
            status: if duplicate {
                Status::Skipped
            } else {
                Status::Pending
            },
            document_id: None,
            error: duplicate.then(|| "Contenu identique à un fichier déjà envoyé".to_string()),
            moved_to: None,
            detected_at: t,
            updated_at: t,
        });
        self.trim();
        !duplicate
    }

    /// Result reported by the web app after the upload. Moves the file when the folder asks for it.
    pub fn record(
        &mut self,
        path: &Path,
        status: Status,
        document_id: Option<String>,
        error: Option<String>,
    ) -> Result<(), String> {
        let after_send = self.folder_of(path).map(|f| f.after_send);
        let entry = self
            .entries
            .iter_mut()
            .rev()
            .find(|e| e.path == path && e.status == Status::Pending)
            .ok_or_else(|| "Fichier inconnu ou déjà traité".to_string())?;
        entry.status = status;
        entry.document_id = document_id;
        entry.error = error;
        entry.updated_at = now();
        if status == Status::Sent && after_send == Some(AfterSend::Move) {
            match move_to_sent(path) {
                Ok(dest) => entry.moved_to = Some(dest),
                Err(e) => entry.error = Some(format!("Envoyé, mais non déplacé : {e}")),
            }
        }
        Ok(())
    }

    pub fn retry(&mut self, path: &Path) -> bool {
        match self
            .entries
            .iter_mut()
            .rev()
            .find(|e| e.path == path && e.status == Status::Error)
        {
            Some(e) if e.path.exists() => {
                e.status = Status::Pending;
                e.error = None;
                e.updated_at = now();
                true
            }
            _ => false,
        }
    }

    fn trim(&mut self) {
        if self.entries.len() <= MAX_ENTRIES {
            return;
        }
        let excess = self.entries.len() - MAX_ENTRIES;
        let mut removed = 0;
        self.entries.retain(|e| {
            if removed < excess && e.status != Status::Pending {
                removed += 1;
                false
            } else {
                true
            }
        });
    }
}

/// Moves a sent file into the folder's "Envoyées" subfolder, without overwriting anything.
pub fn move_to_sent(path: &Path) -> std::io::Result<PathBuf> {
    let parent = path
        .parent()
        .ok_or_else(|| std::io::Error::other("dossier introuvable"))?;
    let dir = parent.join(SENT_DIR);
    fs::create_dir_all(&dir)?;
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|s| format!(".{}", s.to_string_lossy()))
        .unwrap_or_default();
    let mut dest = dir.join(format!("{stem}{ext}"));
    let mut n = 2;
    while dest.exists() {
        dest = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    fs::rename(path, &dest)
        .or_else(|_| fs::copy(path, &dest).and_then(|_| fs::remove_file(path)))?;
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store_with(dir: &Path, after: AfterSend) -> Store {
        let mut s = Store::load(dir.join("state.json"));
        s.folders.push(Folder {
            id: "f1".into(),
            path: dir.to_path_buf(),
            family: "auto".into(),
            after_send: after,
            paused: false,
            since: 0,
        });
        s
    }

    #[test]
    fn candidates() {
        assert!(is_candidate(Path::new("/x/Facture ACME.PDF")));
        assert!(is_candidate(Path::new("/x/ticket.jpeg")));
        assert!(!is_candidate(Path::new("/x/~$rapport.pdf")));
        assert!(!is_candidate(Path::new("/x/.scan.pdf")));
        assert!(!is_candidate(Path::new("/x/scan.pdf.crdownload")));
        assert!(!is_candidate(Path::new("/x/notes.docx")));
    }

    #[test]
    fn same_content_is_sent_once() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = store_with(dir.path(), AfterSend::Keep);
        let a = dir.path().join("a.pdf");
        let b = dir.path().join("copie de a.pdf");
        fs::write(&a, b"%PDF-1.4 facture").unwrap();
        fs::write(&b, b"%PDF-1.4 facture").unwrap();
        assert!(s.consider(&a));
        assert!(!s.consider(&a), "same file seen twice");
        assert!(!s.consider(&b), "same content under another name");
        assert_eq!(s.pending().len(), 1);
        assert_eq!(
            s.entries
                .iter()
                .filter(|e| e.status == Status::Skipped)
                .count(),
            1
        );
    }

    #[test]
    fn ignores_files_older_than_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = store_with(dir.path(), AfterSend::Keep);
        s.folders[0].since = now() + 3600;
        let a = dir.path().join("ancien.pdf");
        fs::write(&a, b"%PDF ancien").unwrap();
        assert!(!s.consider(&a));
    }

    #[test]
    fn sent_files_move_to_subfolder_without_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = store_with(dir.path(), AfterSend::Move);
        fs::create_dir_all(dir.path().join(SENT_DIR)).unwrap();
        fs::write(dir.path().join(SENT_DIR).join("scan.pdf"), b"older").unwrap();
        let a = dir.path().join("scan.pdf");
        fs::write(&a, b"%PDF nouveau").unwrap();
        assert!(s.consider(&a));
        s.record(&a, Status::Sent, Some("doc_1".into()), None)
            .unwrap();
        let e = &s.entries[0];
        assert_eq!(e.status, Status::Sent);
        assert_eq!(
            e.moved_to.as_deref(),
            Some(dir.path().join(SENT_DIR).join("scan (2).pdf").as_path())
        );
        assert!(!a.exists());
        assert!(
            s.record(&a, Status::Sent, None, None).is_err(),
            "a result is recorded once"
        );
    }

    #[test]
    fn paused_folders_have_no_pending_and_errors_can_be_retried() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = store_with(dir.path(), AfterSend::Keep);
        let a = dir.path().join("a.png");
        fs::write(&a, b"png").unwrap();
        assert!(s.consider(&a));
        s.paused = true;
        assert!(s.pending().is_empty());
        s.paused = false;
        s.record(&a, Status::Error, None, Some("refusé".into()))
            .unwrap();
        assert!(s.pending().is_empty());
        assert!(s.retry(&a));
        assert_eq!(s.pending().len(), 1);
    }

    #[test]
    fn saves_and_reloads() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = store_with(dir.path(), AfterSend::Keep);
        let a = dir.path().join("a.pdf");
        fs::write(&a, b"x").unwrap();
        s.consider(&a);
        s.save();
        let back = Store::load(dir.path().join("state.json"));
        assert_eq!(back.folders.len(), 1);
        assert_eq!(back.entries.len(), 1);
    }
}
