// 앱 설정 (뼈대). 서버 저장 없음 — 브라우저 로컬에만 둔다.

import type { AdvancedSettings } from "./advancedSettings";
import { DEFAULT_ADVANCED_SETTINGS, sanitizeAdvancedSettings } from "./advancedSettings";

export interface AppSettings {
  /** 생성 이미지를 자동 저장할 본인 컴퓨터 폴더. 기본값은 비움(미지정). */
  imageSaveFolder: string;
  /** 캔버스 고급 설정. 기본값은 전부 OFF(확장 0, 태그 방식 2). */
  advancedSettings: AdvancedSettings;
}

export const DEFAULT_SETTINGS: AppSettings = {
  imageSaveFolder: "",
  advancedSettings: DEFAULT_ADVANCED_SETTINGS,
};

const STORAGE_KEY = "canvas-atelier-settings";

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      advancedSettings: sanitizeAdvancedSettings(parsed.advancedSettings),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 저장 실패 시 무시한다 (뼈대).
  }
}

// 폴더 선택 UI는 플레이스홀더이다.
// 실제 폴더 고르기는 나중에 Tauri 다이얼로그로 연동한다.
