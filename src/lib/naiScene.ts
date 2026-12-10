// 씬 — 장면별 프롬프트·해상도·예약(큐)을 모아 일괄 생성하는 모드 (nais3-personal scene-mode와 같은 역할).
// nais3는 Electron main + SQLite DB + 이미지 파일을 쓰지만, 이 팝업은 서버·DB가 없어
// 브라우저 IndexedDB에 프리셋·씬·생성 이미지를, localStorage에 출연(캐스트) 목록을 저장한다.
// 생성 이미지는 지정 폴더 저장과 별개로 씬 안에 썸네일 + 원본 PNG(Blob)로 남는다.
// 예약 취소 시 예약은 씬으로 되돌아간다 (nais3 restoreReservations와 동일).
// 출연(캐스트) = 예약에 붙는 캐릭터/레퍼런스 구성. '' = 사이드바(지금 생성 폼) 설정.

import { isTauri } from "./naiSave";
import { streamZipBlobs, type ZipBlobSource, type ZipChunkSink } from "./zipStream";
import type {
  NaiCharRefInput,
  NaiCharacterPromptInput,
  NaiGeneratedImage,
  NaiSourceInput,
  NaiVibeInput,
} from "./nai";
import { makeNaiThumbnail, type NaiHistoryKind, type NaiHistoryMetadata } from "./naiHistory";
import type { PromptParts } from "./naiPrompt";

/** 씬 프리셋 (씬들의 그룹) — nais3 ScenePreset와 동일. id는 문자열로 적응. */
export interface NaiScenePreset {
  id: string;
  name: string;
  /** 새 씬 기본 해상도 (null = 832×1216). */
  defaultWidth: number | null;
  defaultHeight: number | null;
  /** 바인드된 캐릭터 프롬프트 id들 — 이 프리셋 생성 시 사이드바 대신 이 캐릭터들로 교체 (null = 바인드 없음). */
  characterIds: string[] | null;
  sortOrder: number;
}

/** 출연(캐스트) — 예약에 붙는 캐릭터/레퍼런스 구성. nais3 SceneCast와 동일. */
export interface NaiSceneCast {
  id: string;
  name: string;
  /** 예약 배지 색 (hex) — 사이드바 예약(빨강)과 구분되는 출연 고유색. */
  color: string;
  /** 캐릭터 프롬프트 id들 (여러 명 = 한 장에 함께). */
  characterIds: string[];
  charRefIds: string[];
  vibeIds: string[];
}

/** 씬 1개 — nais3 Scene과 동일. */
export interface NaiScene {
  id: string;
  presetId: string;
  name: string;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  /** 총 예약 수 (출연별 합계 — 카드 배지 표시용). */
  reserveCount: number;
  /** 출연별 예약 내역 — 키는 출연 id ('' = 사이드바 설정). */
  reserves: Record<string, number>;
  /** 카드 썸네일 (JPEG data URL, 긴 쪽 320px). 없으면 ''. */
  thumbnail: string;
  /** 이 씬으로 생성된 이미지 수. */
  imageCount: number;
  /** 즐겨찾기 보유 여부 — 즐겨찾기가 썸네일 고정이라 새 이미지가 와도 썸네일을 안 바꾼다. */
  hasFavorite: boolean;
  sortOrder: number;
}

/** 씬 상세의 생성 이미지 1장 — nais3 SceneImage + 원본/메타데이터 (로컬 저장용). */
export interface NaiSceneImage {
  id: string;
  sceneId: string;
  filename: string;
  createdAt: number;
  width: number;
  height: number;
  /** JPEG data URL, 긴 쪽 320px. */
  thumbnail: string;
  /** 원본 PNG — 내보내기·Director 열기용. */
  image: Blob;
  seed: number;
  favorite: boolean;
  kind: NaiHistoryKind;
  metadata: NaiHistoryMetadata | null;
}

/** 예약 1장 — 큐 항목과 씬을 잇는다. nais3 SceneReservation과 동일. */
export interface NaiSceneReservation {
  sceneId: string;
  /** Empty string means the sidebar cast. */
  castId: string;
}

/** 씬 생성의 기준 요청 — 지금 생성 폼의 설정 + 출연 구성 (nais3 GenerationRequest의 씬용 부분집합). */
export interface NaiSceneBaseRequest {
  prompt: string;
  negativePrompt: string;
  promptParts?: PromptParts | null;
  width: number;
  height: number;
  /** img2img/인페인트 원본이 있으면 해상도는 원본을 따른다 (nais3와 동일). */
  source?: { width: number; height: number } | null;
  characterPrompts: NaiCharacterPromptInput[];
  seed: number;
}

/** 예약에서 펼쳐진 1장 분량의 요청 — 씬이 적용된 최종 프롬프트·해상도. */
export interface NaiScenePlannedRequest extends NaiSceneBaseRequest {
  sceneId: string;
  castId: string;
}

/** 큐 작업에 붙는 씬 정보 — 장마다 다른 모델·파라미터·원본·레퍼런스 (그림체 복구의 restore와 같은 역할). */
export interface NaiSceneQueueRequest {
  sceneId: string;
  castId: string;
  width: number;
  height: number;
  vibes: NaiVibeInput[];
  characterReferences: NaiCharRefInput[];
  source: NaiSourceInput | null;
}

/** nais3 scenes-store PAGE와 동일. */
export const NAI_SCENE_PAGE = 80;
/** 카드 비율은 해상도와 무관하게 고정 (혼합 해상도에서도 레이아웃 균일) — nais3 CARD_ASPECT와 동일. */
export const NAI_SCENE_CARD_ASPECT = {
  portrait: "832 / 1216",
  landscape: "1216 / 832",
  square: "1 / 1",
} as const;
export type NaiSceneCardOrientation = keyof typeof NAI_SCENE_CARD_ASPECT;

/**
 * 출연 배지 색 팔레트 — 사이드바 예약 배지(danger 빨강)와 겹치지 않는 색만.
 * 흰 글자 대비가 나오는 500~600 톤. nais3 CAST_COLORS와 동일.
 */
export const NAI_SCENE_CAST_COLORS = [
  "#0ea5e9", // sky
  "#10b981", // emerald
  "#8b5cf6", // violet
  "#d97706", // amber
  "#d946ef", // fuchsia
  "#6366f1", // indigo
  "#0d9488", // teal
  "#65a30d", // lime
] as const;

/** 다음 출연 색 — 아직 안 쓴 색 우선, 다 쓰면 순환. nais3 nextCastColor와 동일. */
export function nextCastColor(casts: NaiSceneCast[]): string {
  const used = new Set(casts.map((c) => c.color));
  return (
    NAI_SCENE_CAST_COLORS.find((c) => !used.has(c)) ??
    NAI_SCENE_CAST_COLORS[casts.length % NAI_SCENE_CAST_COLORS.length]
  );
}

/** 비어 있는 칸(undefined 등)은 빈 문자열로 본다 — nais3 scene-request.ts와 동일. */
export function appendNaiPrompt(base: string | undefined, add: string | undefined): string {
  const b = (base ?? "").trim().replace(/,\s*$/, "");
  const a = (add ?? "").trim().replace(/^,\s*/, "");
  if (!b) return a;
  if (!a) return b;
  return `${b}, ${a}`;
}

/**
 * 씬을 기준 요청에 적용한다 — 기준 프롬프트 뒤에 씬 프롬프트를 붙이고, 해상도는
 * 씬 것으로 바꾼다 (원본이 있으면 원본 해상도 유지). nais3 applySceneRequest와 동일.
 */
export function applySceneRequest(
  base: NaiSceneBaseRequest,
  scene: Pick<NaiScene, "id" | "prompt" | "negativePrompt" | "width" | "height">,
): NaiScenePlannedRequest {
  return {
    ...base,
    prompt: appendNaiPrompt(base.prompt, scene.prompt),
    negativePrompt: appendNaiPrompt(base.negativePrompt, scene.negativePrompt),
    promptParts: base.promptParts
      ? { ...base.promptParts, detail: appendNaiPrompt(base.promptParts.detail, scene.prompt) }
      : undefined,
    width: base.source ? base.width : scene.width,
    height: base.source ? base.height : scene.height,
    sceneId: scene.id,
    castId: "",
  };
}

/**
 * 모든 프리셋의 예약을 출연-major 순서로 펼친다 — 출연마다 씬 순서대로, 씬마다
 * 시드 오프셋을 리셋한다 (잠금 시 seed+i, 아니면 랜덤). nais3 planSceneReservations와 동일.
 */
export function planSceneReservations(
  scenes: NaiScene[],
  casts: { castId: string; request: NaiSceneBaseRequest }[],
  seedLocked: boolean,
  randomSeed: () => number,
): {
  requests: NaiScenePlannedRequest[];
  reservations: NaiSceneReservation[];
  remaining: Map<string, Record<string, number>>;
} {
  const requests: NaiScenePlannedRequest[] = [];
  const reservations: NaiSceneReservation[] = [];
  const remaining = new Map(scenes.map((scene) => [scene.id, { ...scene.reserves }]));
  const seen = new Set<string>();
  for (const { castId, request } of casts) {
    if (seen.has(castId)) throw new Error("예약 출연이 중복됐다.");
    seen.add(castId);
    for (const scene of scenes) {
      const count = scene.reserves[castId] ?? 0;
      if (!Number.isSafeInteger(count) || count < 0)
        throw new Error("예약 수가 올바르지 않다.");
      const base = applySceneRequest(request, scene);
      for (let i = 0; i < count; i++) {
        requests.push({
          ...base,
          seed:
            seedLocked && request.seed >= 0
              ? (request.seed + i) % 4294967296
              : randomSeed(),
          castId,
        });
        reservations.push({ sceneId: scene.id, castId });
      }
      delete remaining.get(scene.id)![castId];
    }
  }
  return { requests, reservations, remaining };
}

/** 씬 생성 시드 — 잠금이 풀려 있으면 랜덤, 잠겼으면 base+offset. nais3 sceneSeed와 동일. */
export function sceneSeedFor(offset: number, seedLocked: boolean, baseSeed: number): number {
  return seedLocked && baseSeed >= 0
    ? (baseSeed + offset) % 4294967296
    : Math.floor(Math.random() * 4294967295);
}

/**
 * 예약 배지 목록 — 사이드바('') 예약은 빨강(color: null), 출연 예약은 출연 고유색,
 * 삭제된 출연의 잔여 예약은 회색으로 표시해 정리할 수 있게 한다. nais3 reserveBadges와 동일.
 */
export function reserveBadges(
  scene: NaiScene,
  casts: NaiSceneCast[],
): { key: string; name: string; count: number; color: string | null; deleted?: boolean }[] {
  const out: {
    key: string;
    name: string;
    count: number;
    color: string | null;
    deleted?: boolean;
  }[] = [];
  const sidebar = scene.reserves[""] ?? 0;
  if (sidebar > 0) out.push({ key: "", name: "", count: sidebar, color: null });
  for (const c of casts) {
    const n = scene.reserves[c.id] ?? 0;
    if (n > 0) out.push({ key: c.id, name: c.name, count: n, color: c.color });
  }
  for (const [id, n] of Object.entries(scene.reserves)) {
    if (id !== "" && n > 0 && !casts.some((c) => c.id === id))
      out.push({ key: id, name: "", count: n, color: null, deleted: true });
  }
  return out;
}

/** 모든 씬의 예약 총합 — "씬 생성 N장" 버튼 표시용. nais3 reservedTotal과 동일. */
export function reservedTotal(scenes: NaiScene[]): number {
  return scenes.reduce((sum, s) => sum + s.reserveCount, 0);
}

// ── 씬 JSON 가져오기 ──────────────────────────────────────────────
// nais3 shared/scene-import.ts를 그대로 이식했다 (NAIS2 importPreset이 받던 형식을 모두 받는다).

/** 씬 JSON 가져오기로 들어오는 씬 1개 (없는 필드는 저장할 때 기본값). */
export interface NaiImportedScene {
  name?: string;
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
}

type ImportObj = Record<string, unknown>;

const isImportObj = (v: unknown): v is ImportObj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const importStr = (v: unknown): string | undefined =>
  typeof v === "string" ? v : undefined;
const importNum = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/**
 * 씬 JSON을 해석한다.
 * - NAIS3/NAIS2 내보내기: `{ scenes: [{ name, prompt | scenePrompt, ... }] }`
 * - 구형 scene_preset_export.json: `[{ scene_name, scene_prompt }]`
 * - 상호작용 공유(NAI 에셋봇): `{ scenes: { key: { name, slots: [[{ prompt, enabled }]] } } }`
 *   — 슬롯마다 켜진 항목 하나씩 고른 조합이 각각 씬이 된다
 * - SDImageGenEasy: `{ presets: { SDImageGenEasy: [{ name, frontPrompt, backPrompt }] } }`
 * 형식을 알 수 없으면 null.
 */
export function parseSceneImport(raw: string): NaiImportedScene[] | null {
  let data: unknown;
  try {
    // 메모장 등으로 저장하면 BOM이 붙는다.
    data = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }

  if (Array.isArray(data)) {
    return data.filter(isImportObj).map((item) => ({
      name: importStr(item.scene_name),
      prompt: importStr(item.scene_prompt) ?? "",
    }));
  }
  if (!isImportObj(data)) return null;

  if (Array.isArray(data.scenes)) {
    return data.scenes.filter(isImportObj).map((s) => ({
      name: importStr(s.name),
      prompt: importStr(s.prompt) ?? importStr(s.scenePrompt) ?? "", // NAIS2 파일은 scenePrompt
      negativePrompt: importStr(s.negativePrompt),
      width: importNum(s.width),
      height: importNum(s.height),
    }));
  }

  if (isImportObj(data.scenes)) {
    const scenes: NaiImportedScene[] = [];
    for (const scene of Object.values(data.scenes)) {
      if (!isImportObj(scene) || !Array.isArray(scene.slots)) continue;
      const prompts = importSlotCombinations(scene.slots);
      const name = importStr(scene.name) ?? "Untitled";
      prompts.forEach((prompt, i) => {
        scenes.push({ name: prompts.length > 1 ? `${name}_${i + 1}` : name, prompt });
      });
    }
    return scenes;
  }

  const easy = isImportObj(data.presets) ? data.presets.SDImageGenEasy : undefined;
  if (Array.isArray(easy)) {
    return easy.filter(isImportObj).map((item) => ({
      name: importStr(item.name),
      prompt: [importStr(item.frontPrompt), importStr(item.backPrompt)]
        .filter(Boolean)
        .join(", "),
    }));
  }

  return null;
}

/** 슬롯마다 켜진 항목 하나씩 골라 앞 슬롯부터 이어 붙인 모든 조합 (켜진 항목이 없는 슬롯은 건너뜀). */
function importSlotCombinations(slots: unknown[]): string[] {
  let results = [""];
  for (const slot of slots) {
    const items = Array.isArray(slot)
      ? slot.filter((item): item is ImportObj => isImportObj(item) && item.enabled !== false)
      : [];
    if (items.length === 0) continue;
    results = results.flatMap((prev) =>
      items.map((item) => {
        const prompt = importStr(item.prompt) ?? "";
        return prev ? `${prev}, ${prompt}` : prompt;
      }),
    );
  }
  return results;
}

// ── 저장소 (IndexedDB + localStorage) ─────────────────────────────

const DB_NAME = "canvas-atelier-nai-scene";
const PRESET_STORE = "presets";
const SCENE_STORE = "scenes";
const IMAGE_STORE = "images";
const DB_VERSION = 1;

const CASTS_KEY = "canvas-atelier-nai-scene-casts";
const ACTIVE_CAST_KEY = "canvas-atelier-nai-scene-active-cast";
const COLUMNS_KEY = "canvas-atelier-nai-scene-columns";
const ORIENTATION_KEY = "canvas-atelier-nai-scene-orientation";

function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PRESET_STORE)) {
        db.createObjectStore(PRESET_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(SCENE_STORE)) {
        db.createObjectStore(SCENE_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(IMAGE_STORE)) {
        const store = db.createObjectStore(IMAGE_STORE, { keyPath: "id" });
        store.createIndex("sceneId", "sceneId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("씬 DB를 열지 못했다."));
  });
}

function tx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const request = run(transaction.objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("씬 DB 작업에 실패했다."));
        transaction.oncomplete = () => db.close();
        transaction.onerror = () => db.close();
      }),
  );
}

async function getAllPresets(): Promise<NaiScenePreset[]> {
  const all = (await tx(PRESET_STORE, "readonly", (store) =>
    store.getAll(),
  )) as NaiScenePreset[];
  return all.sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

async function getAllScenes(): Promise<NaiScene[]> {
  return (await tx(SCENE_STORE, "readonly", (store) =>
    store.getAll(),
  )) as NaiScene[];
}

async function getScene(id: string): Promise<NaiScene | undefined> {
  return (await tx(SCENE_STORE, "readonly", (store) =>
    store.get(id),
  )) as NaiScene | undefined;
}

async function putScene(scene: NaiScene): Promise<void> {
  await tx(SCENE_STORE, "readwrite", (store) => store.put(scene));
}

/** 예약 내역 정리 — 0 이하·숫자 아닌 값은 버리고 합계를 다시 계산한다. */
function cleanReserves(reserves: Record<string, number>): {
  reserves: Record<string, number>;
  total: number;
} {
  const clean: Record<string, number> = {};
  let total = 0;
  for (const [k, v] of Object.entries(reserves)) {
    if (typeof v === "number" && v > 0) {
      clean[k] = v;
      total += v;
    }
  }
  return { reserves: clean, total };
}

/** 프리셋 목록 (만든 순서). 없으면 "기본 프리셋"을 만들어 둔다. */
export async function listScenePresets(): Promise<NaiScenePreset[]> {
  const presets = await getAllPresets();
  if (presets.length > 0) return presets;
  const preset: NaiScenePreset = {
    id: newId("preset"),
    name: "기본 프리셋",
    defaultWidth: null,
    defaultHeight: null,
    characterIds: null,
    sortOrder: 0,
  };
  await tx(PRESET_STORE, "readwrite", (store) => store.put(preset));
  return [preset];
}

export async function createScenePreset(name: string): Promise<NaiScenePreset> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("프리셋 이름을 입력해 주세요.");
  const presets = await getAllPresets();
  const preset: NaiScenePreset = {
    id: newId("preset"),
    name: trimmed,
    defaultWidth: null,
    defaultHeight: null,
    characterIds: null,
    sortOrder: presets.reduce((max, p) => Math.max(max, p.sortOrder), -1) + 1,
  };
  await tx(PRESET_STORE, "readwrite", (store) => store.put(preset));
  return preset;
}

export async function renameScenePreset(id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return;
  const preset = (await tx(PRESET_STORE, "readonly", (store) =>
    store.get(id),
  )) as NaiScenePreset | undefined;
  if (!preset) return;
  await tx(PRESET_STORE, "readwrite", (store) => store.put({ ...preset, name: trimmed }));
}

export async function deleteScenePreset(id: string): Promise<void> {
  const presets = await getAllPresets();
  if (presets.length <= 1) throw new Error("프리셋은 최소 1개가 필요하다.");
  const scenes = await getAllScenes();
  for (const scene of scenes) {
    if (scene.presetId === id) await tx(SCENE_STORE, "readwrite", (s) => s.delete(scene.id));
  }
  const images = await getAllSceneImages();
  for (const image of images) {
    if (scenes.some((s) => s.id === image.sceneId && s.presetId === id))
      await tx(IMAGE_STORE, "readwrite", (s) => s.delete(image.id));
  }
  await tx(PRESET_STORE, "readwrite", (store) => store.delete(id));
}

/** 프리셋 순서 변경 — id 목록 순서대로 sortOrder를 다시 매긴다 (드래그 대신). */
export async function reorderScenePresets(ids: string[]): Promise<void> {
  const presets = await getAllPresets();
  for (let i = 0; i < ids.length; i++) {
    const preset = presets.find((p) => p.id === ids[i]);
    if (preset) await tx(PRESET_STORE, "readwrite", (s) => s.put({ ...preset, sortOrder: i }));
  }
}

/** 프리셋의 새 씬 기본 해상도 설정. */
export async function setPresetDefaultResolution(
  id: string,
  width: number,
  height: number,
): Promise<void> {
  const preset = (await tx(PRESET_STORE, "readonly", (store) =>
    store.get(id),
  )) as NaiScenePreset | undefined;
  if (!preset) return;
  await tx(PRESET_STORE, "readwrite", (store) =>
    store.put({ ...preset, defaultWidth: width, defaultHeight: height }),
  );
}

/** 프리셋 캐릭터 바인드 설정 (null = 해제). */
export async function setPresetCharacters(
  id: string,
  characterIds: string[] | null,
): Promise<void> {
  const preset = (await tx(PRESET_STORE, "readonly", (store) =>
    store.get(id),
  )) as NaiScenePreset | undefined;
  if (!preset) return;
  await tx(PRESET_STORE, "readwrite", (store) => store.put({ ...preset, characterIds }));
}

/** 프리셋 안의 씬 목록 (순서대로). */
export async function listScenes(presetId: string): Promise<NaiScene[]> {
  const all = await getAllScenes();
  return all
    .filter((s) => s.presetId === presetId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

/** 모든 프리셋의 씬 (예약 총합·예약 생성용 — 프리셋 순서대로). */
export async function listAllScenes(): Promise<NaiScene[]> {
  const presets = await getAllPresets();
  const order = new Map(presets.map((p, i) => [p.id, i]));
  const all = await getAllScenes();
  return all.sort(
    (a, b) =>
      (order.get(a.presetId) ?? 0) - (order.get(b.presetId) ?? 0) ||
      a.sortOrder - b.sortOrder ||
      a.id.localeCompare(b.id),
  );
}

export async function createScene(
  presetId: string,
  name: string,
  defaults?: { width?: number; height?: number },
): Promise<NaiScene> {
  const siblings = await listScenes(presetId);
  const scene: NaiScene = {
    id: newId("scene"),
    presetId,
    name: name.trim() || "새 씬",
    prompt: "",
    negativePrompt: "",
    width: defaults?.width ?? 832,
    height: defaults?.height ?? 1216,
    reserveCount: 0,
    reserves: {},
    thumbnail: "",
    imageCount: 0,
    hasFavorite: false,
    sortOrder: siblings.reduce((max, s) => Math.max(max, s.sortOrder), -1) + 1,
  };
  await tx(SCENE_STORE, "readwrite", (store) => store.put(scene));
  return scene;
}

/** 씬 내용 수정 — 이름·프롬프트·네거티브·해상도만 받는다 (nais3 update 필드와 동일). */
export async function updateScene(
  id: string,
  patch: Partial<Pick<NaiScene, "name" | "prompt" | "negativePrompt" | "width" | "height">>,
): Promise<void> {
  const scene = await getScene(id);
  if (!scene) return;
  const next = { ...scene };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.prompt !== undefined) next.prompt = patch.prompt;
  if (patch.negativePrompt !== undefined) next.negativePrompt = patch.negativePrompt;
  if (patch.width !== undefined) next.width = patch.width;
  if (patch.height !== undefined) next.height = patch.height;
  await putScene(next);
}

export async function duplicateScene(id: string): Promise<NaiScene> {
  const scene = await getScene(id);
  if (!scene) throw new Error("씬을 찾을 수 없다.");
  const siblings = await listScenes(scene.presetId);
  const copy: NaiScene = {
    ...scene,
    id: newId("scene"),
    name: `${scene.name} 복사본`,
    reserveCount: 0,
    reserves: {},
    thumbnail: "",
    imageCount: 0,
    hasFavorite: false,
    sortOrder: siblings.reduce((max, s) => Math.max(max, s.sortOrder), -1) + 1,
  };
  await tx(SCENE_STORE, "readwrite", (store) => store.put(copy));
  return copy;
}

export async function deleteScene(id: string): Promise<void> {
  await tx(SCENE_STORE, "readwrite", (store) => store.delete(id));
  const images = await getAllSceneImages();
  for (const image of images) {
    if (image.sceneId === id) await tx(IMAGE_STORE, "readwrite", (s) => s.delete(image.id));
  }
}

/** 씬 순서 변경 — id 목록 순서대로 sortOrder를 다시 매긴다 (드래그 대신 ↑↓ 버튼). */
export async function reorderScenes(ids: string[]): Promise<void> {
  const scenes = await getAllScenes();
  for (let i = 0; i < ids.length; i++) {
    const scene = scenes.find((s) => s.id === ids[i]);
    if (scene) await putScene({ ...scene, sortOrder: i });
  }
}

/** 씬의 출연별 예약 내역 설정 — 합계도 함께 갱신한다. nais3 setSceneReserves와 동일. */
export async function setSceneReserves(
  id: string,
  reserves: Record<string, number>,
): Promise<void> {
  const scene = await getScene(id);
  if (!scene) return;
  const cleaned = cleanReserves(reserves);
  await putScene({ ...scene, reserves: cleaned.reserves, reserveCount: cleaned.total });
}

/**
 * 예약 증감 — 배치 장수 단위로 (배치 3장이면 +3/-3, nais3 adjustReserve와 동일).
 * 현재 출연(castId)의 예약만 건드린다.
 */
export async function adjustSceneReserve(
  id: string,
  castId: string,
  delta: number,
  batchCount: number,
): Promise<NaiScene | undefined> {
  const scene = await getScene(id);
  if (!scene) return undefined;
  const step = delta * Math.max(1, batchCount || 1);
  const reserves = { ...scene.reserves };
  const next = Math.max(0, (reserves[castId] ?? 0) + step);
  if (next > 0) reserves[castId] = next;
  else delete reserves[castId];
  const cleaned = cleanReserves(reserves);
  const updated = { ...scene, reserves: cleaned.reserves, reserveCount: cleaned.total };
  await putScene(updated);
  return updated;
}

/** 예약 수 직접 지정 — 배치 단위 증감이 아니라 입력값 그대로 (0이면 예약 해제). */
export async function setSceneReserve(
  id: string,
  castId: string,
  count: number,
): Promise<NaiScene | undefined> {
  const scene = await getScene(id);
  if (!scene) return undefined;
  const reserves = { ...scene.reserves };
  const next = Math.max(0, Math.min(9999, Math.floor(count)));
  if (next > 0) reserves[castId] = next;
  else delete reserves[castId];
  const cleaned = cleanReserves(reserves);
  const updated = { ...scene, reserves: cleaned.reserves, reserveCount: cleaned.total };
  await putScene(updated);
  return updated;
}

/** 프리셋 안 모든 씬의 예약을 한 번에 증감 (현재 출연 기준). */
export async function adjustSceneReserveAll(
  presetId: string,
  castId: string,
  delta: number,
  batchCount: number,
): Promise<void> {
  const scenes = await listScenes(presetId);
  for (const scene of scenes) {
    await adjustSceneReserve(scene.id, castId, delta, batchCount);
  }
}

/** 프리셋 안 모든 씬의 예약을 전부 취소한다 (출연 내역도 함께 초기화). */
export async function clearSceneReserveAll(presetId: string): Promise<void> {
  const scenes = await listScenes(presetId);
  for (const scene of scenes) {
    await putScene({ ...scene, reserves: {}, reserveCount: 0 });
  }
}

/**
 * 취소된 예약을 씬으로 되돌린다 — 그 사이 씬이 지워졌으면 건너뛴다.
 * nais3 restoreReservations와 동일 (큐 취소 시 예약이 사라지지 않는다).
 */
export async function restoreSceneReservations(
  reservations: NaiSceneReservation[],
): Promise<boolean> {
  const byScene = new Map<string, Record<string, number>>();
  for (const { sceneId, castId } of reservations) {
    let reserves = byScene.get(sceneId);
    if (!reserves) {
      const scene = await getScene(sceneId);
      if (!scene) continue; // 생성 중 씬을 지우면 되살리지 않는다.
      reserves = { ...scene.reserves };
      byScene.set(sceneId, reserves);
    }
    reserves[castId] = (reserves[castId] ?? 0) + 1;
  }
  for (const [id, reserves] of byScene) {
    await setSceneReserves(id, reserves);
  }
  return byScene.size > 0;
}

/** 선택한 씬들만 예약 증감 (편집 모드 일괄 작업). */
export async function bulkAdjustSceneReserve(
  ids: string[],
  castId: string,
  delta: number,
  batchCount: number,
): Promise<void> {
  for (const id of ids) await adjustSceneReserve(id, castId, delta, batchCount);
}

/** 선택한 씬들을 다른 프리셋으로 이동. */
export async function bulkMoveScenes(ids: string[], presetId: string): Promise<void> {
  const target = await listScenes(presetId);
  let order = target.reduce((max, s) => Math.max(max, s.sortOrder), -1);
  for (const id of ids) {
    const scene = await getScene(id);
    if (!scene) continue;
    order += 1;
    await putScene({ ...scene, presetId, sortOrder: order });
  }
}

export async function bulkDeleteScenes(ids: string[]): Promise<void> {
  for (const id of ids) await deleteScene(id);
}

/** 선택한 씬들의 해상도를 한 번에 바꾼다. */
export async function bulkSetSceneResolution(
  ids: string[],
  width: number,
  height: number,
): Promise<void> {
  for (const id of ids) await updateScene(id, { width, height });
}

/** 선택한 씬들의 즐겨찾기를 전부 해제한다. */
export async function bulkClearSceneFavorites(ids: string[]): Promise<void> {
  for (const id of ids) {
    const images = await getAllSceneImages();
    for (const image of images) {
      if (image.sceneId === id && image.favorite) {
        await tx(IMAGE_STORE, "readwrite", (s) => s.put({ ...image, favorite: false }));
      }
    }
    await refreshSceneStats(id);
  }
}

/** 선택한 씬들의 생성 이미지를 전부 지운다 (파일은 지정 폴더에 그대로 남는다). */
export async function bulkClearSceneImages(ids: string[]): Promise<void> {
  for (const id of ids) {
    const images = await getAllSceneImages();
    for (const image of images) {
      if (image.sceneId === id) await tx(IMAGE_STORE, "readwrite", (s) => s.delete(image.id));
    }
    await refreshSceneStats(id);
  }
}

// ── 씬 이미지 ───────────────────────────────────────────────────

async function getAllSceneImages(): Promise<NaiSceneImage[]> {
  return (await tx(IMAGE_STORE, "readonly", (store) =>
    store.getAll(),
  )) as NaiSceneImage[];
}

/** 씬 이미지 목록 — 최신순, 80장씩. 즐겨찾기만 보기 필터. */
export async function listSceneImages(
  sceneId: string,
  opts: { offset?: number; limit?: number; favoritesOnly?: boolean },
): Promise<{ items: NaiSceneImage[]; total: number }> {
  const all = await getAllSceneImages();
  const filtered = all
    .filter((item) => item.sceneId === sceneId)
    .filter((item) => (opts.favoritesOnly ? item.favorite : true))
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  const offset = opts.offset ?? 0;
  const limit = opts.limit ?? NAI_SCENE_PAGE;
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}

/**
 * 생성 완료 시 씬에 이미지 추가 — 썸네일을 만들고 카드 썸네일·장수를 갱신한다.
 * 즐겨찾기가 있으면 썸네일은 고정이라 바꾸지 않는다 (nais3 setSceneThumb과 동일).
 */
export async function addSceneImage(input: {
  sceneId: string;
  image: NaiGeneratedImage;
  kind: NaiHistoryKind;
  metadata: NaiHistoryMetadata;
}): Promise<NaiSceneImage> {
  const thumbnail = await makeNaiThumbnail(input.image.dataUrl, 320);
  const item: NaiSceneImage = {
    id: newId("sceneimg"),
    sceneId: input.sceneId,
    filename: input.image.filename,
    createdAt: Date.now(),
    width: input.metadata.width,
    height: input.metadata.height,
    thumbnail,
    image: input.image.blob,
    seed: input.image.seed,
    favorite: false,
    kind: input.kind,
    metadata: input.metadata,
  };
  await tx(IMAGE_STORE, "readwrite", (store) => store.put(item));
  const scene = await getScene(input.sceneId);
  if (scene) {
    await putScene({
      ...scene,
      thumbnail: scene.hasFavorite ? scene.thumbnail : thumbnail,
      imageCount: scene.imageCount + 1,
    });
  }
  return item;
}

export async function toggleSceneImageFavorite(id: string): Promise<void> {
  const item = (await tx(IMAGE_STORE, "readonly", (store) =>
    store.get(id),
  )) as NaiSceneImage | undefined;
  if (!item) return;
  await tx(IMAGE_STORE, "readwrite", (store) =>
    store.put({ ...item, favorite: !item.favorite }),
  );
  await refreshSceneStats(item.sceneId);
}

export async function deleteSceneImage(id: string): Promise<void> {
  const item = (await tx(IMAGE_STORE, "readonly", (store) =>
    store.get(id),
  )) as NaiSceneImage | undefined;
  if (!item) return;
  await tx(IMAGE_STORE, "readwrite", (store) => store.delete(id));
  await refreshSceneStats(item.sceneId);
}

/** 즐겨찾기 제외 전부 삭제 — 지운 장수를 돌려준다. nais3 deleteNonFavorites와 동일. */
export async function deleteNonFavoriteSceneImages(sceneId: string): Promise<number> {
  const images = await getAllSceneImages();
  let deleted = 0;
  for (const image of images) {
    if (image.sceneId === sceneId && !image.favorite) {
      await tx(IMAGE_STORE, "readwrite", (s) => s.delete(image.id));
      deleted += 1;
    }
  }
  if (deleted > 0) await refreshSceneStats(sceneId);
  return deleted;
}

/** 씬의 장수·즐겨찾기 여부·썸네일을 이미지 목록에서 다시 계산한다. */
export async function refreshSceneStats(sceneId: string): Promise<void> {
  const scene = await getScene(sceneId);
  if (!scene) return;
  const images = (await getAllSceneImages())
    .filter((item) => item.sceneId === sceneId)
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  const favorite = images.find((item) => item.favorite);
  const newest = images[0];
  await putScene({
    ...scene,
    imageCount: images.length,
    hasFavorite: Boolean(favorite),
    thumbnail: favorite ? favorite.thumbnail : (newest?.thumbnail ?? ""),
  });
}

// ── JSON / ZIP 내보내기·가져오기 ────────────────────────────────

/** 프리셋의 씬들을 JSON으로 — nais3 exportScenesJson과 같은 형식. */
export function scenesJsonForPreset(scenes: NaiScene[]): string {
  const data = scenes.map((s) => ({
    name: s.name,
    prompt: s.prompt,
    negativePrompt: s.negativePrompt,
    width: s.width,
    height: s.height,
  }));
  return JSON.stringify({ version: 1, scenes: data }, null, 2);
}

/** 가져온 씬들을 프리셋 맨 뒤에 추가한다. nais3 importScenesJson과 동일 (기본값 이름 "씬", 832×1216). */
export async function importScenesToPreset(
  presetId: string,
  imported: NaiImportedScene[],
): Promise<number> {
  const siblings = await listScenes(presetId);
  let order = siblings.reduce((max, s) => Math.max(max, s.sortOrder), -1);
  for (const s of imported) {
    order += 1;
    const scene: NaiScene = {
      id: newId("scene"),
      presetId,
      name: s.name?.trim() || "씬",
      prompt: s.prompt,
      negativePrompt: s.negativePrompt ?? "",
      width: s.width ?? 832,
      height: s.height ?? 1216,
      reserveCount: 0,
      reserves: {},
      thumbnail: "",
      imageCount: 0,
      hasFavorite: false,
      sortOrder: order,
    };
    await tx(SCENE_STORE, "readwrite", (store) => store.put(scene));
  }
  return imported.length;
}

/**
 * 씬별 내보낼 이미지 선정 + 이름 (NAIS2 ExportDialog와 동일):
 * 즐겨찾기가 있으면 즐겨찾기 전부, 없으면 최상단(썸네일=최신) 1장.
 * 이름은 씬 이름 그대로 — 한 씬에서 여러 장(즐겨찾기 다수)일 때만 _1, _2 접미사.
 */
/**
 * 씬별 내보낼 이미지 선정 + 이름 (NAIS2 ExportDialog와 동일):
 * 즐겨찾기가 있으면 즐겨찾기 전부, 없으면 최상단(썸네일=최신) 1장.
 * 이름은 씬 이름 그대로 — 한 씬에서 여러 장(즐겨찾기 다수)일 때만 _1, _2 접미사.
 * 바이트는 여기서 읽지 않는다 — exportScenesZip이 한 장씩 스트리밍으로 읽는다.
 */
export function pickSceneZipSources(
  scenes: NaiScene[],
  images: NaiSceneImage[],
  sceneIds: string[],
): ZipBlobSource[] {
  const sources: ZipBlobSource[] = [];
  const used = new Set<string>();
  for (const sceneId of sceneIds) {
    const scene = scenes.find((s) => s.id === sceneId);
    if (!scene) continue;
    const mine = images
      .filter((item) => item.sceneId === sceneId)
      .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
    const favorites = mine.filter((item) => item.favorite);
    const picks = favorites.length > 0 ? favorites : mine.slice(0, 1);
    const safe = scene.name.replace(/[/\\:*?"<>|]/g, "_").trim() || `씬-${sceneId}`;
    for (let i = 0; i < picks.length; i++) {
      const suffix = picks.length > 1 ? `_${i + 1}` : "";
      let name = `${safe}${suffix}.png`;
      while (used.has(name)) name = `_${name}`; // 동명 씬 충돌 폴백
      used.add(name);
      sources.push({ name, blob: picks[i].image });
    }
  }
  return sources;
}

/** IndexedDB에서 씬·이미지를 읽어 내보낼 원본 목록을 만든다. */
export async function sceneZipSources(sceneIds: string[]): Promise<ZipBlobSource[]> {
  const [scenes, images] = await Promise.all([getAllScenes(), getAllSceneImages()]);
  return pickSceneZipSources(scenes, images, sceneIds);
}

export type SceneZipMethod = "tauri" | "web-stream" | "download";

export interface SceneZipExportResult {
  count: number;
  filename: string;
  method: SceneZipMethod;
  /** Tauri로 저장했을 때의 전체 경로. 다운로드면 비움. */
  path?: string;
}

/**
 * 씬 ZIP 내보내기 — 스트리밍으로 한 장씩 파일에 쓴다 (nais3 zipFiles + writeZipFile과 같은 역할).
 * nais3는 Electron main에서 파일 1개씩 디스크에서 읽어 임시 파일에 쓰고 끝난 뒤 rename한다
 * (src/main/scenes/repo.ts zipFiles, src/main/zip-writer.ts writeZipFile).
 * 여기는 Blob을 1MB씩 잘라 무압축(ZIP store — PNG는 이미 압축돼 있어 nais3 compress:false와 동일)으로
 * 흘려보낸다. 내보내기 규칙(즐겨찾기 우선·없으면 최신 1장, _1·_2 이름)은 그대로다.
 * - Tauri: 저장 다이얼로그로 고른 경로에 조각씩 append한다. 실패하면 부분 파일은 지운다.
 *   nais3와 달리 임시 파일 + rename을 쓰지 않는다 — Tauri fs 스코프는 다이얼로그로 고른
 *   경로만 허용돼 같은 폴더의 임시 파일은 쓸 수 없기 때문이다.
 * - 웹(File System Access API 있음): 저장 다이얼로그 → WritableStream에 조각씩 쓴다.
 * - 그 외 브라우저: 청크를 모아 Blob으로 다운로드한다 (예전 동작과 동일).
 * "cancelled" = 저장 다이얼로그에서 취소, null = 내보낼 이미지가 없음.
 */
export async function exportScenesZip(
  sceneIds: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<SceneZipExportResult | "cancelled" | null> {
  const sources = await sceneZipSources(sceneIds);
  if (sources.length === 0) return null;
  const filename = `scenes_${Date.now()}.zip`;

  if (isTauri()) {
    const [{ save }, { writeFile, remove }, { basename }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
      import("@tauri-apps/api/path"),
    ]);
    const picked = await save({
      defaultPath: filename,
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    });
    if (!picked || Array.isArray(picked)) return "cancelled";
    let first = true;
    let wrote = false;
    const sink: ZipChunkSink = {
      async write(chunk) {
        if (first) {
          await writeFile(picked, chunk);
          first = false;
        } else {
          await writeFile(picked, chunk, { append: true });
        }
        wrote = true;
      },
      async close() {},
    };
    try {
      const count = await streamZipBlobs(sources, sink, onProgress);
      const name = await basename(picked);
      return { count, filename: name, method: "tauri", path: picked };
    } catch (e) {
      if (wrote) await remove(picked).catch(() => {});
      throw e;
    }
  }

  // File System Access API — 이 TS 버전의 lib.dom에는 showSaveFilePicker가 unknown으로 잡혀
  // 최소 모양만 직접 선언한다.
  interface FilePickerWindow {
    showSaveFilePicker(options?: {
      suggestedName?: string;
      types?: { description: string; accept: Record<string, string[]> }[];
    }): Promise<FileSystemFileHandle>;
  }
  const pickerWindow = window as unknown as Partial<FilePickerWindow>;
  if (typeof window !== "undefined" && typeof pickerWindow.showSaveFilePicker === "function") {
    let handle: FileSystemFileHandle;
    try {
      handle = await pickerWindow.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: "ZIP archive", accept: { "application/zip": [".zip"] } }],
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      throw e;
    }
    const writable = await handle.createWritable();
    const sink: ZipChunkSink = {
      write: (chunk) => writable.write(chunk),
      close: () => writable.close(),
    };
    try {
      const count = await streamZipBlobs(sources, sink, onProgress);
      return { count, filename, method: "web-stream" };
    } catch (e) {
      await writable.abort().catch(() => {});
      throw e;
    }
  }

  const chunks: Uint8Array[] = [];
  const sink: ZipChunkSink = {
    async write(chunk) {
      chunks.push(chunk);
    },
    async close() {},
  };
  const count = await streamZipBlobs(sources, sink, onProgress);
  downloadBlob(new Blob(chunks as BlobPart[], { type: "application/zip" }), filename);
  return { count, filename, method: "download" };
}

/** Blob 다운로드 (앵커 클릭 — 웹·Tauri 공통). */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── 출연(캐스트) — localStorage (nais3 settings 'scene_casts'와 같은 역할) ──

export function loadSceneCasts(): NaiSceneCast[] {
  try {
    const raw = localStorage.getItem(CASTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as NaiSceneCast[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c) =>
        c && typeof c.id === "string" && Array.isArray(c.characterIds) &&
        Array.isArray(c.charRefIds) && Array.isArray(c.vibeIds),
    );
  } catch {
    return [];
  }
}

export function saveSceneCasts(casts: NaiSceneCast[]): void {
  try {
    localStorage.setItem(CASTS_KEY, JSON.stringify(casts));
  } catch {
    // 저장 실패는 무시한다.
  }
}

export function loadActiveSceneCastId(): string {
  try {
    return localStorage.getItem(ACTIVE_CAST_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveActiveSceneCastId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_CAST_KEY, id);
  } catch {
    // 무시한다.
  }
}

export function loadSceneColumns(): number {
  try {
    const v = Number(localStorage.getItem(COLUMNS_KEY));
    return v >= 2 && v <= 5 ? v : 3;
  } catch {
    return 3;
  }
}

export function saveSceneColumns(n: number): void {
  try {
    localStorage.setItem(COLUMNS_KEY, String(n));
  } catch {
    // 무시한다.
  }
}

export function loadSceneCardOrientation(): NaiSceneCardOrientation {
  try {
    const v = localStorage.getItem(ORIENTATION_KEY);
    if (v === "portrait" || v === "landscape" || v === "square") return v;
    return "portrait";
  } catch {
    return "portrait";
  }
}

export function saveSceneCardOrientation(o: NaiSceneCardOrientation): void {
  try {
    localStorage.setItem(ORIENTATION_KEY, o);
  } catch {
    // 무시한다.
  }
}
