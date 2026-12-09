// 생성 기록 — 브라우저 로컬 저장 (IndexedDB).
// nais3-personal의 기록 패널(history-panel.tsx)과 같은 역할이다.
// nais3는 SQLite DB + 이미지 파일을 쓰지만, 이 팝업은 서버·DB가 없어
// 브라우저 IndexedDB에 썸네일 + 메타데이터를 함께 저장한다 (지정 폴더 저장은 별도).
// 클릭하면 메타데이터를 불러와 생성 폼에 다시 넣는다 (8단계 라이브러리의 전 단계).
//
// 기록 1건 = 썸네일(작게 줄인 JPEG data URL) + 생성 메타데이터 전부.
// 원본 PNG는 지정 폴더에 저장하거나 다운로드로 받는다 (기록에는 두지 않는다).

import type { NaiCharacterPromptInput, NaiEffort, NaiModelId, UcPresetIndex } from "./nai";

/** 기록에 남길 생성 메타데이터 — 클릭하면 폼에 그대로 복원한다. */
export interface NaiHistoryMetadata {
  prompt: string;
  negativePrompt: string;
  model: NaiModelId;
  width: number;
  height: number;
  steps: number;
  scale: number;
  sampler: string;
  ucPreset: UcPresetIndex;
  qualityToggle: boolean;
  cfgRescale: number;
  noiseSchedule: string;
  variety: boolean;
  transparentBackground: boolean;
  effort: NaiEffort;
  characterPrompts: NaiCharacterPromptInput[];
  useCoords: boolean;
  /** i2i/인페인트 강도·노이즈 (t2i는 없음). */
  sourceStrength?: number;
  sourceNoise?: number;
}

export type NaiHistoryKind = "t2i" | "i2i" | "inpaint";

export interface NaiHistoryRecord {
  id: string;
  createdAt: number;
  kind: NaiHistoryKind;
  seed: number;
  filename: string;
  width: number;
  height: number;
  /** 작게 줄인 썸네일 (JPEG data URL, 긴 쪽 240px). */
  thumbnail: string;
  metadata: NaiHistoryMetadata;
}

/** nais3 기록 목록과 같은 상한 (images:list limit 60). */
export const NAI_HISTORY_LIMIT = 60;

const DB_NAME = "canvas-atelier-nai-history";
const STORE_NAME = "items";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("기록 DB를 열지 못했다."));
  });
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, mode);
        const request = run(transaction.objectStore(STORE_NAME));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("기록 DB 작업에 실패했다."));
        transaction.oncomplete = () => db.close();
        transaction.onerror = () => db.close();
      }),
  );
}

/** 썸네일을 만든다 — 긴 쪽 240px JPEG(품질 0.75) data URL. */
export function makeNaiThumbnail(dataUrl: string, maxSize = 240): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("썸네일을 만들지 못했다."));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.75));
    };
    img.onerror = () => reject(new Error("썸네일을 만들지 못했다."));
    img.src = dataUrl;
  });
}

/** 기록 1건을 추가한다. 상한(60장)을 넘으면 오래된 것부터 지운다. */
export async function addNaiHistoryItem(
  record: Omit<NaiHistoryRecord, "id" | "createdAt"> & { id?: string; createdAt?: number },
): Promise<NaiHistoryRecord> {
  const full: NaiHistoryRecord = {
    id: record.id ?? `h-${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
    createdAt: record.createdAt ?? Date.now(),
    ...record,
  };
  await tx("readwrite", (store) => store.put(full));
  // 상한 정리 — 오래된 것부터 삭제
  const all = await listNaiHistory(NAI_HISTORY_LIMIT + 20);
  if (all.length > NAI_HISTORY_LIMIT) {
    const extra = all.slice(NAI_HISTORY_LIMIT);
    await Promise.all(extra.map((r) => deleteNaiHistoryItem(r.id)));
  }
  return full;
}

/** 최신 순으로 기록을 읽는다. */
export async function listNaiHistory(limit = NAI_HISTORY_LIMIT): Promise<NaiHistoryRecord[]> {
  const all = await tx("readonly", (store) => store.getAll());
  const records = (all as NaiHistoryRecord[]).sort((a, b) => b.createdAt - a.createdAt);
  return records.slice(0, limit);
}

/** 기록 1건을 지운다 (파일은 지우지 않는다 — nais3의 기록 삭제와 동일). */
export async function deleteNaiHistoryItem(id: string): Promise<void> {
  await tx("readwrite", (store) => store.delete(id));
}

/** 기록을 전부 지운다 (파일은 그대로 둔다). */
export async function clearNaiHistory(): Promise<void> {
  await tx("readwrite", (store) => store.clear());
}
