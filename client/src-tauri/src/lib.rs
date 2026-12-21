use std::fs;
use std::path::PathBuf;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const SERVER_FILE: &str = "server-url.txt";

fn server_file(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    Some(dir.join(SERVER_FILE))
}

/// 只接受 http/https 的完整地址，去掉片段并拒绝内嵌凭据。
fn normalize_server_url(input: &str) -> Result<String, String> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err("请输入服务器地址".into());
    }
    let mut url = url::Url::parse(raw).map_err(|_| "服务器地址格式不正确".to_string())?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err("只支持 http:// 或 https:// 地址".into());
    }
    if url.host_str().map(|h| h.is_empty()).unwrap_or(true) {
        return Err("缺少服务器主机名".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("服务器地址不能包含用户名或口令".into());
    }
    url.set_fragment(None);
    if url.path().is_empty() {
        url.set_path("/");
    }
    Ok(url.to_string())
}

#[tauri::command]
fn load_server_url(app: AppHandle) -> Option<String> {
    let path = server_file(&app)?;
    let text = fs::read_to_string(path).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

#[tauri::command]
fn save_server_url(app: AppHandle, window: WebviewWindow, url: String) -> Result<String, String> {
    let normalized = normalize_server_url(&url)?;
    if let Some(path) = server_file(&app) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建配置目录：{e}"))?;
        }
        fs::write(&path, &normalized).map_err(|e| format!("保存服务器地址失败：{e}"))?;
    }

    // 主窗口此时可能停在远端页面或本地启动页：用 eval 让它直接跳转，
    // 不要求远端页面加载任何 Tauri API（远端 origin 没有 IPC 权限）。
    if let Some(main) = app.get_webview_window("main") {
        let target = serde_json::to_string(&normalized).map_err(|e| e.to_string())?;
        main.eval(&format!("window.location.replace({target});"))
            .map_err(|e| format!("打开服务器失败：{e}"))?;
    }
    if window.label() != "main" {
        let _ = window.close();
    }
    Ok(normalized)
}

fn open_settings_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.eval("window.location.replace('settings.html');");
        return;
    }
    let built = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("settings.html".into()))
        .title("社团空间 · 连接设置")
        .inner_size(560.0, 620.0)
        .min_inner_size(420.0, 480.0)
        .center()
        .build();
    if let Err(err) = built {
        eprintln!("无法打开连接设置窗口：{err}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .menu(|handle| {
            let settings = MenuItem::with_id(
                handle,
                "server-settings",
                "切换服务器…",
                true,
                Some("CmdOrCtrl+Shift+S"),
            )?;
            let reload = MenuItem::with_id(
                handle,
                "reload",
                "重新加载",
                true,
                Some("CmdOrCtrl+R"),
            )?;
            let separator = PredefinedMenuItem::separator(handle)?;
            let quit = MenuItem::with_id(handle, "quit", "退出", true, Some("CmdOrCtrl+Q"))?;
            let app_menu = Submenu::with_items(
                handle,
                "社团空间",
                true,
                &[&settings, &reload, &separator, &quit],
            )?;
            Menu::with_items(handle, &[&app_menu])
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "server-settings" => open_settings_window(app),
            "reload" => {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.eval("window.location.reload();");
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![load_server_url, save_server_url])
        .run(tauri::generate_context!())
        .expect("启动社团空间客户端失败");
}
