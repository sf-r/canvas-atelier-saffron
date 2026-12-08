#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// 업데이트 알림: 나중에 릴리스 URL 넣기 (src-tauri/tauri.conf.json > plugins.updater.endpoints).
// 자동 업데이트가 아니라, 새 버전 알림 + 사용자가 선택하는 방식이다.
// 실제 업데이트 서버는 아직 없다.
//
// dialog/fs 플러그인: NAI 팝업에서 만든 이미지를 본인 컴퓨터 폴더에 저장할 때 쓴다
// (저장 다이얼로그 + 지정 폴더 쓰기). 권한은 capabilities/default.json에 있다.
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
