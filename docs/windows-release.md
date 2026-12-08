# Windows 릴리스 방법

캔버스 아틀리에는 Windows 단일 `.exe`(NSIS 설치 파일)로 배포한다.

## 릴리스 만들기

1. `v*` 태그를 단다. 예: `git push origin v0.0.1`
2. `.github/workflows/release.yml` 워크플로우가 `windows-latest` 러너에서
   `npm install` → `npm run build` → `npm run tauri:build`를 실행한다.
3. 나온 NSIS 설치 `.exe`를 GitHub Release 자산으로 올린다.
   (`.exe` 바이너리는 저장소 커밋에 넣지 않는다.)

## 참고

- 번들 설정: `src-tauri/tauri.conf.json` (`bundle.targets: ["nsis"]`)
- 이미지 저장 폴더, 업데이트 알림 설정도 같은 파일에 있다.
- 첫 릴리스(v0.0.1)는 워크플로우 파일이 `main`에 들어갈 때 부트스트랩으로
  태그와 Release를 직접 만든다. 이후 릴리스는 태그 푸시로 한다.
