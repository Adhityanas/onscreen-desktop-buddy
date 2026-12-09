//! Desktop queries for the pet: monitor work areas, the window top edges it can
//! stand on ("ledges"), the cursor, and how long the user has been idle.
//! All coordinates are physical pixels (Tauri makes the process per-monitor DPI aware).

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Serialize, Clone, Debug)]
pub struct Ledge {
    pub id: u64,
    pub left: i32,
    pub right: i32,
    pub y: i32,
    /// Left edge of the owning window, so the pet can ride horizontal moves.
    pub wx: i32,
}

#[derive(Serialize, Clone, Copy, Debug)]
pub struct Cursor {
    pub x: i32,
    pub y: i32,
    pub down: bool,
}

#[derive(Serialize, Debug)]
pub struct Env {
    pub monitors: Vec<Rect>,
    pub ledges: Vec<Ledge>,
    pub idle_ms: u32,
}

/// A visible top-level window. Collected in z-order, topmost first.
pub struct Win {
    pub id: u64,
    pub rect: Rect,
    /// Can be stood on (a real app window), vs. only blocks the view.
    pub perch: bool,
}

#[tauri::command]
pub fn get_env() -> Env {
    Env {
        monitors: imp::monitors(),
        ledges: ledges(&imp::windows()),
        idle_ms: imp::idle_ms(),
    }
}

#[tauri::command]
pub fn get_cursor() -> Cursor {
    imp::cursor()
}

pub fn cursor() -> Cursor {
    imp::cursor()
}

pub use imp::no_activate;

const MIN_SPAN: i32 = 40;
/// A window counts as covering an edge if it overlaps this band above it.
const HEADROOM: i32 = 48;

/// Visible stretches of each window's top edge, minus parts covered by windows above it.
fn ledges(wins: &[Win]) -> Vec<Ledge> {
    let mut out = Vec::new();
    for (i, w) in wins.iter().enumerate() {
        if !w.perch {
            continue;
        }
        let y = w.rect.top;
        let mut spans = vec![(w.rect.left, w.rect.right)];
        for above in &wins[..i] {
            let r = above.rect;
            if r.top <= y + 2 && r.bottom > y - HEADROOM {
                spans = subtract(&spans, r.left, r.right);
                if spans.is_empty() {
                    break;
                }
            }
        }
        out.extend(
            spans
                .into_iter()
                .filter(|(l, r)| r - l >= MIN_SPAN)
                .map(|(left, right)| Ledge { id: w.id, left, right, y, wx: w.rect.left }),
        );
    }
    out
}

fn subtract(spans: &[(i32, i32)], cl: i32, cr: i32) -> Vec<(i32, i32)> {
    let mut out = Vec::with_capacity(spans.len() + 1);
    for &(l, r) in spans {
        if cr <= l || cl >= r {
            out.push((l, r));
            continue;
        }
        if cl > l {
            out.push((l, cl));
        }
        if cr < r {
            out.push((cr, r));
        }
    }
    out
}

#[cfg(windows)]
mod imp {
    use super::{Cursor, Rect, Win};
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO};
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, GetLastInputInfo, LASTINPUTINFO, VK_LBUTTON};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetCursorPos, GetWindowLongW, GetWindowRect, GetWindowTextLengthW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetWindowLongW, GWL_EXSTYLE, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };

    fn rect(r: RECT) -> Rect {
        Rect { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }

    pub fn cursor() -> Cursor {
        unsafe {
            let mut p: POINT = zeroed();
            GetCursorPos(&mut p);
            let down = (GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000) != 0;
            Cursor { x: p.x, y: p.y, down }
        }
    }

    pub fn idle_ms() -> u32 {
        unsafe {
            let mut lii = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
            if GetLastInputInfo(&mut lii) == 0 {
                return 0;
            }
            GetTickCount().wrapping_sub(lii.dwTime)
        }
    }

    unsafe extern "system" fn on_monitor(hmon: HMONITOR, _: HDC, _: *mut RECT, lp: LPARAM) -> BOOL {
        let out = &mut *(lp as *mut Vec<Rect>);
        let mut mi: MONITORINFO = zeroed();
        mi.cbSize = size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut mi) != 0 {
            out.push(rect(mi.rcWork));
        }
        1
    }

    pub fn monitors() -> Vec<Rect> {
        let mut out: Vec<Rect> = Vec::new();
        unsafe {
            EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(on_monitor), &mut out as *mut _ as LPARAM);
        }
        out
    }

    unsafe fn class_name(hwnd: HWND) -> String {
        let mut buf = [0u16; 64];
        let n = GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    unsafe extern "system" fn on_window(hwnd: HWND, lp: LPARAM) -> BOOL {
        let out = &mut *(lp as *mut Vec<Win>);
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return 1;
        }
        let mut cloaked: u32 = 0;
        DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as _, &mut cloaked as *mut _ as *mut c_void, size_of::<u32>() as u32);
        if cloaked != 0 {
            return 1; // on another virtual desktop, or a suspended UWP app
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == std::process::id() {
            return 1; // ourselves
        }
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TRANSPARENT != 0 {
            return 1; // click-through overlays
        }
        let mut r: RECT = zeroed();
        let hr = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS as _,
            &mut r as *mut _ as *mut c_void,
            size_of::<RECT>() as u32,
        );
        if hr != 0 {
            GetWindowRect(hwnd, &mut r);
        }
        if r.right - r.left < 80 || r.bottom - r.top < 50 {
            return 1;
        }
        let class = class_name(hwnd);
        if class == "Progman" || class == "WorkerW" {
            return 1; // the desktop itself
        }
        let perch = ex & WS_EX_TOOLWINDOW == 0
            && GetWindowTextLengthW(hwnd) > 0
            && class != "Shell_TrayWnd"
            && class != "Shell_SecondaryTrayWnd";
        out.push(Win { id: hwnd as usize as u64, rect: rect(r), perch });
        1
    }

    pub fn windows() -> Vec<Win> {
        let mut out: Vec<Win> = Vec::new();
        unsafe {
            EnumWindows(Some(on_window), &mut out as *mut _ as LPARAM);
        }
        out
    }

    /// Clicking the pet shouldn't steal focus from the app you're using.
    pub fn no_activate(hwnd: *mut c_void) {
        unsafe {
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            SetWindowLongW(hwnd, GWL_EXSTYLE, (ex | WS_EX_NOACTIVATE) as i32);
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::{Cursor, Rect, Win};

    pub fn cursor() -> Cursor {
        Cursor { x: 0, y: 0, down: false }
    }
    pub fn idle_ms() -> u32 {
        0
    }
    pub fn monitors() -> Vec<Rect> {
        Vec::new()
    }
    pub fn windows() -> Vec<Win> {
        Vec::new()
    }
    pub fn no_activate(_hwnd: *mut std::ffi::c_void) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn win(id: u64, left: i32, top: i32, right: i32, bottom: i32) -> Win {
        Win { id, rect: Rect { left, top, right, bottom }, perch: true }
    }

    #[test]
    fn covered_edge_is_split() {
        // Window 1 (on top) covers the middle of window 2's top edge.
        let wins = [win(1, 300, 50, 500, 400), win(2, 100, 200, 800, 600)];
        let spans: Vec<_> = ledges(&wins).into_iter().filter(|l| l.id == 2).map(|l| (l.left, l.right)).collect();
        assert_eq!(spans, vec![(100, 300), (500, 800)]);
    }

    #[test]
    fn window_below_edge_does_not_cover() {
        let wins = [win(1, 300, 400, 500, 700), win(2, 100, 200, 800, 600)];
        let spans: Vec<_> = ledges(&wins).into_iter().filter(|l| l.id == 2).map(|l| (l.left, l.right)).collect();
        assert_eq!(spans, vec![(100, 800)]);
    }
}
