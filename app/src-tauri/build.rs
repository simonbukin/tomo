const COMMANDS: &[&str] = &[
    "rpc",
    "daemon_connected",
    "daemon_start",
    "clipboard_image",
    "open_folder",
    "splash_ready",
    "remember_scheme",
];

fn main() {
    let attributes = tauri_build::Attributes::default().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
    tauri_build::try_build(attributes).expect("tauri build");
}
