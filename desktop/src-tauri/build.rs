fn main() {
    // Declaring the app's commands generates one "allow-<command>" permission each, which the
    // capability granted to the web app's origin lists (see lib.rs).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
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
        ]),
    ))
    .expect("échec de la préparation du build Tauri")
}
