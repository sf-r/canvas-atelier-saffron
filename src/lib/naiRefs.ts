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
  /** 원본 PNG base64 (전송 시 모델별 형식으로 가공한다 — nais3 prepareCharRefs와 동일). */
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

/**
 * 종류를 바꾸면서 현재 "같은 의상 우선" 상태를 유지한다 (nais3 changeReferenceType과
 * 동일 — upstream withBaseReferenceType과 같은 의미). 토글이 없는 종류로 바꾸면
 * 저장값은 그대로 두고, 토글이 있는 종류로 바꾸면 현재 유효값을 고정한다
 * (미설정이면 현재 종류의 기본값).
 * `currentType`은 토글 판정에 쓸 현재 종류 — V5 화면에서는 preciseReferenceType으로 바꾼
 * 표시 종류를, V4.5 화면에서는 저장된 종류 그대로를 넘긴다.
 * preferSameOutfit이 없는 반환은 "저장값을 건드리지 않는다"는 뜻이라, 호출 쪽에서
 * undefined를 패치에 넣지 말고 빼야 한다.
 */
export function changeReferenceType(
  currentType: NaiCharRefType,
  prefer: boolean | undefined,
  next: NaiCharRefType,
): { refType: NaiCharRefType; preferSameOutfit?: boolean } {
  const hasToggle = (type: NaiCharRefType): boolean =>
    type === "character" || type === "character&style";
  if (!hasToggle(currentType) || !hasToggle(next)) return { refType: next };
  const fallback = PREFER_SAME_OUTFIT_DEFAULTS[currentType];
  return { refType: next, preferSameOutfit: prefer ?? fallback ?? false };
}

const MEGAPIXEL = 1024 * 1024;

/**
 * V5 reference buckets: 높이 4096부터 1024까지 64씩 줄이면서, 면적이 1MP 이하가 되는
 * 가장 넓은 64 배수 너비를 짝지은 세로 버킷 + 뒤집은 가로 버킷 (97개, 웹 번들과 같은 표).
 * (nais3 src/shared/precise-reference.ts와 동일)
 */
export const DIRECTOR_REFERENCE_BUCKETS: readonly (readonly [number, number])[] = (() => {
  const portrait: [number, number][] = [];
  for (let height = 4096; height >= 1024; height -= 64) {
    portrait.push([Math.floor(MEGAPIXEL / height / 64) * 64, height]);
  }
  const landscape = portrait
    .slice(0, -1)
    .reverse()
    .map(([width, height]): [number, number] => [height, width]);
  return [...portrait, ...landscape];
})();

export interface ReferenceBucket {
  width: number;
  height: number;
  resizeWidth: number;
  resizeHeight: number;
  left: number;
  top: number;
  unchanged: boolean;
}

/**
 * 종횡비가 가장 가까운 버킷을 고르고, 이미지를 cover로 키워 가운데를 자른다
 * (웹 클라이언트가 V5 레퍼런스에 하는 방식과 동일).
 */
export function directorReferenceBucket(width: number, height: number): ReferenceBucket {
  const aspect = Math.log(Math.max(width, 1) / Math.max(height, 1));
  let best = DIRECTOR_REFERENCE_BUCKETS[0];
  let bestDistance = Math.abs(aspect - Math.log(best[0] / best[1]));
  for (const bucket of DIRECTOR_REFERENCE_BUCKETS) {
    const distance = Math.abs(aspect - Math.log(bucket[0] / bucket[1]));
    if (distance < bestDistance) {
      best = bucket;
      bestDistance = distance;
    }
  }
  const [bucketWidth, bucketHeight] = best;
  const scale = Math.max(bucketWidth / width, bucketHeight / height);
  const resizeWidth = Math.max(Math.floor(width * scale + 0.5), bucketWidth);
  const resizeHeight = Math.max(Math.floor(height * scale + 0.5), bucketHeight);
  return {
    width: bucketWidth,
    height: bucketHeight,
    resizeWidth,
    resizeHeight,
    left: Math.floor((resizeWidth - bucketWidth) / 2),
    top: Math.floor((resizeHeight - bucketHeight) / 2),
    unchanged: width === bucketWidth && height === bucketHeight,
  };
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

/** 카드 배지 — 종류만 표시한다 (nais3 charRefBadge와 동일: C&S / O / 이니셜). */
export function charRefBadge(item: NaiCharRefItem, v5: boolean): string {
  const type = v5 ? preciseReferenceType(item.refType) : item.refType;
  if (type === "character&style") return "C&S";
  if (type === "costume") return "O";
  return type[0].toUpperCase();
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
// 참조로 보내기 (nais3 addRefImagesFrom와 동일 — 생성·기록·라이브러리·씬 이미지를
// 바이브/캐릭터 레퍼런스 저장소로 바로 보낸다. 파일 다시 올릴 필요가 없다).
// 저장 방식: 7단계 스냅샷(1536×1024 안에 contain으로 맞춘 PNG)을 재사용한다.
// 전송 시 어차피 모델별 형식으로 다시 가공한다(V4.5 캔버스 최대 1536×1024,
// V5 버킷 ≤1MP) — 그보다 큰 원본은 전송 때 버려지므로 스냅샷으로 화질 손실이
// 없고, 이미 작으면 원본 바이트 그대로 둔다. localStorage(~5MB)에 원본
// 여러 장을 넣으면 조용히 실패하므로, 한 장씩 넣어 보며 들어간 장수만 센다.
// 파일 업로드(오버레이 "이미지 추가")는 기존대로 원본을 저장한다.
// ---------------------------------------------------------------------------

/** 참조로 보낼 대상 — "바이브" 또는 "캐릭터 레퍼런스". */
export type NaiRefKind = "vibe" | "charref";

/** 보낼 이미지 1장 — 전체 data URL (PNG 또는 JPEG: 기록 썸네일은 JPEG이다). */
export interface NaiRefSendSource {
  name: string;
  dataUrl: string;
}

/** 파일명에서 확장자를 뗀다 (레퍼런스 이름용). */
export function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

/** 저장을 시도하고 성공 여부를 돌려준다 (실패 = 용량 초과·프라이빗 모드 등). */
export function trySaveVibes(items: NaiVibeItem[]): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    localStorage.setItem(NAI_VIBES_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

/** 저장을 시도하고 성공 여부를 돌려준다 (실패 = 용량 초과·프라이빗 모드 등). */
export function trySaveCharRefs(items: NaiCharRefItem[]): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    localStorage.setItem(NAI_CHARREFS_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

/**
 * 후보를 한 장씩 넣어 보며 저장되는 것만 남긴다 (nais3의 {count, failed}와 동일).
 * 저장 실패한 장은 빼고 개수를 센다 — 조용히 사라지지 않게 한다.
 */
export function appendVibeItemsWithQuota(
  current: NaiVibeItem[],
  candidates: NaiVibeItem[],
): { items: NaiVibeItem[]; added: number; failed: number } {
  let items = [...current];
  let added = 0;
  let failed = 0;
  for (const candidate of candidates) {
    const trial = [...items, candidate];
    if (trySaveVibes(trial)) {
      items = trial;
      added++;
    } else {
      failed++;
    }
  }
  return { items, added, failed };
}

/**
 * 후보를 한 장씩 넣어 보며 저장되는 것만 남긴다 (nais3의 {count, failed}와 동일).
 * 저장 실패한 장은 빼고 개수를 센다 — 조용히 사라지지 않게 한다.
 */
export function appendCharRefItemsWithQuota(
  current: NaiCharRefItem[],
  candidates: NaiCharRefItem[],
): { items: NaiCharRefItem[]; added: number; failed: number } {
  let items = [...current];
  let added = 0;
  let failed = 0;
  for (const candidate of candidates) {
    const trial = [...items, candidate];
    if (trySaveCharRefs(trial)) {
      items = trial;
      added++;
    } else {
      failed++;
    }
  }
  return { items, added, failed };
}

export interface NaiRefBuildDeps {
  /** 스냅샷 만들기 — 기본값은 snapshotRefImageDataUrl (테스트용 주입). */
  snapshot?: (dataUrl: string) => Promise<{ imageBase64: string; sha256: string }>;
  /** 썸네일 만들기 — 기본값은 makeThumbnailFromDataUrl (테스트용 주입). */
  thumbnail?: (dataUrl: string) => Promise<string>;
}

async function buildRefItemImages(
  sources: NaiRefSendSource[],
  deps: NaiRefBuildDeps,
): Promise<{
  prepared: { name: string; imageBase64: string; thumbnail: string }[];
  failed: number;
}> {
  const snapshot = deps.snapshot ?? snapshotRefImageDataUrl;
  const makeThumb = deps.thumbnail ?? makeThumbnailFromDataUrl;
  const prepared: { name: string; imageBase64: string; thumbnail: string }[] = [];
  let failed = 0;
  for (const source of sources) {
    try {
      const snap = await snapshot(source.dataUrl);
      const thumbnail = await makeThumb(source.dataUrl);
      prepared.push({ name: source.name, imageBase64: snap.imageBase64, thumbnail });
    } catch {
      failed++;
    }
  }
  return { prepared, failed };
}

/** 보낼 이미지를 바이브 항목으로 만든다 (켜진 상태로 추가 — nais3와 동일). */
export async function buildVibeItemsFromImages(
  sources: NaiRefSendSource[],
  deps: NaiRefBuildDeps = {},
): Promise<{ items: NaiVibeItem[]; failed: number }> {
  const { prepared, failed } = await buildRefItemImages(sources, deps);
  return {
    items: prepared.map((p) => newVibeItem(p.name, p.imageBase64, p.thumbnail)),
    failed,
  };
}

/** 보낼 이미지를 캐릭터 레퍼런스 항목으로 만든다 (켜진 상태로 추가 — nais3와 동일). */
export async function buildCharRefItemsFromImages(
  sources: NaiRefSendSource[],
  deps: NaiRefBuildDeps = {},
): Promise<{ items: NaiCharRefItem[]; failed: number }> {
  const { prepared, failed } = await buildRefItemImages(sources, deps);
  return {
    items: prepared.map((p) => newCharRefItem(p.name, p.imageBase64, p.thumbnail)),
    failed,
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

/** 레퍼런스 이미지 스냅샷 — 기록에 남길 때와 참조로 보낼 때 쓴다.
 * 1536×1024 안에 contain으로 맞춘 PNG base64 + 그 바이트의 SHA-256.
 * 전송 시 가공하는 최대 크기(캔버스 1536×1024)라 이보다 큰 원본을 줄여도
 * 생성에 쓰는 화질은 그대로다. 이미 작으면 원본 바이트 그대로 (재부호화 없음).
 * PNG가 아닌 입력(JPEG 썸네일 등)은 PNG로 다시 부호화한다.
 * SHA-256은 불러올 때 기존 항목과 같은 이미지인지 가리는 데 쓴다. */
export async function snapshotRefImageDataUrl(
  dataUrl: string,
): Promise<{ imageBase64: string; sha256: string }> {
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth || 1;
  const h = img.naturalHeight || 1;
  const maxW = 1536;
  const maxH = 1024;
  const isPng = /^data:image\/png;base64,/.test(dataUrl);
  if (isPng && w <= maxW && h <= maxH) {
    const imageBase64 = dataUrlToBase64(dataUrl);
    return { imageBase64, sha256: await sha256Hex(base64ToBytes(imageBase64)) };
  }
  const scale = Math.min(1, maxW / w, maxH / h);
  const dw = Math.max(1, Math.round(w * scale));
  const dh = Math.max(1, Math.round(h * scale));
  const c = document.createElement("canvas");
  c.width = dw;
  c.height = dh;
  c.getContext("2d")!.drawImage(img, 0, 0, dw, dh);
  const snapshot = dataUrlToBase64(c.toDataURL("image/png"));
  return { imageBase64: snapshot, sha256: await sha256Hex(base64ToBytes(snapshot)) };
}

/** 기존 이름 — 7단계에서 쓴다. PNG base64를 받아 같은 스냅샷을 만든다. */
export async function snapshotCharRefImage(
  imageBase64: string,
): Promise<{ imageBase64: string; sha256: string }> {
  return snapshotRefImageDataUrl(`data:image/png;base64,${imageBase64}`);
}

/**
 * 캐릭레퍼 이미지 전처리 (nais3 prepareReferenceImage와 동일 — 전송 직전에 모델별 형식으로 맞춘다).
 * - canvas (V4.5): OpenAPI 명세 캔버스에 검정 패딩으로 맞춘다.
 *   종횡비 > 1.2 → 1536×1024, < 1/1.2 → 1024×1536, 그 외 → 1472×1472. contain 맞춤.
 * - bucket (V5): ~1MP 버킷에 cover로 키워 가운데를 자른다 (NovelAI 웹 방식).
 * 구버전에 저장된 이미지는 이미 캔버스 가공된 것이라 canvas 모드에서는 그대로
 * (contain 맞춤이 항등 변환) 나오고, bucket 모드에서는 패딩 포함 채로 다시 자른다.
 */
export async function processCharRefImage(
  imageBase64: string,
  mode: "canvas" | "bucket" = "canvas",
): Promise<string> {
  const img = await loadImage(`data:image/png;base64,${imageBase64}`);
  const w = img.naturalWidth || 1;
  const h = img.naturalHeight || 1;
  if (mode === "bucket") {
    const bucket = directorReferenceBucket(w, h);
    const c = document.createElement("canvas");
    c.width = bucket.width;
    c.height = bucket.height;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, bucket.width, bucket.height);
    ctx.drawImage(img, -bucket.left, -bucket.top, bucket.resizeWidth, bucket.resizeHeight);
    return dataUrlToBase64(c.toDataURL("image/png"));
  }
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
export async function makeThumbnailFromDataUrl(dataUrl: string): Promise<string> {
  const img = await loadImage(dataUrl);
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

/** 기존 이름 — PNG base64를 받아 같은 썸네일을 만든다. */
export async function makeThumbnail(imageBase64: string): Promise<string> {
  return makeThumbnailFromDataUrl(`data:image/png;base64,${imageBase64}`);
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
