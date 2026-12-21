use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
#[cfg(desktop)]
use tauri_plugin_updater::UpdaterExt;

const SERVER_FILE: &str = "server-url.txt";
const DEFAULT_SERVER: &str = "https://wl-nas.tail41ea86.ts.net:8443/";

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

// ---------------------------------------------------------------- 热更新

/// 更新源就是当前连接的 NAS 服务器：换局域网/外网入口时不需要改客户端配置。
fn update_endpoint(app: &AppHandle) -> Result<url::Url, String> {
    let base = load_server_url(app.clone()).unwrap_or_else(|| DEFAULT_SERVER.to_string());
    let mut url = url::Url::parse(base.trim()).map_err(|e| format!("服务器地址无效：{e}"))?;
    url.set_path("/api/client/update");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct UpdateCheckResult {
    available: bool,
    current_version: String,
    version: String,
    notes: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    downloaded: u64,
    total: Option<u64>,
    percent: Option<u32>,
    stage: String,
}

#[cfg(desktop)]
async fn check_update_inner(
    app: &AppHandle,
) -> Result<Option<tauri_plugin_updater::Update>, String> {
    let endpoint = update_endpoint(app)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(20))
        // 局域网入口用的是社团内网自建 CA：把根证书公钥显式加入更新请求的
        // 校验链，否则只装了内网根的设备（或没把 CA 装进系统库的机器）会
        // 在 HTTPS 握手阶段失败，表现为"永远检查不到更新"。
        .configure_client(|builder| {
            match reqwest::Certificate::from_pem(include_bytes!("../certs/club-ca.crt")) {
                Ok(ca) => builder.add_root_certificate(ca),
                Err(_) => builder,
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Result<UpdateCheckResult, String> {
    #[cfg(desktop)]
    {
        let current_version = app.package_info().version.to_string();
        match check_update_inner(&app).await? {
            Some(update) => Ok(UpdateCheckResult {
                available: true,
                current_version,
                version: update.version.clone(),
                notes: update.body.clone().unwrap_or_default(),
            }),
            None => Ok(UpdateCheckResult {
                available: false,
                current_version,
                version: String::new(),
                notes: String::new(),
            }),
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("移动端请通过应用商店更新".to_string())
    }
}

#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let update = check_update_inner(&app)
            .await?
            .ok_or_else(|| "当前已经是最新版本".to_string())?;
        let mut downloaded = 0u64;
        let progress_app = app.clone();
        let done_app = app.clone();

        let result = update
            .download_and_install(
                move |chunk_len, total| {
                    downloaded += chunk_len as u64;
                    let percent = total
                        .filter(|t| *t > 0)
                        .map(|t| (downloaded.saturating_mul(100) / t).min(100) as u32);
                    let _ = progress_app.emit(
                        "update-progress",
                        UpdateProgress {
                            downloaded,
                            total,
                            percent,
                            stage: "downloading".into(),
                        },
                    );
                },
                move || {
                    let _ = done_app.emit(
                        "update-progress",
                        UpdateProgress {
                            downloaded: 0,
                            total: None,
                            percent: Some(100),
                            stage: "installing".into(),
                        },
                    );
                },
            )
            .await;

        match result {
            Ok(()) => Ok(()),
            Err(err) => {
                let message = err.to_string();
                let _ = app.emit("update-error", message.clone());
                Err(message)
            }
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("移动端请通过应用商店更新".to_string())
    }
}

#[tauri::command]
fn close_update_window(window: WebviewWindow) -> Result<(), String> {
    if window.label() == "update" {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn open_update_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("update") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.eval("window.location.replace('update.html');");
        return;
    }
    let built = WebviewWindowBuilder::new(app, "update", WebviewUrl::App("update.html".into()))
        .title("社团空间 · 检查更新")
        .inner_size(580.0, 660.0)
        .min_inner_size(420.0, 500.0)
        .center()
        .build();
    if let Err(err) = built {
        eprintln!("无法打开更新窗口：{err}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .menu(|handle| {
            let check_update = MenuItem::with_id(
                handle,
                "check-update",
                "检查更新…",
                true,
                Some("CmdOrCtrl+Shift+U"),
            )?;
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
                &[&check_update, &settings, &reload, &separator, &quit],
            )?;
            Menu::with_items(handle, &[&app_menu])
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "check-update" => open_update_window(app),
            "server-settings" => open_settings_window(app),
            "reload" => {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.eval("window.location.reload();");
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .setup(|app| {
            // 启动后静默检查一次更新：有新版本时弹本地更新窗口，而不是打断页面。
            #[cfg(desktop)]
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(4)).await;
                    if let Ok(Some(_)) = check_update_inner(&handle).await {
                        open_update_window(&handle);
                    }
                });
            }
            #[cfg(not(desktop))]
            let _ = app;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_server_url,
            save_server_url,
            check_update,
            install_update,
            close_update_window
        ])
        .run(tauri::generate_context!())
        .expect("启动社团空间客户端失败");
}
