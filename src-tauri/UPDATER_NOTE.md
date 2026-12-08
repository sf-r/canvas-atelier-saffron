# 업데이트 알림 (뼈대 메모)

- 방식: 자동 업데이트가 아니다. 새 버전이 나오면 알림이 뜨고, 업데이트할 건지 사용자가 선택한다.
- 설정 자리: `src-tauri/tauri.conf.json` > `plugins.updater` (지금은 `active: false`, `endpoints: []`).
- 나중에 릴리스 URL 넣기: `endpoints`에 릴리스(버전 확인용) URL을 넣고 `active`를 `true`로 바꾼다.
  (JSON 파일에는 주석을 쓸 수 없어서, 이 메모 파일과 `src-tauri/src/main.rs`의 주석에 적어 두었다.)
- 실제 업데이트 서버는 아직 없다. 이 파일과 설정은 자리만 마련한 것이다.
- 플러그인 의존성은 `src-tauri/Cargo.toml`에서 아직 주석 처리되어 있다. URL을 넣을 때 함께 활성화한다.
