// 기록·라이브러리 검색 — nais3-personal PR #10의 FTS5 전문 검색 + 필터 바를
// 브라우저 IndexedDB 환경에 맞게 옮긴 것이다.
// nais3는 Electron main + SQLite FTS5 인덱스(`src/main/search/`)와
// `image-filter-bar.tsx`를 쓰지만, 이 팝업은 서버·DB가 없어 FTS5를 쓸 수 없다.
// 대신 nais3의 인메모리 매처(`matchesSearchDocument`, `src/shared/search-query.ts`)와
// 같은 의미의 순수 함수로 구현한다 — 검색어 문법·필터 종류·매칭 규칙을 그대로 따른다.
// 데이터가 작아(기록 60장·라이브러리 300장) 전체 목록을 메모리에 올려 필터링한다.
//
// 검색어 문법 (nais3와 동일):
//   artist:이름 / char:이름 / seed:123 / model:v5 / kind:t2i — 필드 지정
//   -제외 / "따옴표 구문" — 제외·정확 구문
//   숫자만 입력하면 시드 일치 또는 텍스트 포함 (seedOrText)
// 필터 팝오버: 모델·종류·작가·캐릭터·시드·날짜 범위.

import { generationModelFor, NAI_V5_FULL_MEDIUM } from "./nai";
import type { NaiHistoryMetadata, NaiHistoryRecord } from "./naiHistory";
import type { NaiLibraryItem } from "./naiLibrary";

/** 기록·라이브러리 공용 검색 필터 (nais3 ImageSearchFilter와 동일 — 즐겨찾기 제외). */
export interface NaiImageSearchFilter {
  query?: string;
  artists?: string[];
  characters?: string[];
  models?: string[];
  kinds?: NaiSearchKindGroup[];
  seed?: number;
  dateFromUtc?: string | null;
  dateToUtc?: string | null;
}

/** Atelier 기록·라이브러리에 있는 종류만 (t2i/i2i/inpaint). */
export type NaiSearchKindGroup = "t2i" | "i2i" | "inpaint";

export const SEARCH_KIND_GROUPS: readonly NaiSearchKindGroup[] = ["t2i", "i2i", "inpaint"];

export const NAI_SEARCH_KIND_LABELS: Record<NaiSearchKindGroup, string> = {
  t2i: "텍스트",
  i2i: "img2img",
  inpaint: "인페인트",
};

export function isSearchKindGroup(value: string): value is NaiSearchKindGroup {
  return (SEARCH_KIND_GROUPS as readonly string[]).includes(value);
}

/** 필터에 보여 줄 표준 모델 — 색인에 다른 모델이 있으면 그 id가 그대로 덧붙는다. */
export const SEARCH_MODELS: readonly { id: string; label: string; aliases: readonly string[] }[] =
  [
    { id: "nai-diffusion-5-full", label: "V5 Full (High)", aliases: ["v5-full", "v5-high", "v5"] },
    {
      id: NAI_V5_FULL_MEDIUM,
      label: "V5 Full (Medium)",
      aliases: ["v5-medium", "v5-full-medium"],
    },
    { id: "nai-diffusion-5-curated", label: "V5 Curated", aliases: ["v5-curated"] },
    {
      id: "nai-diffusion-4-5-full",
      label: "V4.5 Full",
      aliases: ["v4.5-full", "v45-full", "v4.5"],
    },
    {
      id: "nai-diffusion-4-5-curated",
      label: "V4.5 Curated",
      aliases: ["v4.5-curated", "v45-curated"],
    },
    { id: "nai-diffusion-4-full", label: "V4 Full", aliases: ["v4-full", "v4"] },
    { id: "nai-diffusion-3", label: "V3", aliases: ["v3"] },
    { id: "nai-diffusion-furry-3", label: "V3 Furry", aliases: ["v3-furry", "furry-v3"] },
  ];

export function searchModelLabel(id: string): string {
  return SEARCH_MODELS.find((m) => m.id === id)?.label ?? id;
}

/** `model:` 값 → 모델 id. 별칭·API id 모두 받는다 */
export function resolveSearchModel(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (!v) return null;
  const known = SEARCH_MODELS.find((m) => m.id === v || m.aliases.includes(v));
  if (known) return known.id;
  return v.startsWith("nai-diffusion-") ? v : null;
}

export type SearchTermField = "any" | "artist" | "character";

/** 정규화된 텍스트 조건 하나 */
export interface SearchTerm {
  field: SearchTermField;
  text: string;
  negate: boolean;
}

export interface CompiledSearch {
  terms: SearchTerm[];
  models: string[];
  excludedModels: string[];
  kinds: string[];
  excludedKinds: string[];
  seed: number | null;
  /** 검색어 전체가 숫자 하나일 때 — 시드 일치 또는 그 숫자를 텍스트로 포함 */
  seedOrText: number | null;
  dateFromUtc: string | null;
  dateToUtc: string | null;
}

const MAX_SEED = 4294967295;
const KEYS = new Set(["artist", "char", "character", "seed", "model", "kind"]);

interface RawToken {
  value: string;
  negate: boolean;
  /** 따옴표로 시작한 토큰은 key:value로 해석하지 않는다 */
  literal: boolean;
}

/** 공백·쉼표로 나누되 따옴표 안은 한 토큰. `-`로 시작하면 제외 */
function tokenize(query: string): RawToken[] {
  const tokens: RawToken[] = [];
  let current = "";
  let inQuote = false;
  let started = false;
  let negate = false;
  let literal = false;
  const flush = (): void => {
    if (started && current.trim()) tokens.push({ value: current.trim(), negate, literal });
    current = "";
    started = false;
    negate = false;
    literal = false;
  };
  for (const ch of query) {
    if (ch === '"') {
      if (!started) {
        started = true;
        literal = true;
      }
      inQuote = !inQuote;
      continue;
    }
    if (!inQuote && (ch === "," || /\s/.test(ch))) {
      flush();
      continue;
    }
    if (!started) {
      started = true;
      if (ch === "-") {
        negate = true;
        continue;
      }
    }
    current += ch;
  }
  flush();
  return tokens;
}

function parseSeed(value: string): number | null {
  if (!/^\d{1,10}$/.test(value.trim())) return null;
  const n = Number(value);
  return n <= MAX_SEED ? n : null;
}

/**
 * 검색용 정규화: 소문자, 가중치·강조 구문(`1.2::tag::`, `{}`, `[]`, `()`) 제거, 언더스코어를 공백으로.
 * Danbooru식 `blue_eyes`와 `blue eyes`가 같은 문서·같은 검색어가 된다.
 * (nais3 normalizeSearchText와 동일)
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/-?\d+(?:\.\d+)?::/g, " ")
    .replace(/::/g, " ")
    .replace(/[{}[\]()]/g, " ")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 작가 태그의 정규 이름 — 정규화 후 공백을 _로 (artist_text의 공백 구분을 지키기 위해) */
export function canonicalArtist(name: string): string {
  return normalizeSearchText(name).replace(/ /g, "_");
}

const ARTIST_RE = /artist:\s*([^,\n{}[\]|:]+)/gi;

/** 프롬프트들에서 `artist:이름` 태그를 뽑는다 (`1.2::artist:wlop::`, `{artist:foo}` 포함). 중복 제거 */
export function extractArtists(texts: readonly string[]): string[] {
  const out = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(ARTIST_RE)) {
      const name = canonicalArtist(match[1]);
      if (name) out.add(name);
    }
  }
  return [...out];
}

function addTerm(terms: SearchTerm[], field: SearchTermField, raw: string, negate: boolean): void {
  const text = normalizeSearchText(raw);
  if (!text || (isAsciiTerm(text) && asciiTokens(text).length === 0)) return;
  if (!terms.some((t) => t.field === field && t.text === text && t.negate === negate)) {
    terms.push({ field, text, negate });
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** 필터를 해석한다. 조건이 하나도 없으면 null — 호출자는 기존 목록 쿼리를 쓴다 */
export function compileSearchFilter(
  filter: NaiImageSearchFilter | null | undefined,
): CompiledSearch | null {
  if (!filter || typeof filter !== "object" || Array.isArray(filter)) return null;
  const terms: SearchTerm[] = [];
  const models = new Set<string>();
  const excludedModels = new Set<string>();
  const kindGroups = new Set<NaiSearchKindGroup>();
  const excludedKindGroups = new Set<NaiSearchKindGroup>();
  let seed: number | null = null;
  let seedOrText: number | null = null;

  const query = typeof filter.query === "string" ? filter.query.trim() : "";
  // nais3는 5~10자리 숫자만 seedOrText로 보지만, Atelier 기존 검색은 짧은 숫자도
  // 시드 정확 일치로 찾았으므로 자리수 제한 없이 숫자 전체를 seedOrText로 본다.
  const wholeNumber = /^\d+$/.test(query) ? parseSeed(query) : null;
  if (wholeNumber !== null) {
    seedOrText = wholeNumber;
  } else {
    for (const token of tokenize(query)) {
      const colon = token.value.indexOf(":");
      const key = colon > 0 ? token.value.slice(0, colon).toLowerCase() : "";
      if (token.literal || !KEYS.has(key)) {
        addTerm(terms, "any", token.value, token.negate);
        continue;
      }
      const value = token.value.slice(colon + 1);
      if (key === "artist") addTerm(terms, "artist", value, token.negate);
      else if (key === "char" || key === "character") {
        addTerm(terms, "character", value, token.negate);
      } else if (key === "seed") {
        const parsed = parseSeed(value);
        if (parsed !== null && !token.negate) seed = parsed;
      } else if (key === "model") {
        const id = resolveSearchModel(value);
        if (id) (token.negate ? excludedModels : models).add(id);
      } else if (key === "kind") {
        const group = value.trim().toLowerCase();
        if (isSearchKindGroup(group)) (token.negate ? excludedKindGroups : kindGroups).add(group);
      }
    }
  }

  for (const artist of stringArray(filter.artists)) addTerm(terms, "artist", artist, false);
  for (const character of stringArray(filter.characters)) {
    addTerm(terms, "character", character, false);
  }
  for (const model of stringArray(filter.models)) if (model) models.add(model);
  for (const kind of stringArray(filter.kinds)) if (isSearchKindGroup(kind)) kindGroups.add(kind);
  if (typeof filter.seed === "number" && Number.isInteger(filter.seed)) seed = filter.seed;

  const compiled: CompiledSearch = {
    terms,
    models: [...models],
    excludedModels: [...excludedModels],
    kinds: [...kindGroups],
    excludedKinds: [...excludedKindGroups],
    seed,
    seedOrText,
    dateFromUtc: nonEmptyString(filter.dateFromUtc),
    dateToUtc: nonEmptyString(filter.dateToUtc),
  };
  const empty =
    compiled.terms.length === 0 &&
    compiled.models.length === 0 &&
    compiled.excludedModels.length === 0 &&
    compiled.kinds.length === 0 &&
    compiled.excludedKinds.length === 0 &&
    compiled.seed === null &&
    compiled.seedOrText === null &&
    !compiled.dateFromUtc &&
    !compiled.dateToUtc;
  return empty ? null : compiled;
}

export function hasActiveSearchFilter(filter: NaiImageSearchFilter | null | undefined): boolean {
  return compileSearchFilter(filter) !== null;
}

/** 팝오버에서 고른 값의 수 (검색어 제외) — 필터 버튼 배지용 */
export function countFilterSelections(filter: NaiImageSearchFilter): number {
  return (
    (filter.artists?.length ?? 0) +
    (filter.characters?.length ?? 0) +
    (filter.models?.length ?? 0) +
    (filter.kinds?.length ?? 0) +
    (typeof filter.seed === "number" ? 1 : 0) +
    (filter.dateFromUtc || filter.dateToUtc ? 1 : 0)
  );
}

/** 빈 배열·null 값은 지운다 — 필터가 비면 {}가 되어 평소 목록으로 돌아간다 */
export function cleanSearchFilter(filter: NaiImageSearchFilter): NaiImageSearchFilter {
  const out: NaiImageSearchFilter = {};
  if (filter.query?.trim()) out.query = filter.query;
  if (filter.artists?.length) out.artists = filter.artists;
  if (filter.characters?.length) out.characters = filter.characters;
  if (filter.models?.length) out.models = filter.models;
  if (filter.kinds?.length) out.kinds = filter.kinds;
  if (typeof filter.seed === "number") out.seed = filter.seed;
  if (filter.dateFromUtc) out.dateFromUtc = filter.dateFromUtc;
  if (filter.dateToUtc) out.dateToUtc = filter.dateToUtc;
  return out;
}

// ── ASCII 토큰 매칭 (FTS5 구문 일치와 같은 규칙) ──────────

/** ASCII만으로 된 검색어 — FTS5(unicode61) 토큰으로 찾는다. 나머지(한글 등)는 부분 문자열 */
export function isAsciiTerm(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7f]*$/.test(text);
}

/**
 * artist_text에서 찾을 문자열. 작가 이름은 공백을 _로 바꿔 저장하므로(`미카_피카조`) 부분 문자열로
 * 찾는 ASCII 밖 검색어도 같이 바꾼다. ASCII는 FTS5가 _를 구분자로 보니 그대로 둔다.
 */
export function artistNeedle(text: string): string {
  return text.replace(/ /g, "_");
}

/** unicode61이 ASCII 텍스트를 나누는 방식 — 영숫자 묶음 */
export function asciiTokens(text: string): string[] {
  return text.split(/[^a-z0-9]+/).filter(Boolean);
}

/** 메인의 FTS5 접두 구문 일치와 같은 규칙 — 연속 토큰이 같고 마지막만 접두 일치 */
function phraseMatches(fieldTokens: string[], termTokens: string[]): boolean {
  const n = termTokens.length;
  for (let i = 0; i + n <= fieldTokens.length; i++) {
    let ok = true;
    for (let j = 0; j < n; j++) {
      const token = fieldTokens[i + j];
      if (j === n - 1 ? !token.startsWith(termTokens[j]) : token !== termTokens[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/** 정규화된 필드들 중 하나가 검색어에 맞는지 — ASCII는 토큰 구문 접두 일치, 그 밖은 부분 문자열 */
export function textMatches(fields: string[], text: string): boolean {
  if (isAsciiTerm(text)) {
    const termTokens = asciiTokens(text);
    if (termTokens.length === 0) return true;
    return fields.some((field) => phraseMatches(asciiTokens(field), termTokens));
  }
  return fields.some((field) => field.includes(text));
}

// ── 날짜 ──────────────────────────────────────────────

/** Date → SQLite datetime('now')와 같은 UTC 'YYYY-MM-DD HH:MM:SS' */
export function toSqliteUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

/** ms epoch → UTC 'YYYY-MM-DD HH:MM:SS' (날짜 범위 비교용) */
export function msToSqliteUtc(ms: number): string {
  return toSqliteUtc(new Date(ms));
}

function parseLocalDate(value: string, end: boolean): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const date = end
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59)
    : new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 로컬 날짜 'YYYY-MM-DD' 범위 → 필터의 UTC 경계 (그날 0시 ~ 23:59:59 포함) */
export function localDateRangeToUtc(
  from: string | null | undefined,
  to: string | null | undefined,
): { dateFromUtc: string | null; dateToUtc: string | null } {
  const start = from ? parseLocalDate(from, false) : null;
  const end = to ? parseLocalDate(to, true) : null;
  return {
    dateFromUtc: start ? toSqliteUtc(start) : null,
    dateToUtc: end ? toSqliteUtc(end) : null,
  };
}

/** 필터의 UTC 경계 → 날짜 입력에 다시 보일 로컬 'YYYY-MM-DD' */
export function utcBoundToLocalDate(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(`${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 오늘을 끝으로 하는 최근 N일 (오늘 = 1일) 로컬 날짜 범위 */
export function recentLocalDays(days: number, now = new Date()): { from: string; to: string } {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const fmt = (d: Date): string =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  return { from: fmt(start), to: fmt(now) };
}

// ── 검색 문서 · 매처 ────────────────────────────────────

/** 히스토리·라이브러리 검색 문서. 텍스트 필드는 모두 normalizeSearchText를 거친 값이다. */
export interface NaiSearchDocument {
  kind: string | null;
  /** 정규화 모델 id (인페인트 접미사 제거, V5 Full과 V5 Full Medium은 구분). 모르면 null */
  modelId: string | null;
  seed: number | null;
  promptText: string;
  /** 작가 태그의 정규 이름(공백은 _)을 공백으로 이은 것 — 집계 때 공백으로 나눈다 */
  artistText: string;
  characterText: string;
  /** 라이브러리 파일 이름 (히스토리는 파일명) */
  nameText: string;
}

/** 메타데이터 모델 → 검색용 모델 id. V5 Full + Medium effort는 별도 모델로 구분한다. */
export function searchModelIdFor(metadata: NaiHistoryMetadata | null | undefined): string | null {
  if (!metadata?.model) return null;
  const base = generationModelFor(metadata.model);
  if (base === "nai-diffusion-5-full" && metadata.effort === "medium") {
    return NAI_V5_FULL_MEDIUM;
  }
  return base;
}

function buildDocument(input: {
  kind: string | null;
  modelId: string | null;
  seed: number | null;
  prompt: string;
  characterPrompts: string[];
  name: string;
}): NaiSearchDocument {
  return {
    kind: input.kind,
    modelId: input.modelId,
    seed: input.seed,
    promptText: normalizeSearchText(input.prompt),
    artistText: extractArtists([input.prompt, ...input.characterPrompts]).join(" "),
    characterText: normalizeSearchText(input.characterPrompts.join(", ")),
    nameText: normalizeSearchText(input.name),
  };
}

/** 기록 1건 → 검색 문서 */
export function searchDocumentFromHistory(record: NaiHistoryRecord): NaiSearchDocument {
  const m = record.metadata;
  return buildDocument({
    kind: record.kind,
    modelId: searchModelIdFor(m),
    seed: record.seed,
    prompt: m.prompt,
    characterPrompts: (m.characterPrompts ?? []).map((c) => c.prompt),
    name: record.filename,
  });
}

/** 라이브러리 1건 → 검색 문서 (메타데이터가 없어도 이름·시드·종류로는 찾는다) */
export function searchDocumentFromLibrary(
  item: NaiLibraryItem,
  folderName?: string | null,
): NaiSearchDocument {
  const m = item.metadata;
  const doc = buildDocument({
    kind: item.kind,
    modelId: searchModelIdFor(m),
    seed: item.seed,
    prompt: m?.prompt ?? "",
    characterPrompts: (m?.characterPrompts ?? []).map((c) => c.prompt),
    name: `${item.name} ${item.filename}`,
  });
  void folderName;
  return doc;
}

export interface SearchMatchContext {
  /** ms epoch */
  createdAt: number;
  /** 라이브러리 이미지의 폴더 이름 (검색어의 any 필드에 포함) */
  folderName?: string | null;
}

/** 검색어 하나가 문서에 맞는지 — artist_text만은 작가 이름 표기(_)로 찾는다 (메인 SQL과 같게) */
function termMatches(doc: NaiSearchDocument, term: SearchTerm, folderText: string): boolean {
  const artist = (): boolean =>
    isAsciiTerm(term.text)
      ? textMatches([doc.artistText], term.text)
      : doc.artistText.includes(artistNeedle(term.text));
  if (term.field === "artist") return artist();
  if (term.field === "character") return textMatches([doc.characterText], term.text);
  const others = [doc.promptText, doc.characterText, doc.nameText, folderText];
  return artist() || textMatches(others, term.text);
}

/** 문서 하나가 필터에 맞는지 — nais3 matchesSearchDocument와 같은 의미 */
export function matchesSearchDocument(
  doc: NaiSearchDocument,
  search: CompiledSearch,
  context: SearchMatchContext,
): boolean {
  if (search.models.length > 0 && !(doc.modelId && search.models.includes(doc.modelId))) {
    return false;
  }
  if (doc.modelId && search.excludedModels.includes(doc.modelId)) return false;
  if (search.kinds.length > 0 && !(doc.kind && search.kinds.includes(doc.kind))) return false;
  if (doc.kind && search.excludedKinds.includes(doc.kind)) return false;
  if (search.seed !== null && doc.seed !== search.seed) return false;
  const createdAt = msToSqliteUtc(context.createdAt);
  if ((search.dateFromUtc || search.dateToUtc) && !createdAt) return false;
  if (search.dateFromUtc && createdAt < search.dateFromUtc) return false;
  if (search.dateToUtc && createdAt > search.dateToUtc) return false;

  const folderText = normalizeSearchText(context.folderName ?? "");
  const anyFields = [doc.promptText, doc.artistText, doc.characterText, doc.nameText];
  if (search.seedOrText !== null) {
    const asText = String(search.seedOrText);
    if (doc.seed !== search.seedOrText && !textMatches([...anyFields, folderText], asText)) {
      return false;
    }
  }
  for (const term of search.terms) {
    if (termMatches(doc, term, folderText) === term.negate) return false;
  }
  return true;
}

/** 기록 1건이 필터에 맞는지 (필터가 비었으면 true) */
export function matchesHistoryFilter(
  record: NaiHistoryRecord,
  filter: NaiImageSearchFilter | null | undefined,
): boolean {
  const compiled = compileSearchFilter(filter);
  if (!compiled) return true;
  return matchesSearchDocument(searchDocumentFromHistory(record), compiled, {
    createdAt: record.createdAt,
  });
}

/** 라이브러리 1건이 필터에 맞는지 (필터가 비었으면 true) */
export function matchesLibraryFilter(
  item: NaiLibraryItem,
  filter: NaiImageSearchFilter | null | undefined,
  folderName?: string | null,
): boolean {
  const compiled = compileSearchFilter(filter);
  if (!compiled) return true;
  return matchesSearchDocument(searchDocumentFromLibrary(item, folderName), compiled, {
    createdAt: item.createdAt,
    folderName,
  });
}

// ── 패싯 (필터 팝오버에 보일 모델·종류·작가 집계) ───────

export interface NaiSearchFacets {
  models: { value: string; count: number }[];
  kinds: { value: string; count: number }[];
  topArtists: { value: string; count: number }[];
}

/** 문서 목록에서 패싯을 센다 — 모델·종류는 전부, 작가는 상위 8개 */
export function computeSearchFacets(docs: NaiSearchDocument[]): NaiSearchFacets {
  const modelCounts = new Map<string, number>();
  const kindCounts = new Map<string, number>();
  const artistCounts = new Map<string, number>();
  for (const doc of docs) {
    if (doc.modelId) modelCounts.set(doc.modelId, (modelCounts.get(doc.modelId) ?? 0) + 1);
    if (doc.kind) kindCounts.set(doc.kind, (kindCounts.get(doc.kind) ?? 0) + 1);
    for (const artist of doc.artistText.split(" ").filter(Boolean)) {
      artistCounts.set(artist, (artistCounts.get(artist) ?? 0) + 1);
    }
  }
  const sorted = (m: Map<string, number>): { value: string; count: number }[] =>
    [...m.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  return {
    models: sorted(modelCounts),
    kinds: sorted(kindCounts),
    topArtists: sorted(artistCounts).slice(0, 8),
  };
}
