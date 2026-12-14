//! A separate raw WebView2 controller, not a Tauri webview: no IPC injection,
//! no shared profile, no host scripts or object proxies. STA owns all COM handles.
use super::Result;
use super::*;
use std::sync::{
    Arc,
    atomic::{
        AtomicU8,
        Ordering::{Acquire, Release},
    },
    mpsc,
};
use std::thread;
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    Win32::{
        Foundation::{E_FAIL, HINSTANCE, HWND, RECT},
        System::{
            Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize},
            LibraryLoader::GetModuleHandleW,
        },
        UI::{
            HiDpi::{AdjustWindowRectExForDpi, GetDpiForWindow},
            WindowsAndMessaging::*,
        },
    },
    core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR, w},
};

const OPENING: u8 = 0;
const LOADED: u8 = 1;
const CLOSED: u8 = 2;
pub struct Panel {
    status: Arc<AtomicU8>,
    stop: mpsc::Sender<()>,
    closed: mpsc::Receiver<()>,
    #[cfg(test)]
    pub(super) isolated: Arc<AtomicU8>,
}
impl Panel {
    pub fn spawn(home: &Path, url: &str, origin: &str, width: i32, height: i32) -> Result<Self> {
        if std::env::vars_os().any(|(name, _)| {
            name.to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("WEBVIEW2_")
        }) {
            return Err(OFF);
        }
        no_links(home)?;
        fs::create_dir_all(home).map_err(|_| OFF)?;
        let temp = tempfile::Builder::new()
            .prefix("preview-")
            .tempdir_in(home)
            .map_err(|_| OFF)?;
        let dir = local(temp.path())?;
        if dir.parent() != Some(home) {
            return Err(OFF);
        }
        let key = directory_key(&dir)?;
        let (stop, rx) = mpsc::channel();
        let (done, closed) = mpsc::channel();
        let (ready, wait) = mpsc::channel();
        let status = Arc::new(AtomicU8::new(OPENING));
        let probe = Arc::new(AtomicU8::new(0));
        let owner = status.clone();
        let input = Input {
            dir,
            url: url.into(),
            origin: origin.into(),
            width,
            height,
            rx,
            ready,
            status: status.clone(),
            probe: probe.clone(),
        };
        thread::Builder::new()
            .name("ui-preview".into())
            .spawn(move || {
                let _ = view(input);
                owner.store(CLOSED, Release);
                // The WebView process can release file handles after the controller.
                let owned = temp.keep();
                for _ in 0..40 {
                    if no_links(&owned).is_err()
                        || directory_key(&owned) != Ok(key)
                        || fs::remove_dir_all(&owned).is_ok()
                    {
                        break;
                    }
                    thread::sleep(Duration::from_millis(80));
                }
                let _ = done.send(());
            })
            .map_err(|_| OFF)?;
        let panel = Self {
            status,
            stop,
            closed,
            #[cfg(test)]
            isolated: probe,
        };
        wait.recv_timeout(Duration::from_secs(12))
            .map_err(|_| OFF)?;
        Ok(panel)
    }
    pub fn status(&self) -> &'static str {
        match self.status.load(Acquire) {
            OPENING => "opening",
            LOADED => "loaded",
            _ => "closed",
        }
    }
}
impl Drop for Panel {
    fn drop(&mut self) {
        let _ = self.stop.send(());
        let _ = self.closed.recv_timeout(Duration::from_secs(4));
    }
}
struct Input {
    dir: PathBuf,
    url: String,
    origin: String,
    width: i32,
    height: i32,
    rx: mpsc::Receiver<()>,
    ready: mpsc::Sender<()>,
    status: Arc<AtomicU8>,
    #[cfg_attr(not(test), allow(dead_code))]
    probe: Arc<AtomicU8>,
}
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
struct Controller(ICoreWebView2Controller);
impl Drop for Controller {
    fn drop(&mut self) {
        let _ = unsafe { self.0.Close() };
    }
}

fn environment(dir: &Path) -> Result<ICoreWebView2Environment> {
    let location = HSTRING::from(dir.to_str().ok_or(OFF)?.trim_start_matches(r"\\?\"));
    let (tx, rx) = mpsc::channel();
    CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &location, None, &handler)
                .map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |code, env| {
            code?;
            let _ = tx.send(env);
            Ok(())
        }),
    )
    .map_err(|_| OFF)?;
    let env = rx.recv().ok().flatten().ok_or(OFF)?;
    let mut folder = PWSTR::null();
    unsafe {
        env.cast::<ICoreWebView2Environment7>()
            .map_err(|_| OFF)?
            .UserDataFolder(&mut folder)
            .map_err(|_| OFF)?;
    }
    let actual = CoTaskMemPWSTR::from(folder).to_string();
    if local(Path::new(&actual))? != dir {
        return Err(OFF);
    }
    Ok(env)
}
fn controller(env: &ICoreWebView2Environment, parent: HWND) -> Result<Controller> {
    let (tx, rx) = mpsc::channel();
    let api = env.cast::<ICoreWebView2Environment10>().map_err(|_| OFF)?;
    let options = unsafe { api.CreateCoreWebView2ControllerOptions().map_err(|_| OFF)? };
    unsafe {
        options.SetIsInPrivateModeEnabled(true).map_err(|_| OFF)?;
    }
    CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            api.CreateCoreWebView2ControllerWithOptions(parent, &options, &handler)
                .map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |code, value| {
            code?;
            let _ = tx.send(value);
            Ok(())
        }),
    )
    .map_err(|_| OFF)?;
    Ok(Controller(rx.recv().ok().flatten().ok_or(OFF)?))
}

// The browser supplies a canonical URL. The trailing slash after the exact
// IPv4 port is part of the match, not just a string prefix on the hostname.
fn allowed_resource(base: &str, url: &str, method: &str) -> bool {
    url.strip_prefix(base)
        .is_some_and(|path| method == "GET" || (path == "__ui-manager/preview" && method == "POST"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origin_and_methods_are_pinned() {
        let base = "http://127.0.0.1:4000/";
        assert!(allowed_resource(base, &format!("{base}src/main.js"), "GET"));
        assert!(allowed_resource(
            base,
            &format!("{base}__ui-manager/preview"),
            "POST"
        ));
        for url in [
            "http://127.0.0.1:4001/",
            "http://localhost:4000/",
            "http://127.0.0.1:40000/",
            "https://127.0.0.1:4000/",
            "file:///local",
            "http://ipc.localhost/",
            "https://example.invalid/",
        ] {
            assert!(!allowed_resource(base, url, "GET"));
        }
        assert!(!allowed_resource(base, &format!("{base}api"), "POST"));
        assert!(!allowed_resource(
            base,
            &format!("{base}__ui-manager/preview"),
            "PUT"
        ));
    }
}

fn isolate(
    env: &ICoreWebView2Environment,
    view: &ICoreWebView2,
    input: &Input,
) -> windows::core::Result<()> {
    // Every event is installed before the first navigation. Missing platform
    // support is an error, never a fallback to a less restricted browser.
    unsafe {
        let settings = view.Settings()?;
        settings.SetIsWebMessageEnabled(false)?;
        settings.SetAreHostObjectsAllowed(false)?;
        let (mut messages, mut objects) = (BOOL::default(), BOOL::default());
        settings.IsWebMessageEnabled(&mut messages)?;
        settings.AreHostObjectsAllowed(&mut objects)?;
        if messages.as_bool() || objects.as_bool() {
            return Err(windows::core::Error::from(E_FAIL));
        }
        #[cfg(test)]
        println!("WebView2 settings: web messages off; host objects off");
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        settings.SetAreDefaultScriptDialogsEnabled(false)?;
        settings.SetIsStatusBarEnabled(false)?;
        settings.SetIsZoomControlEnabled(false)?;
        settings
            .cast::<ICoreWebView2Settings3>()?
            .SetAreBrowserAcceleratorKeysEnabled(false)?;
        let personal = settings.cast::<ICoreWebView2Settings4>()?;
        personal.SetIsGeneralAutofillEnabled(false)?;
        personal.SetIsPasswordAutosaveEnabled(false)?;
        let profile = view.cast::<ICoreWebView2_13>()?.Profile()?;
        let mut private = BOOL::default();
        profile.IsInPrivateModeEnabled(&mut private)?;
        if !private.as_bool() {
            return Err(windows::core::Error::from(E_FAIL));
        }
        let download = input.dir.join("disabled-downloads");
        fs::create_dir(&download).map_err(|_| windows::core::Error::from(E_FAIL))?;
        profile.SetDefaultDownloadFolderPath(&HSTRING::from(
            download.to_string_lossy().trim_start_matches(r"\\?\"),
        ))?;
        let mut raw = PWSTR::null();
        profile.DefaultDownloadFolderPath(&mut raw)?;
        let effective = CoTaskMemPWSTR::from(raw).to_string();
        if local(Path::new(&effective)).ok().as_ref() != Some(&download) {
            return Err(windows::core::Error::from(E_FAIL));
        }
        let mut token = 0;
        #[cfg(test)]
        let nav = input.probe.clone();
        #[cfg(test)]
        let popup = input.probe.clone();
        #[cfg(test)]
        let download_check = input.probe.clone();
        let page = input.url.clone();
        view.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let args = args.ok_or_else(|| windows::core::Error::from(E_FAIL))?;
                args.SetCancel(true)?;
                let mut raw = PWSTR::null();
                args.Uri(&mut raw)?;
                if CoTaskMemPWSTR::from(raw).to_string() == page {
                    args.SetCancel(false)?;
                } else {
                    #[cfg(test)]
                    nav.fetch_or(32, Release);
                }
                Ok(())
            })),
            &mut token,
        )?;
        view.add_FrameNavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetCancel(true)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
        view.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    args.SetHandled(true)?;
                    #[cfg(test)]
                    popup.fetch_or(8, Release);
                }
                Ok(())
            })),
            &mut token,
        )?;
        view.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
        view.cast::<ICoreWebView2_18>()?
            .add_LaunchingExternalUriScheme(
                &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut token,
            )?;
        view.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    args.SetCancel(true)?;
                    args.SetHandled(true)?;
                    #[cfg(test)]
                    download_check.fetch_or(16, Release);
                }
                Ok(())
            })),
            &mut token,
        )?;
        let blocked = env.CreateWebResourceResponse(
            None,
            403,
            w!("Forbidden"),
            w!("Cache-Control: no-store"),
        )?;
        let allowed = format!("{}/", input.origin);
        view.cast::<ICoreWebView2_22>()?
            .AddWebResourceRequestedFilterWithRequestSourceKinds(
                w!("*"),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
            )?;
        view.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let args = args.ok_or_else(|| windows::core::Error::from(E_FAIL))?;
                let permitted = || -> windows::core::Result<bool> {
                    let request = args.Request()?;
                    let mut raw = PWSTR::null();
                    request.Uri(&mut raw)?;
                    let url = CoTaskMemPWSTR::from(raw).to_string();
                    let mut method = PWSTR::null();
                    request.Method(&mut method)?;
                    let method = CoTaskMemPWSTR::from(method).to_string();
                    Ok(allowed_resource(&allowed, &url, &method))
                };
                if !permitted().unwrap_or(false) {
                    args.SetResponse(&blocked)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
        let status = input.status.clone();
        view.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                let mut success = BOOL::default();
                if let Some(args) = args {
                    args.IsSuccess(&mut success)?;
                    if !success.as_bool() && status.load(Acquire) == LOADED {
                        let mut reason = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                        args.WebErrorStatus(&mut reason)?;
                        if reason == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED {
                            return Ok(());
                        }
                    }
                }
                status.store(if success.as_bool() { LOADED } else { CLOSED }, Release);
                Ok(())
            })),
            &mut token,
        )?;
    }
    Ok(())
}
unsafe extern "system" fn procedure(
    hwnd: HWND,
    msg: u32,
    w: windows::Win32::Foundation::WPARAM,
    l: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}
fn view(input: Input) -> Result<()> {
    // All HWND and COM values are created, used and dropped on this STA.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|_| OFF)?;
        let _com = Apartment;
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
        let style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;
        let frame = Frame(
            CreateWindowExW(
                Default::default(),
                class,
                w!("UI Manager · 本地页面预览 / Local preview"),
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
        );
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
        let env = environment(&input.dir)?;
        let ctl = controller(&env, frame.0)?;
        ctl.0
            .cast::<ICoreWebView2Controller4>()
            .map_err(|_| OFF)?
            .SetAllowExternalDrop(false)
            .map_err(|_| OFF)?;
        let web = ctl.0.CoreWebView2().map_err(|_| OFF)?;
        isolate(&env, &web, &input).map_err(|_| OFF)?;
        ctl.0.SetBounds(bounds).map_err(|_| OFF)?;
        ctl.0.SetIsVisible(true).map_err(|_| OFF)?;
        if !matches!(input.rx.try_recv(), Err(mpsc::TryRecvError::Empty)) {
            return Err(OFF);
        }
        web.Navigate(&HSTRING::from(&input.url)).map_err(|_| OFF)?;
        #[cfg(not(test))]
        let _ = ShowWindow(frame.0, SW_SHOWNORMAL);
        input.ready.send(()).map_err(|_| OFF)?;
        let mut msg = MSG::default();
        while IsWindow(Some(frame.0)).as_bool()
            && matches!(input.rx.try_recv(), Err(mpsc::TryRecvError::Empty))
            && input.status.load(Acquire) != CLOSED
        {
            for _ in 0..64 {
                if !PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    break;
                }
                if msg.message == WM_QUIT {
                    return Ok(());
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            #[cfg(test)]
            {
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
            thread::sleep(Duration::from_millis(12));
        }
    }
    Ok(())
}
