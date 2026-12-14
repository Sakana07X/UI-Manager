//! Windows status icon. Closing the window still exits; only the explicit
//! tray command hides it, so a missing tray can never strand a hidden window.
use tauri::{
    App, AppHandle, Manager, Runtime,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const OPEN: &str = "tray.open";
const HIDE: &str = "tray.hide";
const QUIT: &str = "tray.quit";

fn restore<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("main") {
        window.show()?;
        window.unminimize()?;
        window.set_focus()?;
    }
    Ok(())
}

fn menu_action<R: Runtime>(app: &AppHandle<R>, id: &str) -> tauri::Result<()> {
    match id {
        OPEN => restore(app)?,
        HIDE => {
            if let Some(window) = app.get_webview_window("main") {
                window.hide()?
            }
        }
        QUIT => app.exit(0),
        _ => {}
    }
    Ok(())
}

fn opens(button: MouseButton, state: MouseButtonState) -> bool {
    button == MouseButton::Left && state == MouseButtonState::Up
}

pub fn install<R: Runtime>(app: &App<R>) -> Result<(), Box<dyn std::error::Error>> {
    let icon = app
        .default_window_icon()
        .ok_or("Missing desktop icon")?
        .clone();
    let open = MenuItem::with_id(app, OPEN, "打开主窗口 (&O)", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, HIDE, "隐藏到托盘 (&H)", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, QUIT, "退出 (&Q)", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &hide, &separator, &quit])?;
    // Tauri registers the built icon in the application's resource table.
    TrayIconBuilder::with_id("ui-manager-main")
        .icon(icon)
        .tooltip("UI Manager")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let _ = menu_action(app, event.id.as_ref());
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button,
                button_state,
                ..
            } = event
                && opens(button, button_state)
            {
                let _ = restore(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_left_release_activates_the_window() {
        assert!(opens(MouseButton::Left, MouseButtonState::Up));
        assert!(!opens(MouseButton::Left, MouseButtonState::Down));
        assert!(!opens(MouseButton::Right, MouseButtonState::Up));
        assert!(!opens(MouseButton::Middle, MouseButtonState::Up));
    }

    #[test]
    fn packaged_icon_is_visible_and_window_actions_accept_the_main_window() {
        let app = tauri::test::mock_builder()
            .build(tauri::generate_context!())
            .unwrap();
        let icon = app.default_window_icon().expect("missing tray image");
        assert!(icon.width() >= 16 && icon.height() >= 16);
        assert!(
            icon.rgba()
                .as_chunks::<4>()
                .0
                .iter()
                .any(|rgba| rgba[3] != 0)
        );
        let _window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        menu_action(app.handle(), HIDE).unwrap();
        menu_action(app.handle(), OPEN).unwrap();
        menu_action(app.handle(), "unrelated").unwrap();
    }
}
