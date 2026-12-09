// 자동 검열 (애니메이션 그림) — 브라우저에서 onnxruntime-web으로 검출하고 모자이크한다.
// nais3-personal의 src/renderer/src/lib/auto-censor.ts와 동일.
// - 기본: dghs-imgutils의 detect_censors 모델(censor_detect_v1.0_s) — 여성 성기·남성 성기·유두
// - 보완: ntd11_anime_nsfw_segm_v5 (YOLO11) — 항문·고환. 모델 파일은 직접 올려야 한다(라이선스).
//
// nais3-personal은 모델을 Worker의 /__nais/model/에서 받지만, 이 앱은 백엔드가 없으므로
// 모델 제공 방식을 다음과 같이 바꾼다 (모델 파일 자체는 저장소에 넣지 않는다):
// - 기본 모델: Hugging Face에서 URL로 받아 IndexedDB에 저장한다
//   (기본 URL: deepghs/anime_censor_detection, censor_detect_v1.0_s/model.onnx, MIT).
//   URL을 직접 입력해 다른 곳에서 받는 것도 된다.
// - ntd11 모델: .onnx 파일을 직접 올린다. .pt는 이 앱에 변환기가 없어 받지 않는다.
// 받은 모델은 이 브라우저의 IndexedDB에 두고 다시 받지 않는다.

import { composeCensor } from "./censorReview";
import type * as Ort from "onnxruntime-web/wasm";

// 실행 파일(wasm)은 Vite가 assets/에 함께 내보낸다 (번들 안의 new URL(…, import.meta.url))
// onnxruntime은 자동 검열을 처음 돌릴 때 받는다 (앱 시작을 무겁게 하지 않게)
let ortModule: Promise<typeof Ort> | null = null;
function loadOrt(): Promise<typeof Ort> {
  ortModule ??= import("onnxruntime-web/wasm").then((ort) => {
    // 여러 스레드는 cross-origin isolation이 있어야 해서 한 스레드로 돌린다
    ort.env.wasm.numThreads = 1;
    return ort;
  });
  ortModule.catch(() => (ortModule = null));
  return ortModule;
}

export type CensorLabel = "pussy" | "penis" | "nipple_f" | "anus" | "testicles";
type ModelId = "base" | "ntd11";

export const CENSOR_LABELS: {
  id: CensorLabel;
  label: string;
  model: ModelId;
  initial: boolean;
}[] = [
  { id: "pussy", label: "여성 성기", model: "base", initial: true },
  { id: "penis", label: "남성 성기", model: "base", initial: true },
  { id: "nipple_f", label: "유두", model: "base", initial: false },
  { id: "anus", label: "항문", model: "ntd11", initial: false },
  { id: "testicles", label: "고환", model: "ntd11", initial: false },
];

export const DEFAULT_CENSOR_LABELS: CensorLabel[] = CENSOR_LABELS.filter(
  (item) => item.initial,
).map((item) => item.id);

const MODELS: Record<ModelId, { file: string; resize: "stretch" | "letterbox" }> = {
  // imgutils는 비율을 무시하고 모델 크기로 늘려 넣는다 (generic/yolo.py _image_preprocess)
  base: { file: "censor_detect_v1.0_s.onnx", resize: "stretch" },
  // ultralytics 기본 추론은 비율을 지키고 회색(114)으로 채운다
  ntd11: { file: "ntd11_anime_nsfw_segm_v5.onnx", resize: "letterbox" },
};
export const NTD11_MODEL_FILE = MODELS.ntd11.file;
export const BASE_MODEL_FILE = MODELS.base.file;

/** 기본 모델을 받는 기본 URL (deepghs/anime_censor_detection, MIT). */
export const BASE_MODEL_DEFAULT_URL =
  "https://huggingface.co/deepghs/anime_censor_detection/resolve/main/censor_detect_v1.0_s/model.onnx";

export interface Detection {
  box: [number, number, number, number];
  label: string;
  score: number;
}

export function autoCensorAvailable(): boolean {
  return typeof window !== "undefined";
}

// ── 모델 저장소 (IndexedDB) ────────────────────────────────────────────────

const MODEL_DB = "canvas-atelier-models";
const MODEL_STORE = "models";

interface StoredModel {
  file: string;
  bytes: Uint8Array;
  savedAt: number;
}

function openModelDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(MODEL_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(MODEL_STORE))
        req.result.createObjectStore(MODEL_STORE, { keyPath: "file" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("모델 저장소를 열지 못했다."));
  });
}

async function idbGet(file: string): Promise<StoredModel | null> {
  const db = await openModelDb();
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction(MODEL_STORE, "readonly").objectStore(MODEL_STORE).get(file);
      req.onsuccess = () => resolve((req.result as StoredModel | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("모델을 읽지 못했다."));
    });
  } finally {
    db.close();
  }
}

async function idbPut(model: StoredModel): Promise<void> {
  const db = await openModelDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const req = db.transaction(MODEL_STORE, "readwrite").objectStore(MODEL_STORE).put(model);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error("모델을 저장하지 못했다."));
    });
  } finally {
    db.close();
  }
}

async function idbDelete(file: string): Promise<void> {
  const db = await openModelDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const req = db.transaction(MODEL_STORE, "readwrite").objectStore(MODEL_STORE).delete(file);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error("모델을 지우지 못했다."));
    });
  } finally {
    db.close();
  }
}

export type ModelStatus = "ready" | "missing";

/** 이 브라우저에 모델이 저장돼 있는지 (base / ntd11). */
export async function modelStatus(id: ModelId): Promise<ModelStatus> {
  try {
    return (await idbGet(MODELS[id].file)) ? "ready" : "missing";
  } catch {
    return "missing";
  }
}

/** 파일을 직접 올려 모델을 저장한다 (.onnx만 — .pt는 이 앱에 변환기가 없어 받지 않는다). */
export async function uploadModelFile(id: ModelId, file: File): Promise<ModelStatus> {
  if (!/\.onnx$/i.test(file.name))
    throw new Error(".onnx 파일을 골라 주세요 (.pt는 이 앱에서 ONNX로 바꿀 수 없습니다)");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 1024) throw new Error("모델 파일이 너무 작다 — 올바른 .onnx 파일인지 확인해 주세요");
  await idbPut({ file: MODELS[id].file, bytes, savedAt: Date.now() });
  sessions.delete(id);
  return "ready";
}

/** URL에서 모델을 받아 저장한다 (기본 모델은 Hugging Face 기본 URL을 쓴다). */
export async function fetchModelFromUrl(id: ModelId, url: string): Promise<ModelStatus> {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) throw new Error("http(s):// 로 시작하는 URL을 입력해 주세요");
  let response: Response;
  try {
    response = await fetch(trimmed);
  } catch {
    throw new Error("URL에서 모델을 받지 못했다 — 인터넷 연결과 URL을 확인해 주세요");
  }
  if (!response.ok) throw new Error(`모델을 받지 못했다 (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 1024) throw new Error("받은 파일이 너무 작다 — 올바른 모델 URL인지 확인해 주세요");
  await idbPut({ file: MODELS[id].file, bytes, savedAt: Date.now() });
  sessions.delete(id);
  return "ready";
}

/** 저장된 모델을 지운다. */
export async function deleteModel(id: ModelId): Promise<void> {
  await idbDelete(MODELS[id].file);
  sessions.delete(id);
}

export class MissingModelError extends Error {
  constructor(readonly file: string) {
    super(`모델 파일이 없습니다: ${file}`);
  }
}

async function modelBytes(
  id: ModelId,
  onStatus?: (stage: "model" | "detect") => void,
): Promise<Uint8Array> {
  const stored = await idbGet(MODELS[id].file);
  if (stored) return stored.bytes;
  onStatus?.("model");
  throw new MissingModelError(MODELS[id].file);
}

/** ONNX 파일 안의 metadata_props (ultralytics가 names·imgsz를 적어 둔다) */
export function onnxMetadata(bytes: Uint8Array): Record<string, string> {
  let pos = 0;
  const varint = (): number => {
    let result = 0;
    let scale = 1;
    for (;;) {
      const byte = bytes[pos++];
      result += (byte & 0x7f) * scale;
      if (byte < 0x80) return result;
      scale *= 128;
    }
  };
  const text = (start: number, end: number): string =>
    new TextDecoder().decode(bytes.subarray(start, end));
  const meta: Record<string, string> = {};
  while (pos < bytes.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) varint();
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else if (wire === 2) {
      const length = varint();
      const end = pos + length;
      if (field === 14) {
        // StringStringEntryProto { key = 1; value = 2 }
        let key = "";
        let value = "";
        while (pos < end) {
          const inner = varint();
          const size = varint();
          if (inner >> 3 === 1) key = text(pos, pos + size);
          else if (inner >> 3 === 2) value = text(pos, pos + size);
          pos += size;
        }
        if (key) meta[key] = value;
      }
      pos = end;
    } else break;
  }
  return meta;
}

/** "{0: 'nipple_f', 1: 'penis'}" → ['nipple_f', 'penis'] */
export function parseNames(raw: string | undefined): string[] {
  const names: string[] = [];
  for (const match of (raw ?? "").matchAll(/(\d+)\s*:\s*['"]([^'"]*)['"]/g))
    names[Number(match[1])] = match[2];
  return names;
}

interface LoadedModel {
  ort: typeof Ort;
  session: Ort.InferenceSession;
  labels: string[];
  width: number;
  height: number;
  resize: "stretch" | "letterbox";
}

const sessions = new Map<ModelId, Promise<LoadedModel>>();

function loadModel(
  id: ModelId,
  onStatus?: (stage: "model" | "detect") => void,
): Promise<LoadedModel> {
  let pending = sessions.get(id);
  if (!pending) {
    pending = (async () => {
      const bytes = await modelBytes(id, onStatus);
      const meta = onnxMetadata(bytes);
      const size = (() => {
        try {
          const parsed = JSON.parse(meta.imgsz ?? "") as number[];
          return parsed.length === 2 ? parsed : [640, 640];
        } catch {
          return [640, 640];
        }
      })();
      const ort = await loadOrt();
      const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
      // ultralytics의 imgsz는 [높이, 너비] — 정사각형이 대부분이다
      return {
        ort,
        session,
        labels: parseNames(meta.names),
        height: size[0],
        width: size[1],
        resize: MODELS[id].resize,
      };
    })();
    sessions.set(id, pending);
    pending.catch(() => sessions.delete(id));
  }
  return pending;
}

// ── 검출 ────────────────────────────────────────────────────

type Source = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

function sourceSize(source: Source): { width: number; height: number } {
  return source instanceof HTMLImageElement
    ? { width: source.naturalWidth, height: source.naturalHeight }
    : { width: source.width, height: source.height };
}

/** 모델 입력 (1×3×H×W, 0~1) 과 원본 좌표로 되돌리는 함수 */
function prepare(
  source: Source,
  model: LoadedModel,
): { tensor: Ort.Tensor; toOriginal: (x: number, y: number) => [number, number] } {
  const { width, height } = sourceSize(source);
  const canvas = document.createElement("canvas");
  canvas.width = model.width;
  canvas.height = model.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  let scaleX = model.width / width;
  let scaleY = model.height / height;
  let padX = 0;
  let padY = 0;
  if (model.resize === "letterbox") {
    const scale = Math.min(scaleX, scaleY);
    scaleX = scaleY = scale;
    padX = (model.width - width * scale) / 2;
    padY = (model.height - height * scale) / 2;
    ctx.fillStyle = "rgb(114,114,114)";
    ctx.fillRect(0, 0, model.width, model.height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, padX, padY, width * scaleX, height * scaleY);
  const { data } = ctx.getImageData(0, 0, model.width, model.height);
  const plane = model.width * model.height;
  const input = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++) {
    input[i] = data[i * 4] / 255;
    input[plane + i] = data[i * 4 + 1] / 255;
    input[plane * 2 + i] = data[i * 4 + 2] / 255;
  }
  return {
    tensor: new model.ort.Tensor("float32", input, [1, 3, model.height, model.width]),
    toOriginal: (x, y) => [
      Math.min(width, Math.max(0, Math.round((x - padX) / scaleX))),
      Math.min(height, Math.max(0, Math.round((y - padY) / scaleY))),
    ],
  };
}

function iou(a: number[], b: number[]): number {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[2], b[2]);
  const y1 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * YOLOv8/11 출력 [1, 4+클래스(+마스크 32), 후보 수] → 검출 목록.
 * 상자마다 가장 높은 클래스를 고르고, 같은 클래스끼리 겹친 상자를 지운다 (NMS).
 */
export function decodeYolo(
  output: Float32Array,
  dims: readonly number[],
  labels: string[],
  threshold: number,
  iouThreshold = 0.7,
): { box: number[]; label: string; score: number }[] {
  const rows = dims[1];
  const count = dims[2];
  const classes = Math.min(labels.length || rows - 4, rows - 4);
  const candidates: { box: number[]; label: string; score: number }[] = [];
  for (let i = 0; i < count; i++) {
    let best = -1;
    let score = threshold;
    for (let c = 0; c < classes; c++) {
      const value = output[(4 + c) * count + i];
      if (value > score) {
        score = value;
        best = c;
      }
    }
    if (best < 0) continue;
    const cx = output[i];
    const cy = output[count + i];
    const w = output[2 * count + i];
    const h = output[3 * count + i];
    candidates.push({
      box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2],
      label: labels[best] ?? String(best),
      score,
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  const kept: typeof candidates = [];
  for (const candidate of candidates) {
    if (
      kept.every(
        (other) => other.label !== candidate.label || iou(other.box, candidate.box) <= iouThreshold,
      )
    )
      kept.push(candidate);
  }
  return kept;
}

async function runModel(
  id: ModelId,
  source: Source,
  targets: Set<string>,
  threshold: number,
  onStatus?: (stage: "model" | "detect") => void,
): Promise<Detection[]> {
  const model = await loadModel(id, onStatus);
  onStatus?.("detect");
  const { tensor, toOriginal } = prepare(source, model);
  const outputs = await model.session.run({ [model.session.inputNames[0]]: tensor });
  const output = outputs[model.session.outputNames[0]];
  const found = decodeYolo(output.data as Float32Array, output.dims, model.labels, threshold);
  return found
    .filter((item) => targets.has(item.label))
    .map((item) => {
      const [x0, y0] = toOriginal(item.box[0], item.box[1]);
      const [x1, y1] = toOriginal(item.box[2], item.box[3]);
      return { box: [x0, y0, x1, y1], label: item.label, score: item.score };
    });
}

export interface CensorOptions {
  labels: CensorLabel[];
  /** 민감도 (0.1~0.9) — 낮을수록 더 많이 잡는다 */
  threshold: number;
  onStatus?: (stage: "model" | "detect") => void;
}

/**
 * 그림에서 가릴 곳을 찾는다. 항문·고환은 ntd11 모델이 있을 때만 — 없으면 skipped에 담는다.
 */
export async function detectCensors(
  source: Source,
  options: CensorOptions,
): Promise<{ detections: Detection[]; skipped: CensorLabel[] }> {
  const wanted = new Set(options.labels);
  const base = CENSOR_LABELS.filter((item) => item.model === "base" && wanted.has(item.id));
  const extra = CENSOR_LABELS.filter((item) => item.model === "ntd11" && wanted.has(item.id));
  const detections: Detection[] = [];
  const skipped: CensorLabel[] = [];
  if (base.length > 0)
    detections.push(
      ...(await runModel(
        "base",
        source,
        new Set(base.map((item) => item.id)),
        options.threshold,
        options.onStatus,
      )),
    );
  if (extra.length > 0) {
    try {
      detections.push(
        ...(await runModel(
          "ntd11",
          source,
          new Set(extra.map((item) => item.id)),
          options.threshold,
          options.onStatus,
        )),
      );
    } catch (error) {
      if (!(error instanceof MissingModelError)) throw error;
      skipped.push(...extra.map((item) => item.id));
    }
  }
  return { detections, skipped };
}

/** base64 이미지 → ImageBitmap (페이지 CSP가 data: fetch를 막으므로 직접 바꾼다) */
export async function bitmapFromBase64(base64: string): Promise<ImageBitmap> {
  const binary = atob(base64.replace(/^data:[^,]+,/, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return createImageBitmap(new Blob([bytes]));
}

// ── 모자이크 ────────────────────────────────────────────────

/**
 * 상자 안을 칸 크기 그리드로 원본 평균색 모자이크 (모자이크 편집기의 붓과 같은 방식).
 * done에 이미 칠한 칸을 기억해 같은 칸을 두 번 칠하지 않는다.
 */
export function mosaicBox(
  ctx: CanvasRenderingContext2D,
  original: ImageData,
  box: readonly number[],
  cell: number,
  done: Set<string> = new Set(),
): void {
  const { data, width, height } = original;
  const x0 = Math.max(0, Math.floor(box[0] / cell) * cell);
  const y0 = Math.max(0, Math.floor(box[1] / cell) * cell);
  const x1 = Math.min(width, box[2]);
  const y1 = Math.min(height, box[3]);
  for (let py = y0; py < y1; py += cell) {
    for (let px = x0; px < x1; px += cell) {
      const key = `${px},${py}`;
      if (done.has(key)) continue;
      done.add(key);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      const yEnd = Math.min(py + cell, height);
      const xEnd = Math.min(px + cell, width);
      for (let y = py; y < yEnd; y++) {
        for (let x = px; x < xEnd; x++) {
          const i = (y * width + x) * 4;
          // 색은 불투명도만큼 — 투명 배경의 (0,0,0) 픽셀이 섞여 테두리가 검게 되지 않게
          const alpha = data[i + 3];
          r += data[i] * alpha;
          g += data[i + 1] * alpha;
          b += data[i + 2] * alpha;
          a += alpha;
          n++;
        }
      }
      ctx.clearRect(px, py, xEnd - px, yEnd - py);
      // 완전히 투명한 칸은 그대로 투명하게 둔다
      if (a === 0) continue;
      ctx.fillStyle = `rgba(${Math.round(r / a)}, ${Math.round(g / a)}, ${Math.round(b / a)}, ${a / n / 255})`;
      ctx.fillRect(px, py, xEnd - px, yEnd - py);
    }
  }
}

/**
 * base64 이미지 한 장을 자동 검열한다. 가릴 곳이 없으면 base64는 null.
 */
export async function autoMosaicBase64(
  base64: string,
  options: CensorOptions & { cell: number },
): Promise<{ base64: string | null; count: number; skipped: CensorLabel[] }> {
  const bitmap = await bitmapFromBase64(base64);
  try {
    const { detections, skipped } = await detectCensors(bitmap, options);
    if (detections.length === 0) return { base64: null, count: 0, skipped };
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    const original = ctx.getImageData(0, 0, canvas.width, canvas.height);
    // 모자이크는 따로 그려 원본과 합친다 — 투명 배경 그림에서 모자이크가 그림 밖(투명한 곳)으로
    // 번지지 않고, 반투명 외곽에서 원본이 비치지 않게 (censorReview.ts composeCensor)
    const layer = document.createElement("canvas");
    layer.width = canvas.width;
    layer.height = canvas.height;
    const layerCtx = layer.getContext("2d", { willReadFrequently: true })!;
    const done = new Set<string>();
    for (const detection of detections)
      mosaicBox(layerCtx, original, detection.box, options.cell, done);
    const overlay = layerCtx.getImageData(0, 0, canvas.width, canvas.height);
    ctx.putImageData(
      new ImageData(composeCensor(original.data, overlay.data), canvas.width, canvas.height),
      0,
      0,
    );
    return {
      base64: canvas.toDataURL("image/png").split(",")[1],
      count: detections.length,
      skipped,
    };
  } finally {
    bitmap.close();
  }
}

// ── 설정 (localStorage) ────────────────────────────────────────────────

const LABELS_KEY = "canvas-atelier-auto-censor-labels";
const THRESHOLD_KEY = "canvas-atelier-auto-censor-threshold";

/** 자동 검열 설정 (검열 항목·민감도) — 모자이크 편집기와 검열 검토 화면이 같이 쓴다. */
export function loadCensorLabels(): CensorLabel[] {
  try {
    const raw = localStorage.getItem(LABELS_KEY);
    if (raw == null) return [...DEFAULT_CENSOR_LABELS];
    const known = new Set(CENSOR_LABELS.map((item) => item.id));
    const labels = raw
      .split(",")
      .filter((id): id is CensorLabel => known.has(id as CensorLabel));
    return raw === "" || labels.length > 0 ? labels : [...DEFAULT_CENSOR_LABELS];
  } catch {
    return [...DEFAULT_CENSOR_LABELS];
  }
}

export function saveCensorLabels(labels: CensorLabel[]): void {
  try {
    localStorage.setItem(LABELS_KEY, labels.join(","));
  } catch {
    // 저장 실패는 무시한다.
  }
}

/** 민감도 퍼센트 (10~90, 기본 50) — 낮을수록 더 많이 잡는다. */
export function loadCensorThresholdPercent(): number {
  try {
    const raw = Number(localStorage.getItem(THRESHOLD_KEY));
    return Number.isFinite(raw) && raw >= 10 && raw <= 90 ? Math.round(raw) : 50;
  } catch {
    return 50;
  }
}

export function saveCensorThresholdPercent(value: number): void {
  try {
    localStorage.setItem(THRESHOLD_KEY, String(Math.min(90, Math.max(10, Math.round(value)))));
  } catch {
    // 저장 실패는 무시한다.
  }
}
