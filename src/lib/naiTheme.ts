// NAI 팝업 테마 — nais3-personal의 테마와 동일하게.
// nais3 src/renderer/src/stores/theme-store.ts + src/renderer/src/lib/theme-presets.ts:
// - 기본 테마는 다크, 프리셋 'nais3' (무채색 모노크롬 + 주황 강조색).
// - nais3는 CSS 변수(--paper/--surface/--ink/...)를 documentElement에 깔고 Tailwind가
//   참조한다. 이 팝업은 인라인 스타일이라 같은 변수를 깔고 `var(--nai-...)`로 참조한다.
// - 파생색(surface/line/muted/faint)은 nais3 buildWhimsTokens의 혼합 비율과 같은 값으로
//   미리 계산해 고정했다 (neutral↔ink 혼합: surface 4.5%, surface2 9.5%, line 14%,
//   muted는 ink를 neutral 쪽으로 42%, faint는 62% — 다크 기준).
// - 테마는 localStorage에만 저장한다 (서버 저장 없음). 기본값은 다크.

export type NaiThemeId = "dark" | "light";

export interface NaiThemeTokens {
  paper: string;
  surface: string;
  surface2: string;
  ink: string;
  muted: string;
  faint: string;
  line: string;
  accent: string;
  accentInk: string;
  onAccent: string;
  accentSoft: string;
  danger: string;
  dangerInk: string;
  okBg: string;
  okInk: string;
  errBg: string;
  errInk: string;
  successInk: string;
  warningInk: string;
  infoInk: string;
}

export const NAI_THEMES: Record<NaiThemeId, NaiThemeTokens> = {
  dark: {
    paper: "#0f0f10",
    surface: "#19191a",
    surface2: "#242425",
    ink: "#e9e9ea",
    muted: "#8d8d8e",
    faint: "#626263",
    line: "#2e2e2f",
    accent: "#eb9550",
    accentInk: "#eb9550",
    onAccent: "#19191b",
    accentSoft: "rgba(235, 149, 80, 0.16)",
    danger: "#c47a72",
    dangerInk: "#d89a93",
    okBg: "#1a2b1f",
    okInk: "#84ac8e",
    errBg: "#2b1a18",
    errInk: "#d89a93",
    successInk: "#84ac8e",
    warningInk: "#c4b184",
    infoInk: "#8fa4b5",
  },
  light: {
    paper: "#fafafa",
    surface: "#f2f2f3",
    surface2: "#e8e8e9",
    ink: "#19191b",
    muted: "#6f6f70",
    faint: "#9b9b9c",
    line: "#d6d6d7",
    accent: "#c2610a",
    accentInk: "#a85408",
    onAccent: "#ffffff",
    accentSoft: "rgba(194, 97, 10, 0.12)",
    danger: "#a85a52",
    dangerInk: "#a85a52",
    okBg: "#eaf7ea",
    okInk: "#2a662a",
    errBg: "#fdecea",
    errInk: "#a00",
    successInk: "#4c7f5c",
    warningInk: "#8f7638",
    infoInk: "#4f7189",
  },
};

/** 토큰 이름 → CSS 변수 이름 (인라인 스타일에서 `var(--nai-paper)`처럼 참조한다). */
export type NaiThemeVarName = keyof NaiThemeTokens;

export const NAI_THEME_VARS: Record<NaiThemeVarName, string> = {
  paper: "--nai-paper",
  surface: "--nai-surface",
  surface2: "--nai-surface-2",
  ink: "--nai-ink",
  muted: "--nai-muted",
  faint: "--nai-faint",
  line: "--nai-line",
  accent: "--nai-accent",
  accentInk: "--nai-accent-ink",
  onAccent: "--nai-on-accent",
  accentSoft: "--nai-accent-soft",
  danger: "--nai-danger",
  dangerInk: "--nai-danger-ink",
  okBg: "--nai-ok-bg",
  okInk: "--nai-ok-ink",
  errBg: "--nai-err-bg",
  errInk: "--nai-err-ink",
  successInk: "--nai-success-ink",
  warningInk: "--nai-warning-ink",
  infoInk: "--nai-info-ink",
};

const THEME_KEY = "canvas-atelier-nai-theme";

/** 저장된 테마 (없거나 이상하면 다크 — nais3 기본값과 동일). */
export function loadNaiThemeId(): NaiThemeId {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function saveNaiThemeId(id: NaiThemeId): void {
  try {
    localStorage.setItem(THEME_KEY, id);
  } catch {
    // 저장 실패는 무시한다.
  }
}

/**
 * 테마를 문서에 적용한다 — CSS 변수 + color-scheme(네이티브 입력·버튼도 어둡게) +
 * data-nai-theme. 팝업 진입(nai.tsx)에서 한 번, 토글할 때마다 부른다.
 * CSS 변수라 이미 그려진 인라인 스타일도 다시 그리지 않고 바로 바뀐다.
 */
export function applyNaiTheme(id: NaiThemeId): void {
  const tokens = NAI_THEMES[id];
  const style = document.documentElement.style;
  for (const name of Object.keys(NAI_THEME_VARS) as NaiThemeVarName[]) {
    style.setProperty(NAI_THEME_VARS[name], tokens[name]);
  }
  style.setProperty("color-scheme", id);
  document.documentElement.dataset.naiTheme = id;
}
