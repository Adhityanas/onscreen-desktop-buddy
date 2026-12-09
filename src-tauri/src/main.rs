// Hide the console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop;

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const HOTKEY: &str = "ctrl+alt+p";

/// Hide the pet, or bring it back and drop it in at the cursor.
fn toggle_pet(app: &AppHandle) {
    let Some(win) = app.get_webview_window("pet") else { return };
    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
    } else {
        let _ = win.show();
        let _ = win.set_always_on_top(true);
        let _ = app.emit("summon", desktop::cursor());
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle_pet(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![desktop::get_env, desktop::get_cursor])
        .setup(|app| {
            if let Some(win) = app.get_webview_window("pet") {
                #[cfg(windows)]
                if let Ok(hwnd) = win.hwnd() {
                    desktop::no_activate(hwnd.0 as _);
                }
                let _ = win;
            }

            if let Err(e) = app.global_shortcut().register(HOTKEY) {
                eprintln!("could not register hotkey {HOTKEY}: {e}");
            }

            let toggle = MenuItem::with_id(app, "toggle", "Hide / Summon   (Ctrl+Alt+P)", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&toggle, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("bundle icon").clone())
                .tooltip("Desktop Buddy")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "toggle" => toggle_pet(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Desktop Buddy");
}
