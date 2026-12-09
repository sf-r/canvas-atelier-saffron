// NAI 바이브·캐릭터 레퍼런스 + img2img/인페인트 소스 — 브라우저 로컬 전용.
// nais3-personal과 동일 (src/main/nai/payload.ts, src/shared/precise-reference.ts,
// src/shared/nai-models.ts, src/main/refs/prepare.ts,
// src/main/refs/vibe-encoding-cache.ts, src/main/index.ts의 인페인트 모델 전환·
// 마스크 정규화, src/main/db/migrations.ts의 기본값).
// Worker 백엔드(DB/R2/큐)는 가져오지 않는다. 저장은 localStorage만 쓴다.
// 개인 작품 데이터는 들어 있지 않다.

export type NaiCharRefType =
  | "character"
  | "style"
  | "character&style"
  | "costume"
  | "delta";

export interface NaiVibeItem {
  id: string;
  name: string;
  /** 원본 PNG base64 (encode-vibe용). */
  imageBase64: string;
  /** 썸네일 data URL (webp 192×192 cover). */
  thumbnail: string;
  enabled: boolean;
  /** 강도 0~1, 기본 0.6 (DB 기본값). */
  strength: number;
  /** 정보 추출량 0~1, 기본 0.7 (DB 기본값). */
  infoExtracted: number;
  /** 모델별 인코딩 캐시: model -> {ie, data}. ie가 지금 infoExtracted와 같아야 유효하다. */
  encoded: Record<string, { ie: number; data: string }>;
}

export interface NaiCharRefItem {
  id: string;
  name: string;
  /** 전송용으로 가공된 PNG base64 (검정 패딩 캔버스, prepare.ts와 동일). */
  imageBase64: string;
  /** 썸네일 data URL (webp 192×192 cover). */
  thumbnail: string;
  enabled: boolean;
  refType: NaiCharRefType;
  /** V4.5 강도 0~1, 기본 0.6 (DB 기본값). */
  strength: number;
  /** V4.5 충실도 0~1, 기본 0.6 (DB 기본값). */
  fidelity: number;
  /** V5 Precise Reference 강도 0~5, 없으면 1.0. */
  v5Strength?: number;
  /** V5 "같은 의상 우선" (Character·Character & Style만, 없으면 종류별 기본값). */
  preferSameOutfit?: boolean;
}

export interface NaiSourceImage {
  imageBase64: string;
  maskBase64?: string;
  width: number;
  height: number;
}

/** 바이브 인코딩 비용 (Anlas, 생성 시 미인코딩 건당). */
export const VIBE_ENCODE_ANLAS = 2;
/** V5 Precise Reference 비용 (Anlas, 장당). */
export const PRECISE_REFERENCE_ANLAS = 5;

// ---------------------------------------------------------------------------
// V5 Precise Reference (nais3 src/shared/precise-reference.ts와 동일)
// ---------------------------------------------------------------------------

export const PRECISE_REFERENCE_TYPES: NaiCharRefType[] = [
  "character",
  "style",
  "character&style",
  "costume",
];

export const PRECISE_REFERENCE_STRENGTH_MAX = 5;
export const PRECISE_REFERENCE_DEFAULT_STRENGTH = 1;

/** 같은 의상 우선 토글이 있는 종류와 그 기본값 */
export const PREFER_SAME_OUTFIT_DEFAULTS: Partial<Record<NaiCharRefType, boolean>> = {
  character: false,
  "character&style": true,
};

/** V5에 없는 종류(delta)는 Character & Style로 보낸다 */
export function preciseReferenceType(type: NaiCharRefType): NaiCharRefType {
  return PRECISE_REFERENCE_TYPES.includes(type) ? type : "character&style";
}

/** 실제로 적용되는 같은 의상 우선 값 — 토글이 없는 종류면 null */
export function preferSameOutfitOf(
  type: NaiCharRefType,
  prefer?: boolean,
): boolean | null {
  const fallback = PREFER_SAME_OUTFIT_DEFAULTS[preciseReferenceType(type)];
  if (fallback === undefined) return null;
  return prefer ?? fallback;
}

/** payload의 base_caption */
export function preciseReferenceCaption(
  type: NaiCharRefType,
  prefer?: boolean,
): string {
  const kind = preciseReferenceType(type);
  const value = preferSameOutfitOf(kind, prefer);
  if (value === null || value === PREFER_SAME_OUTFIT_DEFAULTS[kind]) return kind;
  return kind + (value ? "_mainoutfit" : "_anyoutfit");
}

/** V5 강도 (V4.5 강도와 따로 보관 — 범위가 달라 섞으면 V4.5 설정이 망가진다) */
export function preciseReferenceStrength(item: Pick<NaiCharRefItem, "v5Strength">): number {
  const value = item.v5Strength;
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(PRECISE_REFERENCE_STRENGTH_MAX, Math.max(0, value))
    : PRECISE_REFERENCE_DEFAULT_STRENGTH;
}

/** multipart에서 레퍼런스 PNG 파트 이름 */
export function preciseReferencePartName(index: number): string {
  return `director_ref_${index}`;
}

/** 종류 선택 목록 (V5는 4종·Outfit, 그 외는 5종·Delta 포함). */
export function charRefTypeOptions(v5: boolean): { value: NaiCharRefType; label: string }[] {
  if (v5) {
    return [
      { value: "character", label: "Character" },
      { value: "style", label: "Style" },
      { value: "character&style", label: "Character & Style" },
      { value: "costume", label: "Outfit (의상)" },
    ];
  }
  return [
    { value: "character", label: "Character" },
    { value: "style", label: "Style" },
    { value: "character&style", label: "Character & Style" },
    { value: "costume", label: "Costume" },
    { value: "delta", label: "Delta" },
  ];
}

/** 카드 배지 — V5는 "C&S 1.0"식, 그 외는 종류 약자. */
export function charRefBadge(item: NaiCharRefItem, v5: boolean): string {
  const type = v5 ? preciseReferenceType(item.refType) : item.refType;
  const label =
    type === "character&style" ? "C&S" : type === "costume" ? "Out" : type[0].toUpperCase();
  return v5 ? `${label} ${preciseReferenceStrength(item).toFixed(1)}` : label;
}

// ---------------------------------------------------------------------------
// 바이브 인코딩 캐시 (nais3 vibe-encoding-cache.ts와 동일 — 모델·IE별)
// ---------------------------------------------------------------------------

/** 지금 모델·IE로 인코딩된 base64가 있으면 돌려준다. 없으면 null. */
export function vibeEncodingFor(item: NaiVibeItem, model: string): string | null {
  const entry = item.encoded?.[model];
  return entry && entry.ie === item.infoExtracted ? entry.data : null;
}

/** 인코딩 결과를 캐시에 넣은 새 아이템을 돌려준다. */
export function withVibeEncoding(
  item: NaiVibeItem,
  model: string,
  data: string,
): NaiVibeItem {
  return {
    ...item,
    encoded: {
      ...item.encoded,
      [model]: { ie: item.infoExtracted, data },
    },
  };
}

/** 지금 IE로 인코딩돼 있는 모델 목록. */
export function vibeEncodedModels(item: NaiVibeItem): string[] {
  return Object.entries(item.encoded ?? {})
    .filter(([, entry]) => entry.ie === item.infoExtracted)
    .map(([model]) => model)
    .sort();
}

// ---------------------------------------------------------------------------
// localStorage 저장 (브라우저 로컬만 — 서버로 보내지 않는다).
// 큰 이미지가 들어가면 용량을 넘을 수 있어 저장 실패는 무시한다.
// ---------------------------------------------------------------------------

const NAI_VIBES_KEY = "canvas-atelier-nai-vibes";
const NAI_CHARREFS_KEY = "canvas-atelier-nai-charrefs";

function loadJsonArray<T>(key: string): T[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function saveJson(key: string, value: unknown): void {
  try {
    localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // 저장 실패 시 무시한다 (용량 초과·프라이빗 모드 등).
  }
}

export function loadVibes(): NaiVibeItem[] {
  return loadJsonArray<NaiVibeItem>(NAI_VIBES_KEY).map((v) => ({
    ...v,
    encoded: v.encoded ?? {},
  }));
}

export function saveVibes(items: NaiVibeItem[]): void {
  saveJson(NAI_VIBES_KEY, items);
}

export function loadCharRefs(): NaiCharRefItem[] {
  return loadJsonArray<NaiCharRefItem>(NAI_CHARREFS_KEY);
}

export function saveCharRefs(items: NaiCharRefItem[]): void {
  saveJson(NAI_CHARREFS_KEY, items);
}

export function newVibeItem(
  name: string,
  imageBase64: string,
  thumbnail: string,
): NaiVibeItem {
  return {
    id: `vibe-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
    name,
    imageBase64,
    thumbnail,
    enabled: true,
    strength: 0.6,
    infoExtracted: 0.7,
    encoded: {},
  };
}

export function newCharRefItem(
  name: string,
  imageBase64: string,
  thumbnail: string,
): NaiCharRefItem {
  return {
    id: `cref-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
    name,
    imageBase64,
    thumbnail,
    enabled: true,
    refType: "character",
    strength: 0.6,
    fidelity: 0.6,
    v5Strength: 1,
  };
}

// ---------------------------------------------------------------------------
// 바이트·해시 (multipart용 — nai-core.ts와 동일)
// ---------------------------------------------------------------------------

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/** PNG 바이트의 SHA-256 hex (V5 레퍼런스 cache_secret_key). */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (v) => v.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// 이미지 가공 (canvas — nais3의 sharp 처리와 동일)
// ---------------------------------------------------------------------------

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("이미지를 읽지 못했다."));
    img.src = src;
  });
}

function dataUrlToBase64(dataUrl: string): string {
  return dataUrl.replace(/^data:[^,]+,/, "");
}

/** 파일을 읽어 base64 + 크기를 돌려준다. */
export async function readImageFile(file: File): Promise<{
  base64: string;
  width: number;
  height: number;
  name: string;
}> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("파일을 읽지 못했다."));
    reader.readAsDataURL(file);
  });
  const img = await loadImage(dataUrl);
  return {
    base64: dataUrlToBase64(dataUrl),
    width: img.naturalWidth,
    height: img.naturalHeight,
    name: file.name.replace(/\.[^.]+$/, ""),
  };
}

/**
 * 캐릭레퍼 이미지 전처리 (prepare.ts와 동일) — OpenAPI 명세 캔버스에 검정 패딩으로 맞춘다.
 * 종횡비 > 1.2 → 1536×1024, < 1/1.2 → 1024×1536, 그 외 → 1472×1472. contain 맞춤.
 */
export async function processCharRefImage(imageBase64: string): Promise<string> {
  const img = await loadImage(`data:image/png;base64,${imageBase64}`);
  const w = img.naturalWidth || 1;
  const h = img.naturalHeight || 1;
  const ratio = w / h;
  const canvas =
    ratio > 1.2 ? { w: 1536, h: 1024 } : ratio < 1 / 1.2 ? { w: 1024, h: 1536 } : { w: 1472, h: 1472 };
  const c = document.createElement("canvas");
  c.width = canvas.w;
  c.height = canvas.h;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.w, canvas.h);
  const scale = Math.min(canvas.w / w, canvas.h / h);
  const dw = Math.round(w * scale);
  const dh = Math.round(h * scale);
  ctx.drawImage(img, Math.round((canvas.w - dw) / 2), Math.round((canvas.h - dh) / 2), dw, dh);
  return dataUrlToBase64(c.toDataURL("image/png"));
}

/** 썸네일 — 192×192 cover 자르기, webp (repo.ts와 동일). */
export async function makeThumbnail(imageBase64: string): Promise<string> {
  const img = await loadImage(`data:image/png;base64,${imageBase64}`);
  const w = img.naturalWidth || 1;
  const h = img.naturalHeight || 1;
  const size = 192;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const scale = Math.max(size / w, size / h);
  const dw = w * scale;
  const dh = h * scale;
  ctx.drawImage(img, (size - dw) / 2, (size - dh) / 2, dw, dh);
  try {
    return c.toDataURL("image/webp");
  } catch {
    return c.toDataURL("image/png");
  }
}

/** 이미지를 정확한 크기로 늘여 맞춘다 (i2i 소스용, sharp fit 'fill'과 동일). */
export async function resizeImageFill(
  imageBase64: string,
  width: number,
  height: number,
): Promise<string> {
  const img = await loadImage(`data:image/png;base64,${imageBase64}`);
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  c.getContext("2d")!.drawImage(img, 0, 0, width, height);
  return dataUrlToBase64(c.toDataURL("image/png"));
}

/**
 * 인페인트 마스크 정규화 (main/index.ts normalizeInpaintMask와 동일) —
 * 마스크를 1/8로 축소 후 8배 확대(nearest)해 8×8 잠재 블록에 정렬한다.
 * 1px 경계는 latent 다운스케일 시 seam/노이즈를 유발하므로 8px로 스냅한다.
 */
export async function normalizeInpaintMask(
  maskBase64: string,
  width: number,
  height: number,
): Promise<string> {
  const img = await loadImage(`data:image/png;base64,${maskBase64}`);
  const mw = Math.max(1, Math.round(width / 8));
  const mh = Math.max(1, Math.round(height / 8));
  // 1) 원본 마스크를 이진화 (alpha > 20 → 흰색) 후 1/8 축소.
  const small = document.createElement("canvas");
  small.width = mw;
  small.height = mh;
  const sctx = small.getContext("2d")!;
  sctx.drawImage(img, 0, 0, mw, mh);
  const data = sctx.getImageData(0, 0, mw, mh);
  for (let i = 0; i < data.data.length; i += 4) {
    // 축소 시 블록에 흰색이 조금이라도 있으면 흰색으로 (평균 후 낮은 threshold와 같은 효과:
    // drawImage 평균으로 섞인 alpha가 0보다 크면 흰색으로 본다).
    const v = data.data[i + 3] > 0 ? 255 : 0;
    data.data[i] = v;
    data.data[i + 1] = v;
    data.data[i + 2] = v;
    data.data[i + 3] = 255;
  }
  sctx.putImageData(data, 0, 0);
  // 2) 8배 확대 (nearest — smoothing 끄기).
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const octx = out.getContext("2d")!;
  octx.imageSmoothingEnabled = false;
  octx.drawImage(small, 0, 0, width, height);
  return dataUrlToBase64(out.toDataURL("image/png"));
}
