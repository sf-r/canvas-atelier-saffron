// 라이브러리 — 생성 이미지를 모아두는 로컬 갤러리 (nais3-personal library-mode와 같은 역할).
// nais3는 Electron main + SQLite DB + 이미지 파일을 쓰지만, 이 팝업은 서버·DB가 없어
// 브라우저 IndexedDB에 썸네일 + 원본 PNG(Blob) + 메타데이터를 함께 저장한다.
// 지정 폴더 저장은 별도 — 생성 이미지는 저장 버튼으로 폴더에 저장한다.
// 클릭하면 메타데이터를 불러와 생성 폼에 다시 넣는다 (기록 패널과 동일).
// 폴더 = nais3의 스택(stack). 폴더를 지워도 안의 이미지는 미분류로 남는다 (unstack과 동일).

import type { NaiGeneratedImage } from "./nai";
import {
  makeNaiThumbnail,
  type NaiHistoryKind,
  type NaiHistoryMetadata,
} from "./naiHistory";
import {
  modelFromMetadata,
  snap64,
  type NaiImageMetadata,
} from "./naiPngMetadata";

export interface NaiLibraryFolder {
  id: string;
  name: string;
  createdAt: number;
}

export interface NaiLibraryItem {
  id: string;
  /** null = 미분류(루트). */
  folderId: string | null;
  name: string;
  filename: string;
  createdAt: number;
  width: number;
  height: number;
  /** 직접 배치 순서 (폴더 안). */
  sortOrder: number;
  /** JPEG data URL, 긴 쪽 320px. */
  thumbnail: string;
  /** 원본 PNG — 내보내기·Director 열기용. */
  image: Blob;
  seed: number;
  kind: NaiHistoryKind;
  /** 없으면 클릭 불러오기가 안 된다 (메타데이터 없는 가져온 이미지). */
  metadata: NaiHistoryMetadata | null;
}

/** nais3 library-sort와 동일 (manual/newest/oldest/name/nameDesc). */
export type NaiLibrarySort = "manual" | "newest" | "oldest" | "name" | "nameDesc";

/** nais3 library-store PAGE와 동일. */
export const NAI_LIBRARY_PAGE = 80;
/** 상한 — 넘으면 추가를 거부한다 (자동 삭제 없음). */
export const NAI_LIBRARY_LIMIT = 300;

const DB_NAME = "canvas-atelier-nai-library";
const FOLDER_STORE = "folders";
const ITEM_STORE = "items";
const DB_VERSION = 1;

function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FOLDER_STORE)) {
        db.createObjectStore(FOLDER_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(ITEM_STORE)) {
        db.createObjectStore(ITEM_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("라이브러리 DB를 열지 못했다."));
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
        request.onerror = () =>
          reject(request.error ?? new Error("라이브러리 DB 작업에 실패했다."));
        transaction.oncomplete = () => db.close();
        transaction.onerror = () => db.close();
      }),
  );
}

async function getAllFolders(): Promise<NaiLibraryFolder[]> {
  const all = (await tx(FOLDER_STORE, "readonly", (store) =>
    store.getAll(),
  )) as NaiLibraryFolder[];
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

async function getAllItems(): Promise<NaiLibraryItem[]> {
  return (await tx(ITEM_STORE, "readonly", (store) => store.getAll())) as NaiLibraryItem[];
}

async function putItem(item: NaiLibraryItem): Promise<void> {
  await tx(ITEM_STORE, "readwrite", (store) => store.put(item));
}

/** 파일명에서 표시 이름 — 확장자를 뺀다. */
export function defaultLibraryItemName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  return base.replace(/\.[^.]+$/, "") || base;
}

/** 순수 정렬 — nais3 library-sort와 같은 순서. */
export function sortLibraryItems(
  items: NaiLibraryItem[],
  sort: NaiLibrarySort,
): NaiLibraryItem[] {
  const arr = [...items];
  switch (sort) {
    case "newest":
      return arr.sort((a, b) => b.createdAt - a.createdAt || b.sortOrder - a.sortOrder);
    case "oldest":
      return arr.sort((a, b) => a.createdAt - b.createdAt || a.sortOrder - b.sortOrder);
    case "name":
      return arr.sort((a, b) => a.name.localeCompare(b.name, "ko"));
    case "nameDesc":
      return arr.sort((a, b) => b.name.localeCompare(a.name, "ko"));
    case "manual":
    default:
      return arr.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  }
}

import {
  computeSearchFacets,
  matchesLibraryFilter,
  searchDocumentFromLibrary,
  type NaiImageSearchFilter,
  type NaiSearchFacets,
} from "./naiSearch";

/** 검색어 — 이름·파일명·프롬프트·작가·캐릭터·모델·종류·시드 (nais3 검색 문법).
 * 문자열 검색어만 받는 옛 호출용 래퍼 — matchesLibraryFilter와 같은 규칙에,
 * 숫자만 입력하면 시드 정확 일치도 본다 (기존 동작 유지). */
export function matchesLibraryQuery(item: NaiLibraryItem, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  if (matchesLibraryFilter(item, { query: q })) return true;
  const asNum = Number(q);
  if (Number.isInteger(asNum) && item.seed === asNum) return true;
  return false;
}

/** 라이브러리 전체의 검색 패싯 (모델·종류·상위 작가) — 필터 팝오버용. */
export async function listLibraryFacets(): Promise<NaiSearchFacets> {
  const all = await getAllItems();
  return computeSearchFacets(all.map((item) => searchDocumentFromLibrary(item)));
}

/** 폴더 목록 (만든 순서). */
export async function listLibraryFolders(): Promise<NaiLibraryFolder[]> {
  return getAllFolders();
}

export async function createLibraryFolder(name: string): Promise<NaiLibraryFolder> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("폴더 이름을 입력해 주세요.");
  const folder: NaiLibraryFolder = { id: newId("folder"), name: trimmed, createdAt: Date.now() };
  await tx(FOLDER_STORE, "readwrite", (store) => store.put(folder));
  return folder;
}

export async function renameLibraryFolder(id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return;
  const folder = (await tx(FOLDER_STORE, "readonly", (store) =>
    store.get(id),
  )) as NaiLibraryFolder | undefined;
  if (!folder) return;
  await tx(FOLDER_STORE, "readwrite", (store) => store.put({ ...folder, name: trimmed }));
}

/** 폴더 삭제 — 안의 이미지는 미분류로 남는다 (nais3 unstack과 동일, 이미지는 안 지운다). */
export async function deleteLibraryFolder(id: string): Promise<void> {
  const items = await getAllItems();
  for (const item of items) {
    if (item.folderId === id) await putItem({ ...item, folderId: null });
  }
  await tx(FOLDER_STORE, "readwrite", (store) => store.delete(id));
}

/** 폴더별 장수 + 표지(최신 이미지 썸네일). */
export async function folderStats(): Promise<
  Map<string, { count: number; cover: string | null }>
> {
  const items = await getAllItems();
  const stats = new Map<string, { count: number; cover: string | null; newest: number }>();
  for (const item of items) {
    if (!item.folderId) continue;
    const cur = stats.get(item.folderId) ?? { count: 0, cover: null, newest: 0 };
    cur.count += 1;
    if (item.createdAt >= cur.newest) {
      cur.newest = item.createdAt;
      cur.cover = item.thumbnail;
    }
    stats.set(item.folderId, cur);
  }
  const out = new Map<string, { count: number; cover: string | null }>();
  for (const [id, s] of stats) out.set(id, { count: s.count, cover: s.cover });
  return out;
}

/**
 * 이미지 목록 — 검색 중이면 전 폴더에서 찾는다 (nais3 searchAllStacks와 동일).
 * 검색 중이 아니면 해당 폴더(미분류는 null)만 본다.
 * filter가 있으면 필터 조건으로 찾고, 없으면 query(옛 문자열 검색)를 쓴다.
 */
export async function listLibraryItems(
  folderId: string | null,
  opts: {
    sort: NaiLibrarySort;
    offset?: number;
    limit?: number;
    query?: string;
    filter?: NaiImageSearchFilter;
  },
): Promise<{ items: NaiLibraryItem[]; total: number }> {
  const all = await getAllItems();
  const folders = await getAllFolders();
  const folderNameOf = (id: string | null): string | null =>
    folders.find((f) => f.id === id)?.name ?? null;
  const filter = opts.filter;
  const hasFilter = !!filter && Object.keys(filter).length > 0;
  const query = opts.query?.trim() ?? "";
  const filtered = all.filter((item) => {
    if (hasFilter) return matchesLibraryFilter(item, filter, folderNameOf(item.folderId));
    if (query) return matchesLibraryQuery(item, query);
    return item.folderId === folderId;
  });
  const sorted = sortLibraryItems(filtered, opts.sort);
  const offset = opts.offset ?? 0;
  const limit = opts.limit ?? NAI_LIBRARY_PAGE;
  return { items: sorted.slice(offset, offset + limit), total: sorted.length };
}

/** 폴더 안 장수 (미분류는 null). */
export async function countLibraryItems(folderId: string | null): Promise<number> {
  const all = await getAllItems();
  return all.filter((item) => item.folderId === folderId).length;
}

/** 라이브러리 용량 — 원본 + 썸네일 합계. */
export async function libraryUsage(): Promise<{ count: number; bytes: number }> {
  const all = await getAllItems();
  let bytes = 0;
  for (const item of all) bytes += item.image.size + item.thumbnail.length;
  return { count: all.length, bytes };
}

export async function addLibraryItem(input: {
  filename: string;
  kind: NaiHistoryKind;
  seed: number;
  width: number;
  height: number;
  image: Blob;
  thumbnail?: string;
  metadata: NaiHistoryMetadata | null;
  folderId?: string | null;
  name?: string;
}): Promise<NaiLibraryItem> {
  const all = await getAllItems();
  if (all.length >= NAI_LIBRARY_LIMIT) {
    throw new Error(
      `라이브러리가 가득 찼다 (${NAI_LIBRARY_LIMIT}장). 오래된 항목을 지우고 다시 시도해 주세요.`,
    );
  }
  const folderId = input.folderId ?? null;
  const siblings = all.filter((item) => item.folderId === folderId);
  const sortOrder = siblings.reduce((max, item) => Math.max(max, item.sortOrder), 0) + 1;
  let thumbnail = input.thumbnail;
  if (!thumbnail) {
    const objectUrl = URL.createObjectURL(input.image);
    try {
      thumbnail = await makeNaiThumbnail(objectUrl, 320);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }
  const item: NaiLibraryItem = {
    id: newId("lib"),
    folderId,
    name: input.name?.trim() || defaultLibraryItemName(input.filename),
    filename: input.filename,
    createdAt: Date.now(),
    width: input.width,
    height: input.height,
    sortOrder,
    thumbnail,
    image: input.image,
    seed: input.seed,
    kind: input.kind,
    metadata: input.metadata,
  };
  await tx(ITEM_STORE, "readwrite", (store) => store.put(item));
  return item;
}

/** 생성 완료 시 라이브러리에 자동 추가 (nais3의 슬롯 생성 이미지 자동 입고와 동일). */
export async function addGeneratedToLibrary(
  image: NaiGeneratedImage,
  kind: NaiHistoryKind,
  metadata: NaiHistoryMetadata,
  thumbnail?: string,
): Promise<NaiLibraryItem> {
  return addLibraryItem({
    filename: image.filename,
    kind,
    seed: image.seed,
    width: metadata.width,
    height: metadata.height,
    image: image.blob,
    thumbnail,
    metadata,
  });
}

export async function deleteLibraryItems(ids: string[]): Promise<void> {
  for (const id of ids) {
    await tx(ITEM_STORE, "readwrite", (store) => store.delete(id));
  }
}

export async function renameLibraryItem(id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return;
  const item = (await tx(ITEM_STORE, "readonly", (store) =>
    store.get(id),
  )) as NaiLibraryItem | undefined;
  if (!item) return;
  await putItem({ ...item, name: trimmed });
}

/** 선택 이미지를 폴더로 이동 (null = 미분류로 빼기). 이동한 이미지는 그 폴더 맨 뒤에 둔다. */
export async function moveLibraryItems(
  ids: string[],
  folderId: string | null,
): Promise<void> {
  const all = await getAllItems();
  const target = all.filter((item) => item.folderId === folderId);
  let order = target.reduce((max, item) => Math.max(max, item.sortOrder), 0);
  const wanted = new Set(ids);
  for (const item of all) {
    if (!wanted.has(item.id)) continue;
    order += 1;
    await putItem({ ...item, folderId, sortOrder: order });
  }
}

/** 직접 배치 순서에서 한 칸 위/아래로 (드래그 재정렬 대신 — dnd-kit 미도입). */
export async function moveLibraryItem(id: string, direction: -1 | 1): Promise<void> {
  const all = await getAllItems();
  const item = all.find((i) => i.id === id);
  if (!item) return;
  const siblings = sortLibraryItems(
    all.filter((i) => i.folderId === item.folderId),
    "manual",
  );
  const idx = siblings.findIndex((i) => i.id === id);
  const other = siblings[idx + direction];
  if (!other) return;
  await putItem({ ...item, sortOrder: other.sortOrder });
  await putItem({ ...other, sortOrder: item.sortOrder });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("이미지를 읽지 못했다."));
    reader.readAsDataURL(blob);
  });
}

/**
 * 가져온 이미지의 PNG 메타데이터 → 생성 폼 복원용 메타데이터.
 * requestFromMetadata(그림체 복구)와 같은 규칙: 최종 병합본이라 qualityToggle=false·
 * ucPreset=None(4)으로 이중 병합을 막고, 없는 값은 생성 기본값(28스텝·CFG 5 등)을 쓴다.
 */
export function historyMetadataFromImageMetadata(
  meta: NaiImageMetadata,
  dims: { width: number; height: number },
  /** 가져온 이미지 썸네일 — 새로 만드는 바이브 항목 표시용 (nais3가 원본 이미지 썸네일을 쓰는 것과 동일). */
  thumbnail = "",
): NaiHistoryMetadata {
  const { model, effort } = modelFromMetadata(meta.modelId ?? meta.model);
  const uc = meta.ucPreset;
  // PNG 메타데이터의 바이브도 함께 남긴다 (인코딩 + 모델을 아는 것만 — 모델을 모르면
  // 복원할 때 다른 모델 인코딩으로 잘못 쓸 수 있어 뺀다).
  const vibes =
    meta.vibeModel && meta.vibes
      ? meta.vibes
          .filter((v) => v.encoded)
          .map((v, i) => ({
            name: `메타데이터 바이브 ${i + 1}`,
            encoded: v.encoded as string,
            strength: typeof v.strength === "number" ? v.strength : 0.6,
            informationExtracted:
              typeof v.informationExtracted === "number" ? v.informationExtracted : 0.7,
            model: meta.vibeModel as string,
            thumbnail,
          }))
      : undefined;
  return {
    prompt: meta.prompt,
    negativePrompt: meta.negativePrompt,
    model,
    width: snap64(meta.width || dims.width || 832),
    height: snap64(meta.height || dims.height || 1216),
    steps: meta.steps ?? 28,
    scale: meta.cfgScale ?? 5,
    sampler: meta.sampler ?? "k_euler",
    ucPreset: uc === 0 || uc === 1 || uc === 2 || uc === 3 || uc === 4 ? uc : 4,
    qualityToggle: meta.qualityToggle ?? false,
    cfgRescale: meta.cfgRescale ?? 0,
    noiseSchedule: meta.noiseSchedule ?? "native",
    variety: meta.variety ?? false,
    transparentBackground: meta.transparentBackground ?? false,
    effort,
    characterPrompts: (meta.characterPrompts ?? []).map((c) => ({
      prompt: c.prompt,
      negativePrompt: c.negativePrompt,
      enabled: true,
      center: c.center ?? { x: 0.5, y: 0.5 },
    })),
    useCoords: meta.useCoords ?? (meta.characterPrompts?.length ?? 0) > 0,
    // 복원 가능한 바이브가 하나도 없으면 undefined로 둔다 (모름 — 불러올 때 건드리지 않는다.
    // nais3도 인코딩 없는 바이브만 있을 때는 켜진 바이브를 끄지 않는다).
    ...(vibes && vibes.length > 0 ? { vibes } : {}),
  };
}

/** nais3 generationAction → 기록 종류. */
export function libraryKindFromAction(
  action: NaiImageMetadata["generationAction"],
): NaiHistoryKind {
  return action === "img2img" ? "i2i" : action === "infill" ? "inpaint" : "t2i";
}
