#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// 업데이트 알림: 나중에 릴리스 URL 넣기 (src-tauri/tauri.conf.json > plugins.updater.endpoints).
// 자동 업데이트가 아니라, 새 버전 알림 + 사용자가 선택하는 방식이다.
// 실제 업데이트 서버는 아직 없다.
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
