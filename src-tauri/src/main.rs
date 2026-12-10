// Hide the console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop;
mod tools; // Phase 4 placeholder

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, PhysicalPosition,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const HOTKEY: &str = "ctrl+alt+p";
/// Logical px between the pet's feet and the window bottom (FOOT_PAD in src/pet/render.ts).
const FOOT_PAD: f64 = 6.0;
/// Summon drops the cat in from this far above the cursor (config.summon.dropFrom).
const DROP_FROM: f64 = 60.0;

/// Hide the pet, or bring it back with its entrance just above the cursor.
fn toggle_pet(app: &AppHandle) {
    let Some(win) = app.get_webview_window("pet") else { return };
    if win.is_visible().unwrap_or(false) {
        // The frontend wipes the canvas and stops its loop while hidden.
        let _ = app.emit("hidden", ());
        let _ = win.hide();
        return;
    }
    let c = desktop::cursor();
    // Move the window to where the cat will appear *before* showing it, so it
    // never flashes at its old spot for a frame.
    if let (Ok(size), Ok(scale)) = (win.outer_size(), win.scale_factor()) {
        let foot_y = c.y as f64 - DROP_FROM * scale;
        let x = c.x - size.width as i32 / 2;
        let y = (foot_y + (FOOT_PAD * scale).round()) as i32 - size.height as i32;
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
    let _ = win.show();
    let _ = win.set_always_on_top(true);
    let _ = app.emit("summon", c);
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
        // Off by default: nothing is registered until the tray checkbox is ticked.
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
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

            let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);
            let toggle = MenuItem::with_id(app, "toggle", "Hide / Summon   (Ctrl+Alt+P)", true, None::<&str>)?;
            let pause = CheckMenuItem::with_id(app, "pause", "Pause wandering", true, false, None::<&str>)?;
            let autostart = CheckMenuItem::with_id(app, "autostart", "Launch on startup", true, autostart_on, None::<&str>)?;
            // Phase 1 stub: the settings window comes later.
            let settings = MenuItem::with_id(app, "settings", "Settings…  (coming soon)", false, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let sep = || PredefinedMenuItem::separator(app);
            let menu = Menu::with_items(app, &[&toggle, &pause, &sep()?, &autostart, &settings, &sep()?, &quit])?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("bundle icon").clone())
                .tooltip("Desktop Buddy")
                .menu(&menu)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "toggle" => toggle_pet(app),
                    "pause" => {
                        let on = pause.is_checked().unwrap_or(false);
                        let _ = app.emit("pause", on);
                    }
                    "autostart" => {
                        let want = autostart.is_checked().unwrap_or(false);
                        let launcher = app.autolaunch();
                        let res = if want { launcher.enable() } else { launcher.disable() };
                        if let Err(e) = res {
                            eprintln!("could not change launch on startup: {e}");
                        }
                        // show what actually happened
                        let _ = autostart.set_checked(launcher.is_enabled().unwrap_or(false));
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Desktop Buddy");
}
