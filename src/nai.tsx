import React from "react";
import ReactDOM from "react-dom/client";
import NaiPopup from "./components/NaiPopup";
import { applyNaiTheme, loadNaiThemeId } from "./lib/naiTheme";

// 팝업이 그려지기 전에 테마 CSS 변수를 깐다 (기본 다크 — nais3와 동일).
applyNaiTheme(loadNaiThemeId());

ReactDOM.createRoot(document.getElementById("nai-root")!).render(
  <React.StrictMode>
    <NaiPopup />
  </React.StrictMode>,
);
