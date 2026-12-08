//! Desktop shell around the deployed web app: tray icon, watched folders, "Open with",
//! start with the session, notifications. The web app keeps doing every API call with the
//! user's own token; this side only finds files and hands their bytes over.

mod store;
mod watcher;

use serde::Serialize;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use store::{AfterSend, Entry, Folder, Status, Store};
use tauri::ipc::{CapabilityBuilder, Response};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use watcher::Watch;

/// Commands the web app may call (same list as build.rs).
const COMMANDS: [&str; 16] = [
    "desktop_info",
    "list_folders",
    "add_folder",
    "update_folder",
    "remove_folder",
    "set_paused",
    "pending_files",
    "activity",
    "read_file",
    "mark_result",
    "retry",
    "rescan",
    "take_launched",
    "set_review_count",
    "notify",
    "set_autostart",
];

const DEFAULT_URL: &str = match option_env!("PIECES_APP_URL") {
    Some(u) => u,
    None => "http://localhost:5173",
};

struct AppState {
    store: Arc<Mutex<Store>>,
    watch: Watch,
    /// Files opened with the app; only these and pending files may be read by the web page.
    launched: Mutex<Vec<PathBuf>>,
    readable: Mutex<HashSet<PathBuf>>,
    tray_count: MenuItem<Wry>,
    tray_pause: MenuItem<Wry>,
}

#[derive(Serialize)]
struct Info {
    version: String,
    platform: &'static str,
    app_url: String,
    paused: bool,
    autostart: bool,
}

#[derive(Serialize)]
struct FolderView {
    #[serde(flatten)]
    folder: Folder,
    exists: bool,
    pending: usize,
    sent: usize,
    errors: usize,
}

#[derive(Serialize, Clone)]
struct Launched {
    path: PathBuf,
    name: String,
}

type Res<T> = Result<T, String>;

fn app_url(store: &Store) -> String {
    std::env::var("PIECES_APP_URL")
        .ok()
        .or_else(|| store.app_url.clone())
        .unwrap_or_else(|| DEFAULT_URL.to_string())
}

fn changed(app: &AppHandle) {
    let _ = app.emit("watch:changed", ());
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn refresh_pause_label(state: &AppState) {
    let paused = state.store.lock().unwrap().paused;
    let _ = state.tray_pause.set_text(if paused {
        "Reprendre la surveillance"
    } else {
        "Mettre en pause la surveillance"
    });
}

/* ---------------- Commands called by the web app ---------------- */

#[tauri::command]
fn desktop_info(app: AppHandle, state: tauri::State<AppState>) -> Info {
    let s = state.store.lock().unwrap();
    Info {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS,
        app_url: app_url(&s),
        paused: s.paused,
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
    }
}

#[tauri::command]
fn list_folders(state: tauri::State<AppState>) -> Vec<FolderView> {
    let s = state.store.lock().unwrap();
    s.folders
        .iter()
        .map(|f| {
            let mine = s.entries.iter().filter(|e| e.folder_id == f.id);
            let count = |st: Status| mine.clone().filter(|e| e.status == st).count();
            FolderView {
                folder: f.clone(),
                exists: f.path.is_dir(),
                pending: count(Status::Pending),
                sent: count(Status::Sent),
                errors: count(Status::Error),
            }
        })
        .collect()
}

/// Opens the system folder picker, then starts watching the chosen folder.
#[tauri::command]
async fn add_folder(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    family: String,
    after_send: AfterSend,
    include_existing: bool,
) -> Res<Option<Folder>> {
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Choisir le dossier à surveiller")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let folder = {
        let mut s = state.store.lock().unwrap();
        if s.folders.iter().any(|f| f.path == path) {
            return Err("Ce dossier est déjà surveillé".into());
        }
        let folder = Folder {
            id: format!("f{}", store::now()),
            path,
            family,
            after_send,
            paused: false,
            since: if include_existing { 0 } else { store::now() },
        };
        s.folders.push(folder.clone());
        s.save();
        folder
    };
    state.watch.reconfigure();
    changed(&app);
    Ok(Some(folder))
}

#[tauri::command]
fn update_folder(
    app: AppHandle,
    state: tauri::State<AppState>,
    id: String,
    family: Option<String>,
    after_send: Option<AfterSend>,
    paused: Option<bool>,
) -> Res<()> {
    {
        let mut s = state.store.lock().unwrap();
        let f = s
            .folders
            .iter_mut()
            .find(|f| f.id == id)
            .ok_or("Dossier introuvable")?;
        if let Some(v) = family {
            f.family = v;
        }
        if let Some(v) = after_send {
            f.after_send = v;
        }
        if let Some(v) = paused {
            f.paused = v;
        }
        // Pending files keep the family of their folder.
        let fam = f.family.clone();
        for e in s
            .entries
            .iter_mut()
            .filter(|e| e.folder_id == id && e.status == Status::Pending)
        {
            e.family = fam.clone();
        }
        s.save();
    }
    state.watch.reconfigure();
    changed(&app);
    Ok(())
}

#[tauri::command]
fn remove_folder(app: AppHandle, state: tauri::State<AppState>, id: String) {
    {
        let mut s = state.store.lock().unwrap();
        s.folders.retain(|f| f.id != id);
        s.entries
            .retain(|e| !(e.folder_id == id && e.status == Status::Pending));
        s.save();
    }
    state.watch.reconfigure();
    changed(&app);
}

#[tauri::command]
fn set_paused(app: AppHandle, state: tauri::State<AppState>, paused: bool) {
    {
        let mut s = state.store.lock().unwrap();
        s.paused = paused;
        s.save();
    }
    refresh_pause_label(&state);
    state.watch.reconfigure();
    changed(&app);
}

#[tauri::command]
fn pending_files(state: tauri::State<AppState>) -> Vec<Entry> {
    state.store.lock().unwrap().pending()
}

#[tauri::command]
fn activity(state: tauri::State<AppState>, limit: Option<usize>) -> Vec<Entry> {
    let s = state.store.lock().unwrap();
    let mut items = s.entries.clone();
    items.sort_by_key(|e| std::cmp::Reverse(e.updated_at));
    items.truncate(limit.unwrap_or(100));
    items
}

/// Bytes of a file the web app is about to upload. Only pending or launched files can be read:
/// the page never gets general access to the disk.
#[tauri::command]
fn read_file(state: tauri::State<AppState>, path: PathBuf) -> Res<Response> {
    let allowed = state.store.lock().unwrap().is_pending(&path)
        || state.readable.lock().unwrap().contains(&path);
    if !allowed {
        return Err("Accès refusé à ce fichier".into());
    }
    std::fs::read(&path)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn mark_result(
    app: AppHandle,
    state: tauri::State<AppState>,
    path: PathBuf,
    status: Status,
    document_id: Option<String>,
    error: Option<String>,
) -> Res<()> {
    if !matches!(status, Status::Sent | Status::Error) {
        return Err("Statut invalide".into());
    }
    {
        let mut s = state.store.lock().unwrap();
        s.record(&path, status, document_id, error)?;
        s.save();
    }
    changed(&app);
    Ok(())
}

#[tauri::command]
fn retry(app: AppHandle, state: tauri::State<AppState>, path: PathBuf) -> bool {
    let ok = {
        let mut s = state.store.lock().unwrap();
        let ok = s.retry(&path);
        s.save();
        ok
    };
    changed(&app);
    ok
}

#[tauri::command]
fn rescan(state: tauri::State<AppState>) {
    state.watch.rescan();
}

#[tauri::command]
fn take_launched(state: tauri::State<AppState>) -> Vec<Launched> {
    state
        .launched
        .lock()
        .unwrap()
        .drain(..)
        .map(|p| Launched {
            name: p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            path: p,
        })
        .collect()
}

#[tauri::command]
fn set_review_count(app: AppHandle, state: tauri::State<AppState>, count: u32) {
    let label = match count {
        0 => "Aucune pièce à valider".to_string(),
        1 => "1 pièce à valider".to_string(),
        n => format!("{n} pièces à valider"),
    };
    let _ = state.tray_count.set_text(&label);
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(format!("Pièces justificatives — {label}")));
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_badge_count(if count > 0 { Some(count as i64) } else { None });
    }
}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) {
    let _ = app.notification().builder().title(title).body(body).show();
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Res<bool> {
    let l = app.autolaunch();
    if enabled { l.enable() } else { l.disable() }.map_err(|e| e.to_string())?;
    l.is_enabled().map_err(|e| e.to_string())
}

/* ---------------- Files opened with the app ---------------- */

fn open_files(app: &AppHandle, paths: Vec<PathBuf>) {
    let files: Vec<PathBuf> = paths
        .into_iter()
        .filter(|p| p.is_file() && store::is_candidate(p))
        .collect();
    if files.is_empty() {
        return;
    }
    let state = app.state::<AppState>();
    state.readable.lock().unwrap().extend(files.iter().cloned());
    state.launched.lock().unwrap().extend(files);
    show_main(app);
    let _ = app.emit("launch:files", ());
}

fn args_to_paths(args: &[String]) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(PathBuf::from)
        .collect()
}

/* ---------------- App ---------------- */

pub fn run() {
    let app = tauri::Builder::default()
        // Must come first: a second launch (e.g. "Open with") is forwarded to the running app.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            show_main(app);
            open_files(app, args_to_paths(&argv));
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            desktop_info,
            list_folders,
            add_folder,
            update_folder,
            remove_folder,
            set_paused,
            pending_files,
            activity,
            read_file,
            mark_result,
            retry,
            rescan,
            take_launched,
            set_review_count,
            notify,
            set_autostart
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = app.path().app_data_dir()?;
            let store = Arc::new(Mutex::new(Store::load(data_dir.join("state.json"))));
            let url = app_url(&store.lock().unwrap());

            let watch_handle = handle.clone();
            let watch = Watch::start(store.clone(), move |_pending| changed(&watch_handle));

            // Tray icon: the app keeps watching folders when its window is closed.
            let open = MenuItem::with_id(
                app,
                "open",
                "Ouvrir Pièces justificatives",
                true,
                None::<&str>,
            )?;
            let count = MenuItem::with_id(app, "count", "Pièces à valider…", false, None::<&str>)?;
            let pause = MenuItem::with_id(
                app,
                "pause",
                "Mettre en pause la surveillance",
                true,
                None::<&str>,
            )?;
            let quit = MenuItem::with_id(app, "quit", "Quitter", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &open,
                    &count,
                    &PredefinedMenuItem::separator(app)?,
                    &pause,
                    &PredefinedMenuItem::separator(app)?,
                    &quit,
                ],
            )?;
            TrayIconBuilder::with_id("main")
                .icon(
                    app.default_window_icon()
                        .cloned()
                        .ok_or("icône manquante")?,
                )
                .tooltip("Pièces justificatives")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    "pause" => {
                        let state = app.state::<AppState>();
                        let paused = !state.store.lock().unwrap().paused;
                        set_paused(app.clone(), state, paused);
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            app.manage(AppState {
                store,
                watch,
                launched: Mutex::new(vec![]),
                readable: Mutex::new(HashSet::new()),
                tray_count: count,
                tray_pause: pause,
            });
            refresh_pause_label(&app.state::<AppState>());

            // The deployed web app may call our commands; no other site can.
            let parsed = url::Url::parse(&url)
                .map_err(|e| format!("Adresse de l'app invalide ({url}) : {e}"))?;
            let pattern = format!("{}/*", parsed.origin().ascii_serialization());
            let mut capability = CapabilityBuilder::new("web-app")
                .remote(pattern)
                .window("main")
                .permission("core:default");
            for cmd in COMMANDS {
                capability = capability.permission(format!("allow-{}", cmd.replace('_', "-")));
            }
            app.add_capability(capability)?;

            let minimized = std::env::args().any(|a| a == "--minimized");
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(parsed))
                .title("Pièces justificatives")
                .inner_size(1360.0, 860.0)
                .min_inner_size(960.0, 640.0)
                .visible(!minimized)
                .build()?;
            let win = window.clone();
            window.on_window_event(move |event| {
                // Closing the window keeps the app in the tray so folders stay watched.
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = win.hide();
                }
            });

            open_files(
                &handle,
                args_to_paths(&std::env::args().collect::<Vec<_>>()),
            );
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("impossible de démarrer l'application");

    app.run(|_app, event| {
        // macOS delivers "Open with" as an event rather than command-line arguments.
        #[cfg(target_os = "macos")]
        if let RunEvent::Opened { urls } = &event {
            open_files(
                _app,
                urls.iter().filter_map(|u| u.to_file_path().ok()).collect(),
            );
        }
        if let RunEvent::ExitRequested { api, code, .. } = &event {
            // Last window hidden is not a reason to quit; "Quitter" in the tray passes a code.
            if code.is_none() {
                api.prevent_exit();
            }
        }
    });
}
