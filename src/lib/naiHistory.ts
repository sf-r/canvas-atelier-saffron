// 생성 기록 — 브라우저 로컬 저장 (IndexedDB).
// nais3-personal의 기록 패널(history-panel.tsx)과 같은 역할이다.
// nais3는 SQLite DB + 이미지 파일을 쓰지만, 이 팝업은 서버·DB가 없어
// 브라우저 IndexedDB에 썸네일 + 메타데이터를 함께 저장한다 (지정 폴더 저장은 별도).
// 클릭하면 메타데이터를 불러와 생성 폼에 다시 넣는다 (8단계 라이브러리의 전 단계).
//
// 기록 1건 = 썸네일(작게 줄인 JPEG data URL) + 생성 메타데이터 전부.
// 원본 PNG는 지정 폴더에 저장하거나 다운로드로 받는다 (기록에는 두지 않는다).

import type { NaiCharacterPromptInput, NaiEffort, NaiModelId, UcPresetIndex } from "./nai";
import type { NaiCharRefType } from "./naiRefs";

/** 기록에 남길 바이브 하나 — 인코딩만으로 복원한다 (nais3 importMetadataVibes와 동일).
 * 원본 이미지는 저장하지 않는다. 인코딩은 모델별이라 model이 필수다. */
export interface NaiHistoryVibe {
  name: string;
  /** 생성 모델 기준 인코딩 base64. */
  encoded: string;
  strength: number;
  informationExtracted: number;
  /** 인코딩된 모델 id (기본 모델, -inpainting 접미사 없음). */
  model: string;
  /** 새 항목 표시용 썸네일 data URL (192×192). 없으면 "" — 복원 시 원본 이미지 썸네일을 쓴다. */
  thumbnail: string;
}

/** 기록에 남길 캐릭터 레퍼런스 하나 — 스냅샷 이미지로 복원한다.
 * 스냅샷은 전송 시 가공하는 최대 크기(1536×1024) 안에 맞춘 PNG라 화질 손실이 없다. */
export interface NaiHistoryCharRef {
  name: string;
  /** 1536×1024 안에 맞춘 스냅샷 PNG base64. */
  imageBase64: string;
  /** 스냅샷 바이트 SHA-256 hex — 기존 항목 재사용 매칭용. */
  imageSha256: string;
  refType: NaiCharRefType;
  strength: number;
  fidelity: number;
  v5Strength?: number;
  preferSameOutfit?: boolean;
}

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
  /** 생성에 쓴 바이브·레퍼런스 스냅샷.
   * undefined = 옛 기록 (모름 — 불러올 때 건드리지 않는다).
   * [] = 쓴 게 없음 (불러올 때 켜진 것을 전부 끈다 — nais3 메타 재현과 동일). */
  vibes?: NaiHistoryVibe[];
  charRefs?: NaiHistoryCharRef[];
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
