// NAI 프롬프트 기능 — nais3-personal과 동일한 동작.
// 확정 소스: sf-r/nais-custom main —
// src/renderer/src/components/prompt-panel.tsx,
// src/renderer/src/components/prompt-preset-bar.tsx,
// src/renderer/src/stores/prompt-presets-store.ts,
// src/renderer/src/lib/prompt-weights.ts,
// src/main/fragments/processor.ts, src/shared/slots.ts, src/shared/fragment-path.ts,
// src/renderer/src/stores/generation-store.ts (mergePromptParts),
// src/renderer/src/browser/local-services.ts (countTokens),
// src/shared/nai-models.ts (promptTokenLimit, modelCapabilities),
// src/main/nai/payload.ts (characterPrompts 전송 형식).
// nais3의 Worker 백엔드(R2/큐 등)는 가져오지 않았다.
//
// 토큰 수에 대한 주의:
// nais3는 V5에 Qwen 3.5 토크나이저, 이전 모델에 T5 vocab을 쓴다.
// 둘 다 수 MB짜리 토크나이저 파일이 필요해서 이 팝업(백엔드 없음)에는 지금 넣을 수 없고,
// 대신 이미 들어 있는 js-tiktoken o200k_base로 근사치를 센다.
// 전처리(슬롯 미리보기 → 주석 제거 → 와일드카드 미리보기)와 한도는 nais3와 정확히 같다.
// 배지에는 "약"을 붙여 근사치임을 표시한다.

import { getEncoding } from "js-tiktoken";
import { isV5Model, removeComments } from "./nai";
import type { NaiModelId } from "./nai";

// ---------------------------------------------------------------------------
// 3분할 프롬프트 (고정/가변/상세) — nais3 promptSplit과 동일
// ---------------------------------------------------------------------------

export type SplitPartKey = "base" | "additional" | "detail";

export interface PromptParts {
  base: string;
  additional: string;
  detail: string;
}

export const EMPTY_PROMPT_PARTS: PromptParts = { base: "", additional: "", detail: "" };

/** 비어 있지 않은 조각을 ", "로 이어 붙인다 (nais3 mergePromptParts와 동일). */
export function mergePromptParts(parts: PromptParts): string {
  return [parts.base, parts.additional, parts.detail]
    .filter((p) => p.trim())
    .join(", ");
}

/** 3분할 켤 때 기존 prompt를 base로 재시드한다 (nais3 splitPromptForPreset와 동일). */
export function splitPromptForPreset(prompt: string): PromptParts {
  return { base: prompt, additional: "", detail: "" };
}

// ---------------------------------------------------------------------------
// 토큰 한도·캐릭터 수 (nais3 src/shared/nai-models.ts와 동일)
// ---------------------------------------------------------------------------

/** V5 Full 계열 (High·Medium) — Qwen 1471 토큰 한도를 공유한다. */
export function isV5FullModel(model: string): boolean {
  return model === "nai-diffusion-5-full" || model === "nai-diffusion-5-full-medium";
}

/** 프롬프트 토큰 한도: V5 Full 1471 / V5 703 / 그 외 512. */
export function promptTokenLimit(model: string): number {
  if (isV5FullModel(model)) return 1471;
  if (isV5Model(model)) return 703;
  return 512;
}

/** 모델별 최대 캐릭터 수: V5 32 / 그 외 6. */
export function maxCharactersForModel(model: string): number {
  return isV5Model(model) ? 32 : 6;
}

// ---------------------------------------------------------------------------
// 가중치 문법 파서 (nais3 src/renderer/src/lib/prompt-weights.ts와 동일)
// {...} 중첩당 ×1.05, [...] 중첩당 ÷1.05, N::...:: 수치 가중치 (음수 가능).
// <...> 조각, #으로 시작하는 줄은 주석.
// ---------------------------------------------------------------------------

export interface WeightSegment {
  start: number;
  end: number;
  weight: number;
}

const WEIGHT_STEP = 1.05;
const NUMERIC_OPEN = /^(-?\d+(?:\.\d+)?)::/;

export function parseWeights(text: string): WeightSegment[] {
  const segments: WeightSegment[] = [];
  let braces = 0;
  let brackets = 0;
  const numeric: number[] = [];

  const effective = (): number => {
    const base = numeric.length > 0 ? numeric[numeric.length - 1] : 1;
    return base * Math.pow(WEIGHT_STEP, braces) * Math.pow(WEIGHT_STEP, -brackets);
  };

  let segStart = 0;
  let segWeight = effective();
  const boundary = (pos: number): void => {
    const w = effective();
    if (w === segWeight) return;
    if (pos > segStart) segments.push({ start: segStart, end: pos, weight: segWeight });
    segStart = pos;
    segWeight = w;
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "{") {
      braces++;
      boundary(i);
      i++;
    } else if (ch === "}") {
      if (braces > 0) braces--;
      boundary(i + 1);
      i++;
    } else if (ch === "[") {
      brackets++;
      boundary(i);
      i++;
    } else if (ch === "]") {
      if (brackets > 0) brackets--;
      boundary(i + 1);
      i++;
    } else if (text.startsWith("::", i) && numeric.length > 0) {
      numeric.pop();
      boundary(i + 2);
      i += 2;
    } else {
      const m = NUMERIC_OPEN.exec(text.slice(i));
      if (m) {
        numeric.push(Number(m[1]));
        boundary(i);
        i += m[0].length;
      } else {
        i++;
      }
    }
  }
  if (text.length > segStart)
    segments.push({ start: segStart, end: text.length, weight: segWeight });
  return segments;
}

export interface HighlightRange {
  start: number;
  end: number;
  /** null이면 배경 없음. 강조는 붉은빛, 약화·음수는 푸른빛, 조각은 녹색, 주석은 회색. */
  bg: string | null;
}

const WEIGHT_DOWN_BG = "rgba(60, 110, 220, 0.18)";

function weightBackground(weight: number): string | null {
  if (weight === 1) return null;
  if (weight <= 0) return WEIGHT_DOWN_BG;
  const steps = Math.abs(Math.log(weight) / Math.log(WEIGHT_STEP));
  const alpha = Math.min(0.1 + steps * 0.09, 0.48);
  return weight > 1
    ? `rgba(220, 60, 60, ${alpha.toFixed(2)})`
    : `rgba(60, 110, 220, ${alpha.toFixed(2)})`;
}

/** #로 시작하는 줄 전체의 [시작, 끝) 구간 (removeComments와 동일 규칙). */
function commentSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    if (line.trimStart().startsWith("#")) {
      spans.push({ start: offset, end: offset + line.length });
    }
    offset += line.length + 1;
  }
  return spans;
}

/** 가중치 + 조각 + 주석을 합친 최종 하이라이트 구간. 주석 > 조각 > 가중치 순으로 우선. */
export function highlightRanges(text: string): HighlightRange[] {
  const fragments = [...text.matchAll(/<[^<>\n]+>/g)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
  const inFragment = (pos: number): boolean =>
    fragments.some((f) => f.start <= pos && pos < f.end);

  const comments = commentSpans(text);
  const inComment = (pos: number): boolean =>
    comments.some((c) => c.start <= pos && pos < c.end);

  const bounds = new Set<number>([0, text.length]);
  const weights = parseWeights(text);
  for (const s of weights) {
    bounds.add(s.start);
    bounds.add(s.end);
  }
  for (const f of fragments) {
    bounds.add(f.start);
    bounds.add(f.end);
  }
  for (const c of comments) {
    bounds.add(c.start);
    bounds.add(c.end);
  }
  const sorted = [...bounds].sort((a, b) => a - b);

  const ranges: HighlightRange[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    const bg = inComment(start)
      ? "rgba(128, 128, 128, 0.20)"
      : inFragment(start)
        ? "rgba(40, 160, 90, 0.18)"
        : weightBackground(weights.find((s) => s.start <= start && start < s.end)?.weight ?? 1);
    const prev = ranges[ranges.length - 1];
    if (prev && prev.bg === bg) prev.end = end;
    else ranges.push({ start, end, bg });
  }
  return ranges;
}

// ---------------------------------------------------------------------------
// 조각/와일드카드 처리 (nais3 src/main/fragments/processor.ts와 동일)
// <이름> 랜덤 줄, <*이름> 순차, <a|b|c> 인라인 랜덤, (a, b/c, d) 괄호,
// a/b/c 단순 슬래시. 재귀 깊이 가드 10.
// ---------------------------------------------------------------------------

/** 조각 경로는 대소문자 무시, 구분자 주위 공백 허용 (nais3 fragment-path와 동일). */
export function normalizeFragmentPath(path: string): string {
  return path
    .trim()
    .toLowerCase()
    .replace(/\s*\/\s*/g, "/");
}

export interface FragmentSource {
  /** path("폴더/이름" 또는 "이름")로 조각 줄 목록 조회. 없으면 null */
  getLines: (path: string) => string[] | null;
}

const MAX_WILDCARD_DEPTH = 10;
const sequentialCounters = new Map<string, number>();

export function resetSequentialCounters(): void {
  sequentialCounters.clear();
}

function processFileWildcards(
  prompt: string,
  source: FragmentSource,
  rng: () => number,
  depth: number,
  peek: boolean,
): string {
  if (depth > MAX_WILDCARD_DEPTH) return prompt;
  const filePattern = /<([^<>]+)>/g;

  return prompt.replace(filePattern, (match, content: string) => {
    const raw = content.trim();
    const isSlot = raw.startsWith("@");
    const trimmed = isSlot ? raw.slice(1).trim() : raw;
    // 슬롯은 조각 목록과 별개 — 이름 슬롯이 여기까지 남았으면 조각에서 찾지 않는다
    if (isSlot && !trimmed.includes("|")) return "";

    // 인라인 와일드카드: <a|b|c>
    if (trimmed.includes("|")) {
      const options = trimmed
        .split("|")
        .map((o) => o.trim())
        .filter((o) => o.length > 0);
      if (options.length === 0) return match;
      return options[Math.floor(rng() * options.length)];
    }

    // 순차 모드: <*이름>
    const isSequential = trimmed.startsWith("*");
    const path = normalizeFragmentPath(isSequential ? trimmed.slice(1) : trimmed);
    if (!path) return match;

    const lines = source.getLines(path);
    if (!lines || lines.length === 0) return match; // 조각 없으면 원본 유지

    let line: string;
    if (isSequential) {
      const index = sequentialCounters.get(path) ?? 0;
      line = lines[index % lines.length];
      // peek(토큰 카운트 등 미리보기)일 땐 순차 카운터를 소모하지 않는다
      if (!peek) sequentialCounters.set(path, index + 1);
    } else {
      line = lines[Math.floor(rng() * lines.length)];
    }

    // 선택된 줄 안의 중첩 조각 재귀 치환
    return processFileWildcards(line, source, rng, depth + 1, peek);
  });
}

/** (a, b/c, d) — 괄호 안에 슬래시가 있으면 옵션 세트 중 하나 선택 (nais3와 동일). */
function processParenthesisWildcards(prompt: string, rng: () => number): string {
  const parenPattern = /\(([^()]+)\/[^()]+\)/g;
  return prompt.replace(parenPattern, (_match, content: string) => {
    const options = content
      .split("/")
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
    if (options.length <= 1) return content;
    return options[Math.floor(rng() * options.length)];
  });
}

/** 쉼표 구분 태그 안의 a/b/c (공백 없음, URL 아님). 줄 단위로 처리해 개행을 보존한다 */
function processSimpleWildcards(prompt: string, rng: () => number): string {
  return prompt
    .split("\n")
    .map((line) =>
      line
        .split(",")
        .map((tag) => {
          const trimmed = tag.trim();
          if (
            trimmed.includes("/") &&
            !trimmed.startsWith("http") &&
            !trimmed.includes("://") &&
            !trimmed.includes(" ")
          ) {
            const options = trimmed
              .split("/")
              .map((o) => o.trim())
              .filter((o) => o.length > 0);
            if (options.length > 1) return options[Math.floor(rng() * options.length)];
          }
          return trimmed;
        })
        .join(", "),
    )
    .join("\n");
}

export function processWildcards(
  prompt: string,
  source: FragmentSource,
  rng: () => number = Math.random,
  /** true면 순차 카운터를 소모하지 않는 미리보기 치환 (토큰 카운트용) */
  peek = false,
): string {
  if (!prompt) return prompt;
  let result = processFileWildcards(prompt, source, rng, 0, peek);
  result = processParenthesisWildcards(result, rng);
  result = processSimpleWildcards(result, rng);
  return result;
}

// ---------------------------------------------------------------------------
// 슬롯 (nais3 src/shared/slots.ts와 동일 — 미리보기·채우기만)
// <@이름> 이름 슬롯, <@a|b> 인라인 슬롯.
// ---------------------------------------------------------------------------

/** 한 번에 예약할 수 있는 최대 장수 (조합 × 수량). 실수로 수천 장 예약되는 것을 막는다 (nais3와 동일). */
export const MAX_SLOT_QUEUE = 1000;

export interface NaiSlotDefinition {
  /** 같은 슬롯끼리 묶는 키 (정규화한 슬롯 이름 또는 인라인 원문). */
  key: string;
  /** 화면 표시용 이름. */
  name: string;
  values: string[];
}

/** 항목 이름이 없을 때 값(프롬프트) 앞의 태그 몇 개로 대신한다 (nais3 fallbackSlotLabel과 동일). */
export function fallbackSlotLabel(value: string): string {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" ")
    .slice(0, 40);
}

function requestTextsForSlots(texts: string[]): string[] {
  return texts.filter((text): text is string => typeof text === "string");
}

/** 프롬프트 줄 단위 주석(`#`으로 시작하는 줄)은 슬롯을 찾을 때도 무시한다 (nais3와 동일). */
function withoutCommentLines(text: string): string {
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
}

/**
 * 여러 텍스트에 쓰인 슬롯을 처음 나온 순서대로 찾는다. 값이 없는 슬롯은 missing에 들어간다.
 * (nais3 scanSlots와 동일 — Atelier의 SlotLineSource는 라벨이 없어 라벨은 값에서 만든다.)
 */
export function findSlotDefinitions(
  texts: string[],
  source: SlotLineSource,
): { slots: NaiSlotDefinition[]; missing: string[] } {
  const found = new Map<string, NaiSlotDefinition>();
  const missing = new Map<string, string>();
  for (const text of requestTextsForSlots(texts)) {
    for (const match of withoutCommentLines(text).matchAll(SLOT_PATTERN)) {
      const parsed = slotKey(match[1]);
      if (!parsed || found.has(parsed.key) || missing.has(parsed.key)) continue;
      const values = parsed.inline ?? source.getLines(parsed.key) ?? [];
      if (values.length === 0) missing.set(parsed.key, parsed.name);
      else found.set(parsed.key, { key: parsed.key, name: parsed.name, values });
    }
  }
  return { slots: [...found.values()], missing: [...missing.values()] };
}

export function countSlotCombinations(slots: readonly NaiSlotDefinition[]): number {
  return slots.reduce((total, slot) => total * slot.values.length, 1);
}

function fillTextWithSlots(text: string, fills: Map<string, string>): string {
  return text.replace(SLOT_PATTERN, (match, raw: string) => {
    const parsed = slotKey(raw);
    if (!parsed) return match;
    return fills.get(parsed.key) ?? match;
  });
}

export interface NaiSlotFill {
  name: string;
  index: number;
  value: string;
  label: string;
}

export interface NaiSlotExpansion {
  /** 슬롯 값이 채워진 텍스트들 (입력 순서와 같다). */
  texts: string[];
  fills: NaiSlotFill[];
  /** 파일 이름·표시용 라벨 ("값1_값2"). */
  slotLabel: string;
}

/**
 * 텍스트들을 슬롯 조합만큼 펼친다. 슬롯이 없으면 원래 텍스트 하나를 그대로 돌려준다.
 * 순서는 첫 슬롯이 가장 바깥 (인물 A의 씬 1·2·3 → 인물 B의 씬 1·2·3 …) — nais3 expandSlots와 동일.
 */
export function expandSlotCombinations(
  texts: string[],
  source: SlotLineSource,
  slots: readonly NaiSlotDefinition[] = findSlotDefinitions(texts, source).slots,
): NaiSlotExpansion[] {
  if (slots.length === 0) return [{ texts, fills: [], slotLabel: "" }];
  const total = countSlotCombinations(slots);
  const expansions: NaiSlotExpansion[] = [];
  for (let combination = 0; combination < total; combination++) {
    let rest = combination;
    const indices = new Array<number>(slots.length);
    for (let position = slots.length - 1; position >= 0; position--) {
      const size = slots[position].values.length;
      indices[position] = rest % size;
      rest = Math.floor(rest / size);
    }
    const fills = new Map<string, string>();
    const described: NaiSlotFill[] = [];
    slots.forEach((slot, position) => {
      const value = slot.values[indices[position]];
      fills.set(slot.key, value);
      described.push({
        name: slot.name,
        index: indices[position],
        value,
        label: fallbackSlotLabel(value),
      });
    });
    expansions.push({
      texts: texts.map((t) => fillTextWithSlots(t, fills)),
      fills: described,
      slotLabel: described.map((fill) => fill.label).join("_"),
    });
  }
  return expansions;
}

export interface NaiSlotLine {
  text: string;
  checked: boolean;
}

export interface NaiSlot {
  id: string;
  name: string;
  lines: NaiSlotLine[];
}

const SLOT_PATTERN = /<@([^<>]+)>/g;

/** 슬롯 이름 정규화 (nais3 normalizeSlotName과 동일 — 앞뒤 공백 제거, 소문자). */
export function normalizeSlotName(name: string): string {
  return name.trim().toLowerCase();
}

interface SlotKey {
  key: string;
  name: string;
  inline: string[] | null;
}

function slotKey(raw: string): SlotKey | null {
  const body = raw.trim();
  if (!body) return null;
  if (body.includes("|")) {
    const options = body
      .split("|")
      .map((option) => option.trim())
      .filter(Boolean);
    return options.length ? { key: `|${options.join("|")}`, name: body, inline: options } : null;
  }
  const name = normalizeSlotName(body);
  return name ? { key: name, name: body, inline: null } : null;
}

export interface SlotLineSource {
  /** 이름으로 체크된 줄 목록 조회. 없으면 빈 배열 */
  getLines: (key: string) => string[];
}

/**
 * 미리보기(토큰 수 등)용: 각 슬롯 자리에 첫 값을 넣는다. 값이 없는 슬롯은 지운다.
 * (nais3 previewSlotText와 동일)
 */
export function previewSlotText(text: string, source: SlotLineSource): string {
  return text.replace(SLOT_PATTERN, (_match, raw: string) => {
    const parsed = slotKey(raw);
    if (!parsed) return "";
    return (parsed.inline ?? source.getLines(parsed.key) ?? [])[0] ?? "";
  });
}

/** 생성용: 각 슬롯 자리에 체크된 줄 중 하나를 랜덤으로 채운다. */
export function fillSlotsRandom(
  text: string,
  source: SlotLineSource,
  rng: () => number = Math.random,
): string {
  return text.replace(SLOT_PATTERN, (match, raw: string) => {
    const parsed = slotKey(raw);
    if (!parsed) return match;
    const values = parsed.inline ?? source.getLines(parsed.key) ?? [];
    if (values.length === 0) return match;
    return values[Math.floor(rng() * values.length)];
  });
}

/** 프롬프트에 쓰였지만 값이 없는 슬롯 이름 목록 (nais3 findMissingSlots와 동일). */
export function findMissingSlots(text: string, source: SlotLineSource): string[] {
  const missing: string[] = [];
  for (const match of text.matchAll(SLOT_PATTERN)) {
    const parsed = slotKey(match[1]);
    if (!parsed) continue;
    if (parsed.inline) continue;
    if (missing.includes(parsed.key)) continue;
    if (source.getLines(parsed.key).length === 0) missing.push(parsed.name);
  }
  return missing;
}

// ---------------------------------------------------------------------------
// 토큰 수 (nais3 countTokens와 같은 전처리, 근사 카운터)
// nais3 전처리 순서: previewSlotText → removeComments → processWildcards(peek).
// 카운터는 js-tiktoken o200k_base 근사치 — "약" 표시와 함께 쓴다.
// ---------------------------------------------------------------------------

let o200kEncoding: ReturnType<typeof getEncoding> | null = null;

function getO200k(): ReturnType<typeof getEncoding> {
  if (!o200kEncoding) o200kEncoding = getEncoding("o200k_base");
  return o200kEncoding;
}

/**
 * 토큰 수 미리보기용 최종 텍스트: 슬롯 첫 값 → 주석 제거 → 와일드카드 미리보기.
 * (nais3 tokens:count 핸들러와 동일한 순서)
 */
export function previewPromptText(
  text: string,
  fragments: FragmentSource,
  slots: SlotLineSource,
): string {
  return processWildcards(removeComments(previewSlotText(text, slots)), fragments, () => 0, true);
}

/** 가중치 표기({}[]N::)를 지우고 토큰 수를 센다 (nais3 countT5의 정리와 같은 취지). */
export function countNaiTokens(text: string, _model: string): number {
  const cleaned = text
    .replace(/[[\\]{}]/g, "")
    .replace(/-?\d*\.?\d*::/g, "");
  if (!cleaned.trim()) return 0;
  return getO200k().encode(cleaned).length;
}

// ---------------------------------------------------------------------------
// 캐릭터 프롬프트 (nais3 characterPrompts와 동일 형식)
// center는 5×5 그리드 좌표(0.1~0.9). useCoords가 꺼져 있거나 캐릭터가 2명 미만이면
// 전송 시 0.5/0.5로 채워 보낸다 (payload.ts와 동일).
// ---------------------------------------------------------------------------

export interface NaiCharacterPrompt {
  id: string;
  name: string;
  prompt: string;
  negativePrompt: string;
  enabled: boolean;
  center: { x: number; y: number };
}

export const CHARACTER_GRID = [0.1, 0.3, 0.5, 0.7, 0.9];

export function newCharacterPrompt(index: number): NaiCharacterPrompt {
  return {
    id: `char-${Date.now()}-${index}`,
    name: `캐릭터 ${index + 1}`,
    prompt: "",
    negativePrompt: "",
    enabled: true,
    center: { x: 0.5, y: 0.5 },
  };
}

// ---------------------------------------------------------------------------
// 조각 (로컬 저장소) — nais3 fragments-store의 팝업용 축소판.
// 폴더는 두지 않고 이름(폴더/이름 형태 포함)으로 관리한다.
// ---------------------------------------------------------------------------

export interface NaiFragment {
  id: string;
  name: string;
  /** 여러 줄 — 생성 시 한 줄을 랜덤으로 고른다. */
  content: string;
}

const FRAGMENTS_KEY = "canvas-atelier-nai-fragments";

export function loadFragments(): NaiFragment[] {
  try {
    const raw = JSON.parse(localStorage.getItem(FRAGMENTS_KEY) ?? "[]") as NaiFragment[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveFragments(items: NaiFragment[]): void {
  localStorage.setItem(FRAGMENTS_KEY, JSON.stringify(items));
}

export function fragmentSource(items: NaiFragment[]): FragmentSource {
  const byPath = new Map<string, string[]>();
  for (const f of items) {
    const lines = f.content
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    byPath.set(normalizeFragmentPath(f.name), lines);
  }
  return { getLines: (path) => byPath.get(normalizeFragmentPath(path)) ?? null };
}

// ---------------------------------------------------------------------------
// 슬롯 (로컬 저장소) — nais3 slots-store의 팝업용 축소판.
// ---------------------------------------------------------------------------

const SLOTS_KEY = "canvas-atelier-nai-slots";

export function loadSlots(): NaiSlot[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SLOTS_KEY) ?? "[]") as NaiSlot[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveSlots(items: NaiSlot[]): void {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(items));
}

export function slotLineSource(items: NaiSlot[]): SlotLineSource {
  const byName = new Map<string, string[]>();
  for (const s of items) {
    byName.set(
      normalizeSlotName(s.name),
      s.lines.filter((l) => l.checked && l.text.trim()).map((l) => l.text.trim()),
    );
  }
  return { getLines: (key) => byName.get(normalizeSlotName(key)) ?? [] };
}

// ---------------------------------------------------------------------------
// 프롬프트 프리셋 (nais3 prompt-presets-store의 팝업용 축소판, localStorage 저장)
// 활성 프리셋은 편집 내용을 자동 저장한다 (NAIS2 방식).
// ---------------------------------------------------------------------------

export interface NaiPresetParams {
  model?: NaiModelId;
  width?: number;
  height?: number;
  steps?: number;
  scale?: number;
  cfgRescale?: number;
  sampler?: string;
  noiseSchedule?: string;
  variety?: boolean;
  qualityToggle?: boolean;
  ucPreset?: number;
  transparentBackground?: boolean;
  effort?: string;
}

export interface NaiPromptPreset {
  id: string;
  name: string;
  prompt: string;
  negativePrompt: string;
  promptParts?: PromptParts | null;
  params?: NaiPresetParams | null;
}

const PRESETS_KEY = "canvas-atelier-nai-prompt-presets";
const PRESET_ACTIVE_KEY = "canvas-atelier-nai-prompt-preset-active";

export function loadPromptPresets(): NaiPromptPreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PRESETS_KEY) ?? "[]") as NaiPromptPreset[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function savePromptPresets(items: NaiPromptPreset[]): void {
  localStorage.setItem(PRESETS_KEY, JSON.stringify(items));
}

export function loadActivePresetId(): string | null {
  return localStorage.getItem(PRESET_ACTIVE_KEY) || null;
}

export function saveActivePresetId(id: string | null): void {
  if (id == null) localStorage.removeItem(PRESET_ACTIVE_KEY);
  else localStorage.setItem(PRESET_ACTIVE_KEY, id);
}

/** 프리셋에 함께 저장되는 파라미터 (nais3 pickPresetParams와 동일 + 투명 배경·Effort). */
export function pickPresetParams(req: {
  model: NaiModelId;
  width: number;
  height: number;
  steps: number;
  scale: number;
  cfgRescale: number;
  sampler: string;
  noiseSchedule: string;
  variety: boolean;
  qualityToggle: boolean;
  ucPreset: number;
  transparentBackground: boolean;
  effort: string;
}): NaiPresetParams {
  return {
    model: req.model,
    width: req.width,
    height: req.height,
    steps: req.steps,
    scale: req.scale,
    cfgRescale: req.cfgRescale,
    sampler: req.sampler,
    noiseSchedule: req.noiseSchedule,
    variety: req.variety,
    qualityToggle: req.qualityToggle,
    ucPreset: req.ucPreset,
    transparentBackground: req.transparentBackground,
    effort: req.effort,
  };
}

/**
 * 프리셋 적용 시 복원할 파라미터 — 저장되지 않은 필드는 기본값으로 채운다.
 * (nais3 presetParamsForApply와 동일 취지)
 */
export function presetParamsForApply(
  params: NaiPresetParams | null | undefined,
  currentModel: NaiModelId,
): NaiPresetParams {
  const stored = Object.fromEntries(
    Object.entries(params ?? {}).filter(([, v]) => v !== undefined),
  ) as NaiPresetParams;
  return { model: params?.model ?? currentModel, ...stored };
}

/** 실질 분할일 때만 저장 — 가변/상세가 비었으면 null (nais3 normalizePresetParts와 동일). */
export function normalizePresetParts(parts: PromptParts | null | undefined): PromptParts | null {
  if (!parts) return null;
  return parts.additional.trim() || parts.detail.trim() ? parts : null;
}

/**
 * 분할 프롬프트를 prompt 전체를 base로 재시드 (nais3 splitPromptForPreset와 동일).
 * 프리셋 적용 시: 저장된 조각의 병합이 프리셋 prompt와 일치할 때만 조각을 쓰고,
 * 아니면 base로 재시드한다 (nais3 partsForApply와 동일).
 */
export function partsForApply(p: Pick<NaiPromptPreset, "prompt" | "promptParts">): PromptParts {
  if (p.promptParts && mergePromptParts(p.promptParts) === p.prompt) return p.promptParts;
  return splitPromptForPreset(p.prompt);
}

// ---------------------------------------------------------------------------
// 3분할 표시 설정 (localStorage — nais3 prompt_split_* 키와 동일 취지)
// ---------------------------------------------------------------------------

const SPLIT_ENABLED_KEY = "canvas-atelier-nai-prompt-split-enabled";
const SPLIT_COLLAPSED_KEY = "canvas-atelier-nai-prompt-split-collapsed";
const SPLIT_SIZES_KEY = "canvas-atelier-nai-prompt-split-sizes";

export function loadSplitEnabled(): boolean {
  return localStorage.getItem(SPLIT_ENABLED_KEY) === "1";
}

export function saveSplitEnabled(enabled: boolean): void {
  localStorage.setItem(SPLIT_ENABLED_KEY, enabled ? "1" : "0");
}

export function loadSplitCollapsed(): Record<SplitPartKey, boolean> {
  const fallback = { base: false, additional: false, detail: false };
  try {
    const raw = JSON.parse(localStorage.getItem(SPLIT_COLLAPSED_KEY) ?? "{}") as Partial<
      Record<SplitPartKey, boolean>
    >;
    return {
      base: raw.base === true,
      additional: raw.additional === true,
      detail: raw.detail === true,
    };
  } catch {
    return fallback;
  }
}

export function saveSplitCollapsed(value: Record<SplitPartKey, boolean>): void {
  localStorage.setItem(SPLIT_COLLAPSED_KEY, JSON.stringify(value));
}

export function loadSplitSizes(): Record<SplitPartKey, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(SPLIT_SIZES_KEY) ?? "{}") as Partial<
      Record<SplitPartKey, number>
    >;
    const base = typeof raw.base === "number" ? raw.base : 0.34;
    const additional = typeof raw.additional === "number" ? raw.additional : 0.33;
    const detail = typeof raw.detail === "number" ? raw.detail : 0.33;
    return { base, additional, detail };
  } catch {
    return { base: 0.34, additional: 0.33, detail: 0.33 };
  }
}

export function saveSplitSizes(value: Record<SplitPartKey, number>): void {
  localStorage.setItem(SPLIT_SIZES_KEY, JSON.stringify(value));
}

// ---------------------------------------------------------------------------
// 캐릭터 프롬프트 (로컬 저장소) — 오버레이에서 편집한 목록을 유지한다.
// ---------------------------------------------------------------------------

const CHARACTERS_KEY = "canvas-atelier-nai-characters";
const USE_COORDS_KEY = "canvas-atelier-nai-use-coords";

export function loadCharacters(): NaiCharacterPrompt[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CHARACTERS_KEY) ?? "[]") as NaiCharacterPrompt[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveCharacters(items: NaiCharacterPrompt[]): void {
  localStorage.setItem(CHARACTERS_KEY, JSON.stringify(items));
}

export function loadUseCoords(): boolean {
  return localStorage.getItem(USE_COORDS_KEY) === "1";
}

export function saveUseCoords(enabled: boolean): void {
  localStorage.setItem(USE_COORDS_KEY, enabled ? "1" : "0");
}
