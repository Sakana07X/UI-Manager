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

mod frame;
mod isolation;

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
fn profile(home: &Path) -> Result<(tempfile::TempDir, PathBuf, [u32; 3])> {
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
    Ok((temp, dir, key))
}

fn cleanup(temp: tempfile::TempDir, key: [u32; 3]) {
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
}

impl Panel {
    pub fn spawn(home: &Path, url: &str, origin: &str, width: i32, height: i32) -> Result<Self> {
        let (temp, dir, key) = profile(home)?;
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
                let _ = frame::view(input);
                owner.store(CLOSED, Release);
                cleanup(temp, key);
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
