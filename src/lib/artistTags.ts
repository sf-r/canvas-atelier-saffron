// 아티스트 태그 — 로컬 목록만 관리한다 (서버·외부 호출 없음).
// nais3-personal의 아티스트 태그 분석은 외부(HF Space)를 부르지만, 이 앱은
// 백엔드가 없으므로 태그를 직접 적어 목록으로 두고 프롬프트에 붙이는 방식으로 한다.
// 태그는 브라우저 로컬에만 저장한다.

const STORAGE_KEY = "canvas-atelier-artist-tags";

export function loadArtistTags(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t): t is string => typeof t === "string" && t.trim() !== "");
  } catch {
    return [];
  }
}

export function saveArtistTags(tags: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tags));
  } catch {
    // 저장 실패 시 무시한다.
  }
}

/** 쉼표로 나눈 태그들을 다듬어 중복 없이 합친다. */
export function parseTags(text: string): string[] {
  return text
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t !== "");
}

export function mergeTags(existing: string[], added: string[]): string[] {
  const seen = new Set(existing.map((t) => t.toLowerCase()));
  const out = [...existing];
  for (const tag of added) {
    if (!seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out;
}

/** 프롬프트 뒤에 붙일 태그 문자열 (", "로 잇는다). */
export function tagsForPrompt(tags: string[]): string {
  return tags.join(", ");
}
