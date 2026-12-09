// NAI 이미지 메타데이터 읽기 — 브라우저에서 PNG 바이트만으로 읽는다.
// nais3-personal의 src/shared/png-metadata.ts + src/shared/metadata-vibes.ts +
// src/renderer/src/lib/metadata-request.ts를 그대로 이식했다 (fflate만 쓴다 — Node 전용 모듈 없음).
// Electron main(images:readMetadata)이 하던 일을 브라우저에서 한다.
// 그림체 복구(메타데이터로 일괄 i2i)가 쓴다.
//
// 읽는 순서 (nais3와 동일): PNG tEXt Comment → 없으면 stealth(알파 채널 LSB) 폴백.
// Comment에는 NAI 생성 파라미터 JSON이 들어 있다 ({prompt, uc, steps, scale, ...}).
// 로컬 파라미터(nais3-params/nais2-params)는 base64 JSON으로 따로 들어 있다.

import { gunzipSync, unzlibSync } from "fflate";
import {
  QUALITY_TAGS_SUFFIX,
  UC_PRESETS_V45_FULL,
  type NaiEffort,
  type NaiModelId,
} from "./nai";

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const STEALTH_MAGIC = "stealth_pngcomp";
const LOCAL_PARAM_KEYS = ["nais3-params", "nais2-params"];

/** NAI PNG에서 읽은 이미지 메타데이터 (정규화) — nais3 ImageMetadata와 동일. */
export interface NaiImageMetadata {
  prompt: string;
  promptParts?: {
    base?: string;
    additional?: string;
    detail?: string;
    negative?: string;
    inpainting?: string;
  };
  negativePrompt: string;
  seed?: number;
  steps?: number;
  cfgScale?: number;
  cfgRescale?: number;
  sampler?: string;
  noiseSchedule?: string;
  width?: number;
  height?: number;
  /** Source 청크 (모델명 등, 표시용) */
  model?: string;
  /** 저장된 요청의 NAI API 모델 id (DB payload가 있을 때만) — 재생성용 */
  modelId?: string;
  /** 저장된 요청의 action (DB payload가 있을 때만) */
  generationAction?: "generate" | "img2img" | "infill";
  /** V5 투명 배경 요청 여부 (요청의 straight_alpha) */
  transparentBackground?: boolean;
  software?: string;
  variety?: boolean;
  useCoords?: boolean;
  /** 병합 최종본 기준 — 있으면 적용 시 프롬프트/네거티브에서 프리셋을 벗겨 재병합 */
  qualityToggle?: boolean;
  ucPreset?: number;
  characterPrompts?: {
    prompt: string;
    negativePrompt: string;
    center?: { x: number; y: number };
  }[];
  /** 생성에 쓰인 바이브 트랜스퍼 (인코딩만 있고 원본 이미지는 없다) */
  vibes?: NaiMetadataVibe[];
  /** vibes가 인코딩된 모델의 API id. 모르면 undefined */
  vibeModel?: string;
}

/** 메타데이터에 들어 있는 바이브 하나 (원본 이미지 없음 — 인코딩만으로 복원) */
export interface NaiMetadataVibe {
  /** 인코딩된 바이브 (base64). 메타데이터에 인코딩이 없으면 undefined — 복원 불가 */
  encoded?: string;
  strength: number;
  /** 메타데이터에 information extracted가 있을 때만 */
  informationExtracted?: number;
}

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 0x8000)
    out += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return out;
}

function utf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function base64Bytes(base64: string): Uint8Array {
  const binary = atob(base64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** PNG tEXt/zTXt/iTXt 청크에서 keyword→text 추출 */
export function parsePngTextChunks(buf: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  if (buf.length < 8 || PNG_SIG.some((byte, index) => buf[index] !== byte)) return out;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = view.getUint32(off);
    const type = latin1(buf.subarray(off + 4, off + 8));
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd > buf.length) break;
    const data = buf.subarray(dataStart, dataEnd);
    try {
      if (type === "tEXt") {
        const nul = data.indexOf(0);
        if (nul >= 0) out[latin1(data.subarray(0, nul))] = latin1(data.subarray(nul + 1));
      } else if (type === "zTXt") {
        const nul = data.indexOf(0);
        if (nul >= 0) {
          const key = latin1(data.subarray(0, nul));
          // data[nul+1] = compression method(0=zlib), 이후 압축 텍스트
          out[key] = latin1(unzlibSync(data.subarray(nul + 2)));
        }
      } else if (type === "iTXt") {
        const nul = data.indexOf(0);
        if (nul >= 0) {
          const key = latin1(data.subarray(0, nul));
          const compFlag = data[nul + 1];
          // nul+3부터 lang\0translated\0text
          let p = nul + 3;
          const langEnd = data.indexOf(0, p);
          p = langEnd + 1;
          const transEnd = data.indexOf(0, p);
          p = transEnd + 1;
          const textBuf = data.subarray(p);
          out[key] = utf8(compFlag === 1 ? unzlibSync(textBuf) : textBuf);
        }
      } else if (type === "IEND") {
        break;
      }
    } catch {
      // 개별 청크 파싱 실패는 무시
    }
    off = dataEnd + 4; // + CRC
  }
  return out;
}

/** 알파 채널을 가진 원시 픽셀 (canvas getImageData) */
export interface NaiRawPixels {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  channels: number;
}

/** stealth 메타데이터 (알파 채널 LSB, column-major, magic + gzip JSON) */
export function extractStealthComment(pixels: NaiRawPixels): Record<string, unknown> | null {
  try {
    const { data, width, height, channels } = pixels;
    const total = width * height;
    const bytes = new Uint8Array(Math.ceil(total / 8));
    let bitIdx = 0;
    // column-major 알파 LSB → MSB-first 패킹 (np.packbits와 동일)
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const a = data[(y * width + x) * channels + 3] & 1;
        if (a) bytes[bitIdx >> 3] |= 1 << (7 - (bitIdx & 7));
        bitIdx++;
      }
    }
    for (let i = 0; i < STEALTH_MAGIC.length; i++)
      if (bytes[i] !== STEALTH_MAGIC.charCodeAt(i)) return null;
    let off = STEALTH_MAGIC.length;
    const lengthBits =
      (bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3];
    off += 4;
    const lengthBytes = Math.ceil(lengthBits / 8);
    const compressed = bytes.slice(off, off + lengthBytes);
    const json = JSON.parse(utf8(gunzipSync(compressed))) as Record<string, unknown>;
    if (typeof json.Comment === "string") json.Comment = JSON.parse(json.Comment);
    return json;
  } catch {
    return null;
  }
}

// ── 바이브 (metadata-vibes.ts 이식) ──────────────────────────────────────

/** NAI 기본 바이브 강도 — 메타데이터에 강도가 없거나 잘못된 값일 때 */
const DEFAULT_VIBE_STRENGTH = 0.6;
/** 패딩까지 맞는 표준 base64 — NAI 인코딩 형식. 길이가 어긋나면 잘린 값이라 버린다 */
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** 외부 PNG는 신뢰할 수 없다 — 배열이 아무리 길어도 이만큼만 읽는다 */
export const MAX_METADATA_VIBES = 16;

const SOURCE_MODELS: Record<string, string> = {
  "NovelAI Diffusion V4.5 1229B44F": "nai-diffusion-4-5-full",
  "NovelAI Diffusion V4.5 C02D4F98": "nai-diffusion-4-5-curated",
};

function unitNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : undefined;
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * 생성 파라미터의 바이브 트랜스퍼 필드 → 바이브 목록.
 * reference_image_multiple: 인코딩된 바이브(base64). 없거나 잘못된 항목은 encoded 없이 남긴다
 * (강도 배열과 인덱스를 맞추기 위해 — 표시는 하되 복원 불가).
 */
export function parseMetadataVibes(params: Record<string, unknown>): NaiMetadataVibe[] | undefined {
  const images = asList(params.reference_image_multiple);
  const strengths = asList(params.reference_strength_multiple);
  const infos = asList(params.reference_information_extracted_multiple);
  const count = Math.min(MAX_METADATA_VIBES, Math.max(images.length, strengths.length));
  if (count === 0) return undefined;
  const vibes: NaiMetadataVibe[] = [];
  for (let i = 0; i < count; i++) {
    const raw = images[i];
    const encoded = typeof raw === "string" ? raw.trim() : "";
    const informationExtracted = unitNumber(infos[i]);
    vibes.push({
      ...(encoded && BASE64_RE.test(encoded) ? { encoded } : {}),
      strength: unitNumber(strengths[i]) ?? DEFAULT_VIBE_STRENGTH,
      ...(informationExtracted !== undefined ? { informationExtracted } : {}),
    });
  }
  return vibes;
}

/**
 * 바이브가 인코딩된 모델. payload의 모델 id(인페인트면 기본 모델 — 바이브는 기본 모델로
 * 인코딩된다) 또는 알려진 NovelAI Source 문자열. 모르면 undefined.
 */
export function vibeModelFor(model: string | undefined): string | undefined {
  if (!model) return undefined;
  const trimmed = model.trim();
  if (trimmed.startsWith("nai-diffusion-")) return trimmed.replace(/-inpainting$/, "");
  return SOURCE_MODELS[trimmed];
}

// ── 정규화 ──────────────────────────────────────────────────────────────

interface Params {
  steps?: number;
  scale?: number;
  cfg_rescale?: number;
  sampler?: string;
  noise_schedule?: string;
  seed?: number;
  width?: number;
  height?: number;
  skip_cfg_above_sigma?: number | null;
  negative_prompt?: string;
  ucPreset?: number;
  qualityToggle?: boolean;
  use_coords?: boolean;
  straight_alpha?: boolean;
  v4_prompt?: {
    use_coords?: boolean;
    caption?: { char_captions?: { char_caption?: string; centers?: { x: number; y: number }[] }[] };
  };
  v4_negative_prompt?: { caption?: { char_captions?: { char_caption?: string }[] } };
}

interface LocalParams {
  promptParts?: NaiImageMetadata["promptParts"];
}

function parseLocalParams(text: Record<string, string>): LocalParams | undefined {
  for (const key of LOCAL_PARAM_KEYS) {
    const raw = text[key];
    if (!raw) continue;
    try {
      return JSON.parse(utf8(base64Bytes(raw))) as LocalParams;
    } catch {
      try {
        return JSON.parse(raw) as LocalParams;
      } catch {
        // 다음 후보 확인
      }
    }
  }
  return undefined;
}

/** 병합된 네거티브에서 UC 프리셋 인덱스 역추적 (프리셋 텍스트가 접두인 것 중 가장 긴 것) */
function inferUcPreset(uc: string): number | undefined {
  let best: number | undefined;
  let bestLen = -1;
  for (const [k, preset] of Object.entries(UC_PRESETS_V45_FULL)) {
    if (!preset) continue;
    if ((uc === preset || uc.startsWith(preset + ", ")) && preset.length > bestLen) {
      best = Number(k);
      bestLen = preset.length;
    }
  }
  return best;
}

/** 파라미터 객체 + 프롬프트/모델 → 정규화 메타 */
function normalize(
  params: Params,
  extra: { prompt: string; uc: string; model?: string; software?: string; local?: LocalParams },
): NaiImageMetadata {
  const posChars = params.v4_prompt?.caption?.char_captions ?? [];
  const negChars = params.v4_negative_prompt?.caption?.char_captions ?? [];
  const characterPrompts = posChars.map((c, i) => ({
    prompt: c?.char_caption ?? "",
    negativePrompt: negChars[i]?.char_caption ?? "",
    center: c?.centers?.[0],
  }));
  const vibes = parseMetadataVibes(params as Record<string, unknown>);
  return {
    prompt: extra.prompt,
    promptParts: extra.local?.promptParts,
    negativePrompt: extra.uc,
    seed: params.seed,
    steps: params.steps,
    cfgScale: params.scale,
    cfgRescale: params.cfg_rescale,
    sampler: params.sampler,
    noiseSchedule: params.noise_schedule,
    width: params.width,
    height: params.height,
    model: extra.model,
    software: extra.software,
    variety: params.skip_cfg_above_sigma != null,
    useCoords: params.v4_prompt?.use_coords ?? params.use_coords ?? false,
    // ucPreset·qualityToggle: 직접 필드 우선, 없으면 병합 문자열에서 역추적
    qualityToggle: params.qualityToggle ?? extra.prompt.endsWith(QUALITY_TAGS_SUFFIX),
    ucPreset: params.ucPreset ?? inferUcPreset(extra.uc),
    ...(params.straight_alpha != null ? { transparentBackground: params.straight_alpha } : {}),
    characterPrompts: characterPrompts.length > 0 ? characterPrompts : undefined,
    ...(vibes ? { vibes, vibeModel: vibeModelFor(extra.model) } : {}),
  };
}

const GENERATION_ACTIONS = new Set(["generate", "img2img", "infill"]);

/** 우리 payload_json({action, input, model, parameters, nais3}) → 정규화 메타 */
export function metadataFromPayloadJson(json: string): NaiImageMetadata | null {
  try {
    const p = JSON.parse(json) as {
      action?: string;
      input?: string;
      model?: string;
      parameters?: Params;
      nais3?: LocalParams;
    };
    if (!p.parameters) return null;
    const meta = normalize(p.parameters, {
      prompt: p.input ?? "",
      uc: p.parameters.negative_prompt ?? "",
      model: p.model,
      software: "NAIS3",
      local: p.nais3,
    });
    return {
      ...meta,
      ...(p.model ? { modelId: p.model } : {}),
      ...(p.action && GENERATION_ACTIONS.has(p.action)
        ? { generationAction: p.action as NonNullable<NaiImageMetadata["generationAction"]> }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * PNG 바이트 → 정규화 메타 (tEXt Comment → stealth 폴백). 없으면 null.
 * readPixels는 stealth 폴백에만 쓰인다 — 런타임마다 픽셀을 읽는 방법이 달라 밖에서 넣는다
 * (브라우저: canvas getImageData).
 */
export async function metadataFromPngBytes(
  buf: Uint8Array,
  readPixels: () => Promise<NaiRawPixels | null>,
): Promise<NaiImageMetadata | null> {
  const text = parsePngTextChunks(buf);
  const local = parseLocalParams(text);
  let comment: Params | null = null;
  let extra = {
    software: text.Software,
    model: text.Source,
    description: text.Description,
  };
  if (text.Comment) {
    try {
      comment = JSON.parse(text.Comment) as Params;
    } catch {
      comment = null;
    }
  }
  if (!comment) {
    const pixels = await readPixels().catch(() => null);
    const stealth = pixels ? extractStealthComment(pixels) : null;
    if (stealth) {
      comment = (stealth.Comment as Params) ?? (stealth as Params);
      if (typeof stealth.Software === "string") extra = { ...extra, software: stealth.Software };
      if (typeof stealth.Source === "string") extra = { ...extra, model: stealth.Source };
    }
  }
  if (!comment) return null;
  const c = comment as Params & { prompt?: string; uc?: string };
  return normalize(comment, {
    prompt: c.prompt ?? extra.description ?? "",
    uc: c.uc ?? "",
    model: extra.model,
    software: extra.software,
    local,
  });
}

// ── 파일 읽기 (브라우저) ────────────────────────────────────────────────

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]+,/, ""));
    reader.onerror = () => reject(new Error("파일을 읽지 못했다."));
    reader.readAsDataURL(file);
  });
}

export function fileToBytes(file: File): Promise<Uint8Array> {
  return file.arrayBuffer().then((buf) => new Uint8Array(buf));
}

export function imageDimensions(base64: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = `data:image/png;base64,${base64}`;
  });
}

/** base64 PNG → 원시 픽셀 (stealth 폴백용). canvas에 그려 getImageData로 읽는다. */
export function readPngPixelsFromBase64(base64: string): Promise<NaiRawPixels | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        resolve({
          data: imageData.data,
          width: canvas.width,
          height: canvas.height,
          channels: 4,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = `data:image/png;base64,${base64}`;
  });
}

// ── 그림체 복구용 요청 (metadata-request.ts 이식) ────────────────────────

/** NAI PNG Source 청크의 모델 표기 → 생성 모델 id + Effort */
export function modelFromMetadata(name?: string): { model: NaiModelId; effort: NaiEffort } {
  if (!name) return { model: "nai-diffusion-4-5-full", effort: "high" };
  const lower = name.toLowerCase();
  // V5 Full Medium(절약) 이미지의 Source 표기 (NAI 웹 코드 확인)
  if (lower.includes("nai-diffusion-5-full-medium") || /v5 (93f4bd30|70ab5786)/.test(lower))
    return { model: "nai-diffusion-5-full", effort: "medium" };
  // nais3 SOURCE_MODELS와 동일 — Source 문자열은 해시라 일반 판정으로는 구분이 안 된다.
  const SOURCE_MODEL_MAP: Record<string, NaiModelId> = {
    "novelai diffusion v4.5 1229b44f": "nai-diffusion-4-5-full",
    "novelai diffusion v4.5 c02d4f98": "nai-diffusion-4-5-curated",
  };
  const mapped = SOURCE_MODEL_MAP[lower.trim()];
  if (mapped) return { model: mapped, effort: "high" };
  if (lower.includes("nai-diffusion-5") || lower.includes("v5") || lower.includes("diffusion 5")) {
    return {
      model: lower.includes("curated") ? "nai-diffusion-5-curated" : "nai-diffusion-5-full",
      effort: "high",
    };
  }
  if (lower.includes("4.5") || lower.includes("4-5")) {
    return {
      model: lower.includes("curated") ? "nai-diffusion-4-5-curated" : "nai-diffusion-4-5-full",
      effort: "high",
    };
  }
  if (lower.includes("furry")) return { model: "nai-diffusion-furry-3", effort: "high" };
  if (lower.includes("v4") || lower.includes("4")) {
    // 아틀리에는 V4 Curated Preview 모델 id가 없어 V4 Full로 보낸다 (의도한 차이).
    return { model: "nai-diffusion-4-full", effort: "high" };
  }
  if (lower.includes("v3") || lower.includes("3")) return { model: "nai-diffusion-3", effort: "high" };
  return { model: "nai-diffusion-4-5-full", effort: "high" };
}

export function snap64(value: number): number {
  return Math.max(64, Math.round(value / 64) * 64);
}

function randomSeed(): number {
  return Math.floor(Math.random() * 4294967295);
}

/**
 * 그림체 복구 1장 분량의 생성 요청.
 * 메타데이터 프롬프트는 이미 퀄리티 태그·UC 프리셋이 합쳐진 최종본이므로
 * qualityToggle=false, ucPreset=None(4)으로 이중 병합을 막는다.
 * skipPreprocess=true — 와일드카드·주석 처리를 다시 하지 않는다.
 */
export interface NaiStyleRestoreRequest {
  prompt: string;
  negativePrompt: string;
  model: NaiModelId;
  effort: NaiEffort;
  width: number;
  height: number;
  steps: number;
  cfgScale: number;
  cfgRescale: number;
  sampler: string;
  noiseSchedule: string;
  variety: boolean;
  qualityToggle: false;
  ucPreset: 4;
  characterPrompts: {
    prompt: string;
    negativePrompt: string;
    center?: { x: number; y: number };
  }[];
  useCoords: boolean;
  transparentBackground?: boolean;
  seed: number;
  source: { imageBase64: string; strength: number; noise: number };
  skipPreprocess: true;
}

export interface RequestFromMetadataInput {
  meta: NaiImageMetadata;
  imageBase64: string;
  dimensions?: { width: number; height: number };
  width?: number;
  height?: number;
  fallbackWidth?: number;
  fallbackHeight?: number;
  fallbacks?: Partial<
    Pick<NaiStyleRestoreRequest, "steps" | "cfgScale" | "cfgRescale" | "sampler" | "noiseSchedule">
  >;
  strength: number;
  noise?: number;
  useCoords?: boolean;
}

/** 이미지 메타데이터 → 다시 생성할 요청 (그림체 복구·선별 화면). */
export function requestFromMetadata(input: RequestFromMetadataInput): NaiStyleRestoreRequest {
  const { meta, fallbacks = {} } = input;
  const { model, effort } = modelFromMetadata(meta.modelId ?? meta.model);
  const characterPrompts = (meta.characterPrompts ?? []).map((c) => ({
    prompt: c.prompt,
    negativePrompt: c.negativePrompt,
    center: c.center,
  }));

  return {
    prompt: meta.prompt,
    negativePrompt: meta.negativePrompt,
    model,
    effort,
    width:
      input.width ?? snap64(meta.width || input.dimensions?.width || input.fallbackWidth || 832),
    height:
      input.height ??
      snap64(meta.height || input.dimensions?.height || input.fallbackHeight || 1216),
    steps: meta.steps ?? fallbacks.steps ?? 28,
    cfgScale: meta.cfgScale ?? fallbacks.cfgScale ?? 5,
    cfgRescale: meta.cfgRescale ?? fallbacks.cfgRescale ?? 0,
    sampler: meta.sampler ?? fallbacks.sampler ?? "k_euler",
    noiseSchedule: meta.noiseSchedule ?? fallbacks.noiseSchedule ?? "native",
    seed: randomSeed(),
    variety: meta.variety ?? false,
    qualityToggle: false,
    ucPreset: 4,
    characterPrompts,
    useCoords: input.useCoords ?? meta.useCoords ?? characterPrompts.length > 0,
    ...(meta.transparentBackground !== undefined
      ? { transparentBackground: meta.transparentBackground }
      : {}),
    skipPreprocess: true,
    source: {
      imageBase64: input.imageBase64,
      strength: input.strength,
      noise: input.noise ?? 0,
    },
  };
}
