use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager,
};
struct MobileTools(PluginHandle<tauri::Wry>);
pub fn init() -> TauriPlugin<tauri::Wry> {
    Builder::new("mobile-tools")
        .setup(|app, api| {
            app.manage(MobileTools(api.register_android_plugin(
                "com.bangumi.classtimetable",
                "MobileToolsPlugin",
            )?));
            Ok(())
        })
        .build()
}
#[tauri::command]
pub async fn android_export_text(
    window: tauri::WebviewWindow,
    name: String,
    text: String,
    mime: String,
) -> Result<(), String> {
    if window.label() != "main"
        || name.len() > 120
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        || text.len() > 5 * 1024 * 1024
        || !["application/json", "text/calendar"].contains(&mime.as_str())
    {
        return Err("导出文件无效".into());
    }
    window
        .state::<MobileTools>()
        .0
        .run_mobile_plugin::<()>(
            "exportText",
            serde_json::json!({"name":name,"text":text,"mime":mime}),
        )
        .map_err(|_| "无法打开系统文件分享，请稍后重试".into())
}
#[tauri::command]
pub async fn android_reminder_settings(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只能从主窗口打开设置".into());
    }
    window
        .state::<MobileTools>()
        .0
        .run_mobile_plugin::<()>("reminderSettings", ())
        .map_err(|_| "无法打开系统提醒设置".into())
}

#[tauri::command]
pub async fn android_launch_subject(window: tauri::WebviewWindow) -> Result<Option<u32>, String> {
    if window.label() != "main" {
        return Err("只能从主窗口读取通知".into());
    }
    window
        .state::<MobileTools>()
        .0
        .run_mobile_plugin("consumeLaunch", ())
        .map_err(|_| "无法读取启动通知".into())
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct WidgetTick {
    id: u32,
    from: u32,
    to: u32,
}
/// Leaves the schedule for the home screen widget and returns what was marked there.
#[tauri::command]
pub async fn android_widget_publish(
    window: tauri::WebviewWindow,
    snapshot: String,
    settled: Vec<WidgetTick>,
) -> Result<Vec<WidgetTick>, String> {
    if window.label() != "main" || snapshot.len() > 512 * 1024 {
        return Err("小组件数据无效".into());
    }
    let settled = serde_json::to_string(&settled).map_err(|e| e.to_string())?;
    window
        .state::<MobileTools>()
        .0
        .run_mobile_plugin(
            "publishWidget",
            serde_json::json!({"snapshot":snapshot,"settled":settled}),
        )
        .map_err(|_| "无法更新桌面小组件".into())
}
#[tauri::command]
pub async fn android_widget_pin(window: tauri::WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("只能从主窗口添加小组件".into());
    }
    window
        .state::<MobileTools>()
        .0
        .run_mobile_plugin("pinWidget", ())
        .map_err(|_| "无法添加桌面小组件".into())
}

#[tauri::command]
pub async fn android_check_update(window: tauri::WebviewWindow) -> Result<Option<serde_json::Value>, String> {
    if window.label() != "main" { return Err("只能从主窗口检查更新".into()); }
    window.state::<MobileTools>().0.run_mobile_plugin("checkUpdate", ())
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn android_install_update(window: tauri::WebviewWindow, expected_version: String) -> Result<String, String> {
    if window.label() != "main" { return Err("只能从主窗口安装更新".into()); }
    window.state::<MobileTools>().0.run_mobile_plugin("installUpdate", serde_json::json!({"expectedVersion": expected_version}))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn android_update_status(window: tauri::WebviewWindow) -> Result<serde_json::Value, String> {
    if window.label() != "main" { return Err("只能从主窗口读取更新进度".into()); }
    window.state::<MobileTools>().0.run_mobile_plugin("updateStatus", ()).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn android_cancel_update(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" { return Err("只能从主窗口取消更新".into()); }
    window.state::<MobileTools>().0.run_mobile_plugin("cancelUpdate", ()).map_err(|e| e.to_string())
}
