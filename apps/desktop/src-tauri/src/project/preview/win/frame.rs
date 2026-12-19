use super::Result;
use super::*;

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}
struct Frame(HWND);
impl Drop for Frame {
    fn drop(&mut self) {
        unsafe {
            if IsWindow(Some(self.0)).as_bool() {
                let _ = DestroyWindow(self.0);
            }
        }
    }
}

unsafe extern "system" fn procedure(
    hwnd: HWND,
    msg: u32,
    w: windows::Win32::Foundation::WPARAM,
    l: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

fn create(style: WINDOW_STYLE) -> Result<Frame> {
    unsafe {
        let class = w!("UiManagerPreview");
        let module = HINSTANCE(GetModuleHandleW(None).map_err(|_| OFF)?.0);
        static REGISTERED: OnceLock<bool> = OnceLock::new();
        if !*REGISTERED.get_or_init(|| {
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(procedure),
                hInstance: module,
                lpszClassName: class,
                ..Default::default()
            }) != 0
        }) {
            return Err(OFF);
        }
        Ok(Frame(
            CreateWindowExW(
                Default::default(),
                class,
                &HSTRING::from(crate::picker::preview_title()),
                style,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                420,
                720,
                None,
                None,
                Some(module),
                None,
            )
            .map_err(|_| OFF)?,
        ))
    }
}

fn resize(frame: &Frame, style: WINDOW_STYLE, input: &Input) -> Result<RECT> {
    unsafe {
        let dpi = GetDpiForWindow(frame.0).max(96) as i32;
        let mut bounds = RECT {
            left: 0,
            top: 0,
            right: input.width * dpi / 96,
            bottom: input.height * dpi / 96,
        };
        let mut outer = bounds;
        AdjustWindowRectExForDpi(&mut outer, style, false, Default::default(), dpi as u32)
            .map_err(|_| OFF)?;
        SetWindowPos(
            frame.0,
            None,
            0,
            0,
            outer.right - outer.left,
            outer.bottom - outer.top,
            SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOZORDER,
        )
        .map_err(|_| OFF)?;
        GetClientRect(frame.0, &mut bounds).map_err(|_| OFF)?;
        Ok(bounds)
    }
}

pub(super) fn view(input: Input) -> Result<()> {
    // All HWND and COM values are created, used and dropped on this STA.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|_| OFF)?;
        let _com = Apartment;
        let style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;
        let frame = create(style)?;
        let bounds = resize(&frame, style, &input)?;
        let env = environment(&input.dir)?;
        let ctl = controller(&env, frame.0)?;
        ctl.0
            .cast::<ICoreWebView2Controller4>()
            .map_err(|_| OFF)?
            .SetAllowExternalDrop(false)
            .map_err(|_| OFF)?;
        let web = ctl.0.CoreWebView2().map_err(|_| OFF)?;
        isolation::isolate(&env, &web, &input).map_err(|_| OFF)?;
        ctl.0.SetBounds(bounds).map_err(|_| OFF)?;
        ctl.0.SetIsVisible(true).map_err(|_| OFF)?;
        if !matches!(input.rx.try_recv(), Err(mpsc::TryRecvError::Empty)) {
            return Err(OFF);
        }
        web.Navigate(&HSTRING::from(&input.url)).map_err(|_| OFF)?;
        #[cfg(not(test))]
        let _ = ShowWindow(frame.0, SW_SHOWNORMAL);
        input.ready.send(()).map_err(|_| OFF)?;
        while IsWindow(Some(frame.0)).as_bool()
            && matches!(input.rx.try_recv(), Err(mpsc::TryRecvError::Empty))
            && input.status.load(Acquire) != CLOSED
            && pump()
        {
            #[cfg(test)]
            probe(&web, &input);
            thread::sleep(Duration::from_millis(12));
        }
    }
    Ok(())
}

fn pump() -> bool {
    unsafe {
        let mut msg = MSG::default();
        for _ in 0..64 {
            if !PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                break;
            }
            if msg.message == WM_QUIT {
                return false;
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        true
    }
}

#[cfg(test)]
fn probe(web: &ICoreWebView2, input: &Input) {
    unsafe {
        let mut title = PWSTR::null();
        if web.DocumentTitle(&mut title).is_ok() {
            let text = CoTaskMemPWSTR::from(title).to_string();
            if text == "probe:isolated" {
                input.probe.fetch_or(1, Release);
            } else if text.starts_with("probe:stubs") {
                input.probe.fetch_or(3, Release);
            } else if text.starts_with("probe:") {
                input.probe.fetch_or(4, Release);
            }
        }
    }
}
