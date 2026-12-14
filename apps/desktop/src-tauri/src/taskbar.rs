//! Tauri supplies ICON_SMALL only. Give the main HWND both native sizes
//! without changing the tray icon, shell shortcuts or the window class.
use tauri::{
    AppHandle, Manager, RunEvent, Runtime, WindowEvent,
    utils::platform::WINDOWS_APP_ICON_RESOURCE_ID,
};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi},
            WindowsAndMessaging::{
                HICON, ICON_BIG, ICON_SMALL, IMAGE_ICON, IsWindow, LR_DEFAULTCOLOR, LoadImageW,
                SM_CXICON, SM_CXSMICON, SM_CYICON, SM_CYSMICON, SendMessageW, WM_GETICON,
                WM_SETICON,
            },
        },
    },
    core::{Owned, PCWSTR},
};

const KINDS: [u32; 2] = [ICON_BIG, ICON_SMALL];

/// Kept in the main event loop. WM_SETICON borrows the HICON; it does not
/// transfer ownership of the previous icon from Tao to us.
pub struct Icons {
    hwnd: HWND,
    handles: [Owned<HICON>; 2],
}

fn current(hwnd: HWND, kind: u32) -> isize {
    unsafe { SendMessageW(hwnd, WM_GETICON, Some(WPARAM(kind as usize)), None).0 }
}

fn set(hwnd: HWND, kind: u32, handle: isize) {
    unsafe {
        SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(kind as usize)),
            Some(LPARAM(handle)),
        );
    }
}

impl Icons {
    fn bind(hwnd: HWND, dpi: u32) -> Option<Self> {
        if dpi == 0 {
            return None;
        }
        // Load both before replacing either. Non-shared LoadImageW results
        // are ours to destroy, including on a partial load failure.
        let module = unsafe { GetModuleHandleW(None).ok()? };
        let load = |x, y| unsafe {
            let width = GetSystemMetricsForDpi(x, dpi);
            let height = GetSystemMetricsForDpi(y, dpi);
            if width <= 0 || height <= 0 {
                return None;
            }
            let handle = LoadImageW(
                Some(module.into()),
                PCWSTR(WINDOWS_APP_ICON_RESOURCE_ID as usize as *const u16),
                IMAGE_ICON,
                width,
                height,
                LR_DEFAULTCOLOR,
            )
            .ok()?;
            Some(Owned::new(HICON(handle.0)))
        };
        let handles = [load(SM_CXICON, SM_CYICON)?, load(SM_CXSMICON, SM_CYSMICON)?];
        for (kind, icon) in KINDS.into_iter().zip(&handles) {
            set(hwnd, kind, icon.0 as isize);
        }
        Some(Self { hwnd, handles })
    }
}

impl Drop for Icons {
    fn drop(&mut self) {
        // Detach only our handles if the window outlives this binding. During
        // DPI changes the new pair has already replaced this one.
        if unsafe { IsWindow(Some(self.hwnd)).as_bool() } {
            for (kind, icon) in KINDS.into_iter().zip(&self.handles) {
                if current(self.hwnd, kind) == icon.0 as isize {
                    set(self.hwnd, kind, 0);
                }
            }
        }
    }
}

pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: &RunEvent, active: &mut Option<Icons>) {
    match event {
        RunEvent::Ready => {}
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::ScaleFactorChanged { .. },
            ..
        } if label == "main" => {}
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } if label == "main" => {
            *active = None;
            return;
        }
        _ => return,
    }
    // Never search by process ID: the event loop owns a separate helper HWND.
    if let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok())
        && let Some(next) = Icons::bind(hwnd, unsafe { GetDpiForWindow(hwnd) })
    {
        *active = Some(next);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use windows::{
        Win32::{
            Foundation::LRESULT,
            Graphics::Gdi::{
                BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, DIB_RGB_COLORS,
                DeleteDC, GetDIBits, GetObjectW, HBITMAP,
            },
            UI::WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, GetIconInfo, ICONINFO,
                IsWindowVisible, RegisterClassW, UnregisterClassW, WNDCLASSW, WS_EX_NOACTIVATE,
                WS_EX_TOOLWINDOW, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
            },
        },
        core::w,
    };

    unsafe extern "system" fn test_window_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
    }

    fn read_rgba(color: HBITMAP, size: i32) -> Vec<u8> {
        assert!((1..=512).contains(&size));
        let mut pixels = vec![0u8; (size * size * 4) as usize];
        let mut format = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size,
                biHeight: -size,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        unsafe {
            let dc = CreateCompatibleDC(None);
            assert!(!dc.is_invalid());
            let rows = GetDIBits(
                dc,
                color,
                0,
                size as u32,
                Some(pixels.as_mut_ptr().cast()),
                &mut format,
                DIB_RGB_COLORS,
            );
            assert!(DeleteDC(dc).as_bool());
            assert_eq!(rows, size);
        }
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
        }
        pixels
    }

    #[test]
    fn hidden_window_uses_both_resource_sizes() {
        // Separate invisible test window. No WebView, shell, installed app or taskbar entry.
        unsafe {
            let class = WNDCLASSW {
                lpfnWndProc: Some(test_window_proc),
                hInstance: GetModuleHandleW(None).unwrap().into(),
                lpszClassName: w!("UiManagerIconTest"),
                ..Default::default()
            };
            assert_ne!(RegisterClassW(&class), 0);
            let hwnd = CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                class.lpszClassName,
                None,
                WS_POPUP | WS_SYSMENU | WS_THICKFRAME,
                0,
                0,
                80,
                80,
                None,
                None,
                Some(class.hInstance),
                None,
            )
            .unwrap();
            assert!(!IsWindowVisible(hwnd).as_bool());
            let mut active = None;
            for dpi in [GetDpiForWindow(hwnd), 96, 120, 144, 96] {
                let next = Icons::bind(hwnd, dpi).unwrap();
                drop(active.replace(next));
                for (kind, icon) in KINDS.into_iter().zip(&active.as_ref().unwrap().handles) {
                    let returned = current(hwnd, kind);
                    assert_eq!(returned, icon.0 as isize);
                    let mut info = ICONINFO::default();
                    GetIconInfo(HICON(returned as _), &mut info).unwrap();
                    let _mask = Owned::new(info.hbmMask);
                    let color = Owned::new(info.hbmColor);
                    let mut bitmap = BITMAP::default();
                    let len = size_of::<BITMAP>() as i32;
                    assert_eq!(
                        GetObjectW((*color).into(), len, Some((&raw mut bitmap).cast())),
                        len
                    );
                    let size = GetSystemMetricsForDpi(
                        if kind == ICON_BIG {
                            SM_CXICON
                        } else {
                            SM_CXSMICON
                        },
                        dpi,
                    );
                    assert_eq!((bitmap.bmWidth, bitmap.bmHeight), (size, size));
                    let image = tauri::image::Image::from_app_icon_resource(size as u32).unwrap();
                    let actual = read_rgba(*color, size);
                    assert!(actual.as_chunks::<4>().0.iter().any(|px| px[3] > 200));
                    assert_eq!(Sha256::digest(&actual), Sha256::digest(image.rgba()));
                    eprintln!(
                        "DPI {dpi} kind {kind}: {size}px WM_GETICON RGBA {}",
                        ui_manager_core::storage::hash(&actual)
                    );
                }
            }
            drop(active);
            assert_eq!(current(hwnd, ICON_BIG), 0);
            assert_eq!(current(hwnd, ICON_SMALL), 0);
            DestroyWindow(hwnd).unwrap();
            UnregisterClassW(class.lpszClassName, Some(class.hInstance)).unwrap();
        }
    }
}
