use super::*;

// The browser supplies a canonical URL. The trailing slash after the exact
// IPv4 port is part of the match, not just a string prefix on the hostname.
fn allowed_resource(base: &str, url: &str, method: &str) -> bool {
    url.strip_prefix(base)
        .is_some_and(|path| method == "GET" || (path == "__ui-manager/preview" && method == "POST"))
}

pub(super) fn isolate(
    env: &ICoreWebView2Environment,
    view: &ICoreWebView2,
    input: &Input,
) -> windows::core::Result<()> {
    // Every event is installed before the first navigation. Missing platform
    // support is an error, never a fallback to a less restricted browser.
    settings(view)?;
    profile(view, input)?;
    navigation(view, input)?;
    permissions(view, input)?;
    downloads(view, input)?;
    resources(env, view, input)?;
    completion(view, input)
}

fn settings(view: &ICoreWebView2) -> windows::core::Result<()> {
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
    }
    Ok(())
}

fn profile(view: &ICoreWebView2, input: &Input) -> windows::core::Result<()> {
    unsafe {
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
    }
    Ok(())
}

fn navigation(view: &ICoreWebView2, input: &Input) -> windows::core::Result<()> {
    unsafe {
        let mut token = 0;
        #[cfg(test)]
        let nav = input.probe.clone();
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
    }
    Ok(())
}

fn permissions(view: &ICoreWebView2, _input: &Input) -> windows::core::Result<()> {
    unsafe {
        let mut token = 0;
        #[cfg(test)]
        let popup = _input.probe.clone();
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
    }
    Ok(())
}

fn downloads(view: &ICoreWebView2, _input: &Input) -> windows::core::Result<()> {
    unsafe {
        let mut token = 0;
        #[cfg(test)]
        let download_check = _input.probe.clone();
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
    }
    Ok(())
}

fn permitted(
    args: &ICoreWebView2WebResourceRequestedEventArgs,
    base: &str,
) -> windows::core::Result<bool> {
    unsafe {
        let request = args.Request()?;
        let mut raw = PWSTR::null();
        request.Uri(&mut raw)?;
        let url = CoTaskMemPWSTR::from(raw).to_string();
        let mut method = PWSTR::null();
        request.Method(&mut method)?;
        let method = CoTaskMemPWSTR::from(method).to_string();
        Ok(allowed_resource(base, &url, &method))
    }
}

fn resources(
    env: &ICoreWebView2Environment,
    view: &ICoreWebView2,
    input: &Input,
) -> windows::core::Result<()> {
    unsafe {
        let mut token = 0;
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
                if !permitted(&args, &allowed).unwrap_or(false) {
                    args.SetResponse(&blocked)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
    }
    Ok(())
}

fn completion(view: &ICoreWebView2, input: &Input) -> windows::core::Result<()> {
    unsafe {
        let mut token = 0;
        let status = input.status.clone();
        view.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                let mut success = BOOL::default();
                let Some(args) = args else {
                    status.store(CLOSED, Release);
                    return Ok(());
                };
                args.IsSuccess(&mut success)?;
                if !success.as_bool() && status.load(Acquire) == LOADED {
                    let mut reason = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                    args.WebErrorStatus(&mut reason)?;
                    if reason == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED {
                        return Ok(());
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
