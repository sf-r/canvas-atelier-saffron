// NAI 이미지 생성 — 브라우저에서 NovelAI API로 직접 fetch한다.
// 별도 Cloudflare/백엔드 없음, 서버 저장 없음. 공용 키도 없다.
// API 키는 내보내기 JSON에 절대 들어가지 않고, 콘솔 로그에도 찍지 않는다.
// 개인 작품 데이터는 들어 있지 않다.
//
// 생성 파라미터는 nais3-personal과 동일하게 맞췄다 (2026-12-09, nai-params-parity).
// 확정 소스: sf-r/nais-custom main — src/main/nai/payload.ts,
// src/main/nai/endpoints.ts, src/shared/nai-models.ts, src/shared/nai-presets.ts,
// src/shared/nai-resolution.ts, src/renderer/src/lib/constants.ts,
// src/renderer/src/stores/generation-store.ts, src/renderer/src/components/params-dialog.tsx.
// UC 프리셋 텍스트·품질 태그·Variety+ 계산식·해상도 보정식은 해당 코드를 그대로 가져왔다.
// nais3의 Worker 백엔드(R2/큐 등)는 가져오지 않았다.
//
// 엔드포인트/요청 형식:
// - POST https://image.novelai.net/ai/generate-image
//   (api.novelai.net은 구 호스트라 V4/V5 모델에서 400이 난다. 이미지 호스트를 쓴다.)
// - 헤더 Authorization: Bearer <NAI 토큰>, Content-Type: application/json
// - 본문 {action: "generate", input, model, parameters}
//   V4/V5: parameters에 v4_prompt / v4_negative_prompt가 필수 (없으면 500).
//   V3/Furry: input + parameters.uc (옛 형식).
// - 응답은 ZIP (application/zip) — fflate로 풀면 첫 PNG가 결과 이미지다.
// - 주의: NovelAI는 브라우저 직접 호출에 CORS를 허용하지 않는다.
//   (nais3-personal도 이 때문에 Worker 중계를 쓴다.)
//   이 앱은 설계상 직접 입력 방식만 지원하므로, 브라우저에서 막히면 아래 CORS_GUIDE를 보여준다.

import { unzipSync } from "fflate";
import type { KeyStorageMode } from "./aiProviders";
import {
  base64ToBytes,
  bytesToBase64,
  normalizeInpaintMask,
  processCharRefImage,
  sha256Hex,
} from "./naiRefs";
import {
  preciseReferenceCaption,
  preciseReferencePartName,
  preciseReferenceStrength,
  type NaiCharRefType,
} from "./naiRefs";

export type NaiModelId =
  | "nai-diffusion-4-5-full"
  | "nai-diffusion-4-5-curated"
  | "nai-diffusion-4-full"
  | "nai-diffusion-5-full"
  | "nai-diffusion-5-curated"
  | "nai-diffusion-3"
  | "nai-diffusion-furry-3"
  | "nai-diffusion-4-5-full-inpainting"
  | "nai-diffusion-4-5-curated-inpainting"
  | "nai-diffusion-4-full-inpainting"
  | "nai-diffusion-5-full-inpainting"
  | "nai-diffusion-5-curated-inpainting"
  | "nai-diffusion-5-full-medium-inpainting"
  | "nai-diffusion-3-inpainting"
  | "nai-diffusion-furry-3-inpainting";

export interface NaiModelDef {
  id: NaiModelId;
  label: string;
  /** V4 이상 계열이면 v4_prompt 형식을 쓴다. */
  v4: boolean;
  /** params_version. V5는 4/3/1/0 모두 같은 결과가 나온다고 2026-09에 확인됐다. */
  paramsVersion: number;
}

export const NAI_MODELS: NaiModelDef[] = [
  { id: "nai-diffusion-4-5-full", label: "NAI Diffusion V4.5 Full", v4: true, paramsVersion: 4 },
  { id: "nai-diffusion-4-5-curated", label: "NAI Diffusion V4.5 Curated", v4: true, paramsVersion: 4 },
  { id: "nai-diffusion-4-full", label: "NAI Diffusion V4 Full", v4: true, paramsVersion: 3 },
  { id: "nai-diffusion-5-full", label: "NAI Diffusion V5 Full", v4: true, paramsVersion: 4 },
  { id: "nai-diffusion-5-curated", label: "NAI Diffusion V5 Curated", v4: true, paramsVersion: 4 },
  { id: "nai-diffusion-3", label: "NAI Diffusion Anime V3", v4: false, paramsVersion: 1 },
  { id: "nai-diffusion-furry-3", label: "NAI Diffusion Furry V3", v4: false, paramsVersion: 1 },
];

export const DEFAULT_NAI_MODEL: NaiModelId = "nai-diffusion-4-5-full";

export const NAI_GENERATE_URL = "https://image.novelai.net/ai/generate-image";
export const NAI_ENCODE_VIBE_URL = "https://image.novelai.net/ai/encode-vibe";
/** 스트리밍 생성 — msgpack 프레임으로 진행 미리보기를 준다 (nais3 stream.ts와 동일). */
export const NAI_GENERATE_STREAM_URL = "https://image.novelai.net/ai/generate-image-stream";

/** NAI 팝업 창이 캔버스 창으로 이미지 노드 태그를 보낼 때 쓰는 postMessage 타입. */
export const NAI_TAGS_MESSAGE = "canvas-atelier-nai-image-tags";

// ---------------------------------------------------------------------------
// 모델 판별·Effort (nais3 src/shared/nai-models.ts와 동일)
// ---------------------------------------------------------------------------

/**
 * V5 Full의 Effort "Medium" — 요청 플래그가 아니라 별도 증류 모델이다.
 * (2026-10-08 공지, 같은 날 novelai.net 번들에서 확인: `naiDiffusionV5FullMedium`)
 */
export const NAI_V5_FULL_MEDIUM = "nai-diffusion-5-full-medium";

export type NaiEffort = "medium" | "high";

export function isV5Model(model: string): boolean {
  return model.startsWith("nai-diffusion-5-");
}

/** Effort 토글이 있는 모델인지 (V5 Full, 어느 effort든) */
export function hasEffortToggle(model: string): boolean {
  return model === "nai-diffusion-5-full" || model === NAI_V5_FULL_MEDIUM;
}

/** Medium effort 모델인지 */
export function isMediumEffortModel(model: string): boolean {
  return model === NAI_V5_FULL_MEDIUM || model === `${NAI_V5_FULL_MEDIUM}-inpainting`;
}

export interface NaiModelCapabilities {
  vibes: boolean;
  characterReferences: boolean;
  /** Outfit 레퍼런스와 "같은 의상 우선" 토글 */
  outfitReferences: boolean;
  /** Fidelity 슬라이더 (충실도); 없으면 충실도는 1로 보낸다 */
  characterReferenceFidelity: boolean;
  characterReferenceStrengthMax: number;
  /** canvas: 검정 패딩 캔버스; bucket: ~1MP 버킷 cover-crop (V5) */
  characterReferenceImages: "canvas" | "bucket";
  variety: boolean;
  noiseScheduleSelection: boolean;
  transparency: boolean;
  maxCharacters: number;
}

/** 모델별 기능 (nais3 modelCapabilities와 동일). */
export function modelCapabilities(model: string): NaiModelCapabilities {
  if (isV5Model(model)) {
    return {
      vibes: false,
      // V5는 Precise Reference. Medium은 공식 웹에서 참조를 안 받지만
      // (참조가 있으면 Medium 버튼 비활성화, 참조 추가 시 High로 자동 전환),
      // 앱도 같은 동작을 하므로 capability는 켜 둔다 — 참조가 있는 Medium 요청은
      // High로 자동 전환된다 (handleCharRefsChange + 전송 경로 정규화).
      characterReferences: true,
      outfitReferences: true,
      characterReferenceFidelity: false,
      characterReferenceStrengthMax: 5,
      characterReferenceImages: "bucket",
      variety: false,
      noiseScheduleSelection: false,
      transparency: true,
      maxCharacters: 32,
    };
  }
  return {
    vibes: true,
    characterReferences: true,
    outfitReferences: false,
    characterReferenceFidelity: true,
    characterReferenceStrengthMax: 1,
    characterReferenceImages: "canvas",
    variety: true,
    noiseScheduleSelection: true,
    transparency: false,
    maxCharacters: 6,
  };
}

/** 인페인트 실행 모델 (nais3 inpaintingModelFor와 동일). */
export function inpaintingModelFor(model: string): string {
  if (model === "nai-diffusion-5-curated") return "nai-diffusion-4-5-curated-inpainting";
  if (model === "nai-diffusion-5-full") return "nai-diffusion-5-full-inpainting";
  if (model === NAI_V5_FULL_MEDIUM) return `${NAI_V5_FULL_MEDIUM}-inpainting`;
  return model.includes("inpainting") ? model : `${model}-inpainting`;
}

/**
 * inpaintingModelFor의 역 — 인페인트 모델 id → 그 인페인트를 요청한 생성 모델.
 * 4.5 Curated 인페인트는 V4.5 Curated와 V5 Curated가 같이 쓰므로, 원래 요청한 모델(preferred)이
 * 그 인페인트 모델로 이어지면 그것을, 아니면 V4.5 Curated를 돌려준다. 인페인트 모델이 아니면 그대로.
 * (nais3 generationModelFor와 동일 — 기록·메타 표시용)
 */
export function generationModelFor(model: string, preferred?: string): NaiModelId {
  if (!model.endsWith("-inpainting")) return model as NaiModelId;
  if (preferred && !preferred.endsWith("-inpainting") && inpaintingModelFor(preferred) === model) {
    return preferred as NaiModelId;
  }
  return model.slice(0, -"-inpainting".length) as NaiModelId;
}

/** 이 모델에 보낼 강도 — 0과 모델별 상한 사이로 자른다 (nais3 clampReferenceStrength와 동일). */
export function clampReferenceStrength(strength: number, model: string): number {
  return Math.min(Math.max(strength, 0), modelCapabilities(model).characterReferenceStrengthMax);
}

/** 이 모델에 실제로 보낼 종류 — 미지원 모델의 Outfit은 보내지 않는다 (null). */
export function referenceTypeForModel(
  type: NaiCharRefType,
  model: string,
): NaiCharRefType | null {
  if (modelCapabilities(model).outfitReferences) return type;
  if (type === "costume") return null;
  return type;
}

/** 이 요청이 실제로 보낼 레퍼런스 수 (장당 5 Anlas 과금 기준) — 미지원 종류는 빼고 센다. */
export function sentReferenceCount(
  types: NaiCharRefType[],
  model: string,
  hasMask: boolean,
): number {
  if (!referencesAllowed(model, hasMask)) return 0;
  return types.filter((type) => referenceTypeForModel(type, model) !== null).length;
}

/**
 * 이 요청에 레퍼런스를 붙일 수 있는지 (nais3 referencesAllowed와 동일).
 * model에는 인페인트 전환이 끝난 실제 실행 모델을 넘긴다 — V5 Curated 인페인트는
 * V4.5 인페인트 모델로 가므로 레퍼런스를 보내고, V5 Full/Medium 인페인트는 보내지 않는다.
 */
export function referencesAllowed(model: string, inpaint: boolean): boolean {
  return modelCapabilities(model).characterReferences && !(isV5Model(model) && inpaint);
}

export function effortOf(model: string): NaiEffort {
  return isMediumEffortModel(model) ? "medium" : "high";
}

/** 토글이 있는 모델이면 해당 effort의 모델 id로, 아니면 그대로. */
export function withEffort(model: string, effort: NaiEffort): string {
  if (!hasEffortToggle(model)) return model;
  return effort === "medium" ? NAI_V5_FULL_MEDIUM : "nai-diffusion-5-full";
}

/**
 * NAI 공식 동작: Precise Reference는 High effort가 필요하다.
 * (공식 웹은 참조가 있으면 Medium 버튼을 비활성화하고, 참조를 추가하면 High로
 * 자동 전환한다.) 참조가 있는 요청은 High 모델로 보내야 하므로, Medium + 참조면
 * High 모델 id를 돌려준다. 인페인트 모델 id에는 토글이 없어 그대로 둔다.
 */
export function withHighEffortForReferences(model: string, hasReferences: boolean): string {
  if (!hasReferences || !hasEffortToggle(model)) return model;
  return withEffort(model, "high");
}

/**
 * Medium이 고정하는 설정 (웹 모델 테이블의 `fixedSettings`).
 * 웹 요청 준비 단계는 여기에 더해 사용자 UC를 비우고 Heavy 프리셋 텍스트만 보내며,
 * 모델에 cfgRescale 기능이 없어 `cfg_rescale` 필드 자체를 지운다.
 * 사용자의 High 설정(steps 등)은 요청 객체에 그대로 두고 전송 시에만 덮어쓴다.
 */
export const MEDIUM_EFFORT_FIXED = {
  steps: 14,
  sampler: "k_euler_ancestral",
  /** NAIS3 UcPresetIndex 0 = Heavy */
  ucPreset: 0,
} as const;

/** 실제로 서버에 보내질 steps (Medium은 14 고정) */
export function effectiveSteps(model: string, steps: number): number {
  return isMediumEffortModel(model) ? MEDIUM_EFFORT_FIXED.steps : steps;
}

/** 모델별 기본값 (nais3 generationDefaultsForModel과 동일). */
export function generationDefaultsForModel(model: string): {
  steps: number;
  cfgScale: number;
  sampler: string;
  noiseSchedule: string;
  variety: boolean;
} {
  return isV5Model(model)
    ? {
        steps: 23,
        cfgScale: 7,
        sampler: "k_euler_ancestral",
        noiseSchedule: "karras",
        variety: false,
      }
    : {
        steps: 28,
        cfgScale: 5,
        sampler: "k_euler_ancestral",
        noiseSchedule: "karras",
        variety: false,
      };
}

// ---------------------------------------------------------------------------
// UC 프리셋·품질 태그 (nais3 src/shared/nai-presets.ts와 동일)
// ---------------------------------------------------------------------------

export type UcPresetIndex = 0 | 1 | 2 | 3 | 4;

/** V4.5 Full과 V5 Standard: 프롬프트 뒤에 그대로 이어 붙는다. */
export const QUALITY_TAGS_SUFFIX = ", very aesthetic, masterpiece, no text";

const UC_HEAVY =
  "nsfw, lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page";
const V5_UC_HEAVY = UC_HEAVY.replace(/^nsfw, /, "");

/** 인덱스 매핑 (V4.5 실캡처): 0=Heavy, 1=Light, 3=Human Focus, 4=None. 2는 미사용. */
export const UC_PRESETS_V45_FULL: Record<UcPresetIndex, string> = {
  0: UC_HEAVY,
  1: "nsfw, lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page",
  2: "",
  3: UC_HEAVY + ", @_@, mismatched pupils, glowing eyes, bad anatomy",
  4: "",
};

/** V5 출시 웹 번들. 기존 UI 숫자 인덱스를 프리셋 ID에 대응시킨다. */
export const UC_PRESETS_V5: Record<UcPresetIndex, string> = {
  0: V5_UC_HEAVY,
  1: "lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::",
  2: V5_UC_HEAVY,
  3: V5_UC_HEAVY + ", @_@, mismatched pupils, glowing eyes, bad anatomy",
  4: "",
};

/** 웹 메타데이터/API가 쓰는 공통 preset hint 숫자. */
export const QUALITY_PRESET_HINT = { none: 0, standard: 1, light: 3 } as const;
export const UC_PRESET_HINT: Record<UcPresetIndex, number> = { 0: 2, 1: 3, 2: 2, 3: 4, 4: 0 };

/** 실캡처 확정 매핑 — 2는 미사용이라 UI에 노출하지 않는다 */
export const UC_PRESET_OPTIONS: { value: UcPresetIndex; label: string }[] = [
  { value: 0, label: "Heavy" },
  { value: 1, label: "Light" },
  { value: 3, label: "Human Focus" },
  { value: 4, label: "None" },
];

/** #로 시작하는 줄만 통째로 주석으로 취급한다. */
export function removeComments(prompt: string): string {
  return prompt
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
}

export function mergeQualityTags(prompt: string, qualityToggle: boolean): string {
  if (!qualityToggle) return prompt;
  return prompt + QUALITY_TAGS_SUFFIX;
}

/** V4.5 호환 공개 함수. */
export function mergeUcPreset(negativePrompt: string, ucPreset: UcPresetIndex): string {
  const preset = UC_PRESETS_V45_FULL[ucPreset];
  if (!preset) return negativePrompt;
  return negativePrompt ? preset + ", " + negativePrompt : preset;
}

export function mergeUcPresetForModel(
  negativePrompt: string,
  ucPreset: UcPresetIndex,
  model: string,
  positivePrompt = "",
): string {
  const preset = model.startsWith("nai-diffusion-5-")
    ? UC_PRESETS_V5[ucPreset]
    : UC_PRESETS_V45_FULL[ucPreset];
  if (!preset) return negativePrompt;
  let merged = negativePrompt ? preset + ", " + negativePrompt : preset;
  const fullNeedsNsfw =
    model.startsWith("nai-diffusion-5-full") && !positivePrompt.toLowerCase().includes("nsfw");
  if (fullNeedsNsfw) merged = `nsfw, ${merged}`;
  return merged;
}

// ---------------------------------------------------------------------------
// 샘플러·노이즈 스케줄 (nais3 src/renderer/src/lib/constants.ts와 동일)
// ---------------------------------------------------------------------------

export const NAI_SAMPLERS = [
  { value: "k_euler_ancestral", label: "Euler Ancestral" },
  { value: "k_euler", label: "Euler" },
  { value: "k_dpmpp_2s_ancestral", label: "DPM++ 2S Ancestral" },
  { value: "k_dpmpp_2m_sde", label: "DPM++ 2M SDE" },
  { value: "k_dpmpp_2m", label: "DPM++ 2M" },
  { value: "k_dpmpp_sde", label: "DPM++ SDE" },
  { value: "ddim_v3", label: "DDIM" },
] as const;

export const NAI_NOISE_SCHEDULES = [
  { value: "karras", label: "Karras" },
  { value: "native", label: "Native" },
  { value: "exponential", label: "Exponential" },
  { value: "polyexponential", label: "Polyexponential" },
] as const;

// ---------------------------------------------------------------------------
// 해상도 (nais3 src/shared/nai-resolution.ts + constants RESOLUTIONS와 동일)
// ---------------------------------------------------------------------------

export const NAI_RESOLUTION_STEP = 64;
export const NAI_MIN_RESOLUTION = 64;
export const NAI_MAX_GENERATION_PIXELS = 3 * 1024 * 1024;

export type ResolutionDimension = "width" | "height";

/** 가로/세로 해상도 프리셋 (nais3 RESOLUTIONS 11개와 동일). */
export const NAI_SIZES: { label: string; width: number; height: number }[] = [
  { label: "세로 832×1216", width: 832, height: 1216 },
  { label: "가로 1216×832", width: 1216, height: 832 },
  { label: "정사각 1024×1024", width: 1024, height: 1024 },
  { label: "큰 세로 1024×1536", width: 1024, height: 1536 },
  { label: "큰 가로 1536×1024", width: 1536, height: 1024 },
  { label: "큰 정사각 1472×1472", width: 1472, height: 1472 },
  { label: "세로 배경화면 1088×1920", width: 1088, height: 1920 },
  { label: "가로 배경화면 1920×1088", width: 1920, height: 1088 },
  { label: "작은 세로 512×768", width: 512, height: 768 },
  { label: "작은 가로 768×512", width: 768, height: 512 },
  { label: "작은 정사각 640×640", width: 640, height: 640 },
];

export interface NaiCustomSize {
  label: string;
  width: number;
  height: number;
}

const NAI_CUSTOM_SIZES_KEY = "canvas-atelier-nai-custom-sizes";

/** 브라우저 로컬에만 저장하는 커스텀 해상도 목록 (서버로 보내지 않는다). */
export function loadCustomNaiSizes(): NaiCustomSize[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(NAI_CUSTOM_SIZES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is NaiCustomSize =>
        typeof s === "object" &&
        s !== null &&
        typeof (s as NaiCustomSize).width === "number" &&
        typeof (s as NaiCustomSize).height === "number" &&
        typeof (s as NaiCustomSize).label === "string",
    );
  } catch {
    return [];
  }
}

export function saveCustomNaiSizes(sizes: NaiCustomSize[]): void {
  try {
    localStorage?.setItem(NAI_CUSTOM_SIZES_KEY, JSON.stringify(sizes));
  } catch {
    // 저장 실패 시 무시한다 (프라이빗 모드 등).
  }
}

export function snapNaiDimension(value: number): number {
  if (!Number.isFinite(value)) return Number.NaN;
  return Math.max(NAI_MIN_RESOLUTION, Math.round(value / NAI_RESOLUTION_STEP) * NAI_RESOLUTION_STEP);
}

/**
 * NovelAI 웹의 Custom 해상도 규칙: 64 배수로 맞추고 총 3 Mi 픽셀을 넘으면
 * 마지막으로 편집한 변은 유지하면서 반대 변을 64 단위로 줄인다.
 */
export function fitNaiGenerationResolution(
  inputWidth: number,
  inputHeight: number,
  preservedDimension: ResolutionDimension = "height",
): { width: number; height: number } | null {
  let width = snapNaiDimension(inputWidth);
  let height = snapNaiDimension(inputHeight);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width * height <= NAI_MAX_GENERATION_PIXELS) return { width, height };

  const maxPreservedDimension = NAI_MAX_GENERATION_PIXELS / NAI_MIN_RESOLUTION;
  if (preservedDimension === "width") {
    width = Math.min(width, maxPreservedDimension);
    height = Math.max(
      NAI_MIN_RESOLUTION,
      Math.floor(NAI_MAX_GENERATION_PIXELS / width / NAI_RESOLUTION_STEP) * NAI_RESOLUTION_STEP,
    );
  } else {
    height = Math.min(height, maxPreservedDimension);
    width = Math.max(
      NAI_MIN_RESOLUTION,
      Math.floor(NAI_MAX_GENERATION_PIXELS / height / NAI_RESOLUTION_STEP) * NAI_RESOLUTION_STEP,
    );
  }

  return { width, height };
}

// ---------------------------------------------------------------------------
// Variety+ (nais3 src/main/nai/payload.ts varietySigma와 동일)
// ---------------------------------------------------------------------------

/**
 * Variety+(skip_cfg_above_sigma) 값.
 *
 * - 계수는 모델 의존: V4.5 계열=58 (실캡처 확정), V4 계열=19
 * - 해상도 스케일: 계수 × √(픽셀수/(832×1216)) — 실캡처 확정
 *   (1024×1024 캡처의 59.04722600415217이 이 공식과 마지막 비트까지 일치)
 */
export function varietySigma(opts: {
  model: string;
  variety: boolean;
  width: number;
  height: number;
}): number | null {
  if (!opts.variety) return null;
  const coef = opts.model.includes("nai-diffusion-4-5") ? 58 : 19;
  const pixelRatio = (opts.width * opts.height) / (832 * 1216);
  return coef * Math.sqrt(pixelRatio);
}

/** 랜덤 시드 (nais3 randomSeed와 동일). */
export function randomSeed(): number {
  return Math.floor(Math.random() * 4294967295);
}

export interface NaiCharacterPromptInput {
  prompt: string;
  negativePrompt: string;
  enabled: boolean;
  center: { x: number; y: number };
}

export interface NaiVibeInput {
  strength: number;
  /** 인코딩된 base64가 있으면 쓰고, 없으면 이미지+정보량으로 인코딩한다. */
  encodedVibeBase64?: string;
  imageBase64?: string;
  informationExtracted?: number;
}

export interface NaiCharRefInput {
  referenceType: NaiCharRefType;
  strength: number;
  fidelity: number;
  /** V4.5는 이 base64를 그대로 보낸다. V5는 generateNaiImage가 파트로 준비한다. */
  imageBase64?: string;
  preferSameOutfit?: boolean;
  v5Strength?: number;
  /** V5 Precise Reference용 — generateNaiImage가 채운다 (PNG SHA-256, 파트 이름). */
  cacheSecretKey?: string;
  partName?: string;
}

export interface NaiSourceInput {
  imageBase64: string;
  maskBase64?: string;
  strength: number;
  noise: number;
  /** V5 multipart일 때만 쓴다 (파트 이름 'image'). */
  imagePartName?: string;
}

export interface NaiGenerateOptions {
  apiKey: string;
  model: NaiModelId;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  steps: number;
  scale: number;
  /** -1 = 랜덤 (nais3와 동일). 0은 고정 시드 0이다. */
  seed: number;
  sampler: string;
  /** 한 번에 만들 장수 (1~4). */
  count: number;
  /** 밀리초. 기본 180초 (이미지 생성은 오래 걸린다). */
  timeoutMs?: number;
  /** UC 프리셋 인덱스 (0=Heavy, 1=Light, 3=Human Focus, 4=None). 기본 0. */
  ucPreset?: UcPresetIndex;
  /** 품질 태그 토글 (프롬프트 뒤에 품질 태그를 붙인다). 기본 true. */
  qualityToggle?: boolean;
  /** CFG Rescale (0~1). Medium effort에서는 필드 자체를 보내지 않는다. 기본 0. */
  cfgRescale?: number;
  /** 노이즈 스케줄. V5는 karras로 강제한다. 기본 karras. */
  noiseSchedule?: string;
  /** Variety+ (skip_cfg_above_sigma). V5에서는 보내지 않는다. 기본 false. */
  variety?: boolean;
  /** 투명 배경 (V5 전용). 기본 false. */
  transparentBackground?: boolean;
  /** V5 Full Effort. Medium이면 별도 증류 모델로 보내고 설정을 고정한다. 기본 high. */
  effort?: NaiEffort;
  /** 캐릭터 프롬프트 (nais3 characterPrompts와 동일 형식). */
  characterPrompts?: NaiCharacterPromptInput[];
  /** 캐릭터 위치 지정 (2명 이상일 때만 적용된다). 기본 false. */
  useCoords?: boolean;
  /** 바이브 (V5는 못 쓴다 — generateNaiImage가 걸러낸다). */
  vibes?: NaiVibeInput[];
  /** 캐릭터 레퍼런스. */
  characterReferences?: NaiCharRefInput[];
  /** img2img/인페인트 원본 (maskBase64가 있으면 인페인트). */
  source?: NaiSourceInput | null;
  /** 바이브 인코딩이 끝날 때마다 불린다 (index, encodedBase64) — 팝업이 캐시를 갱신한다. */
  onVibeEncoded?: (index: number, encodedBase64: string) => void;
}

export interface NaiGeneratedImage {
  blob: Blob;
  dataUrl: string;
  filename: string;
  seed: number;
}

export type NaiErrorKind = "config" | "network" | "http" | "empty";

export class NaiError extends Error {
  kind: NaiErrorKind;
  status?: number;
  /** 서버가 준 Retry-After (ms). 전이성 오류 재시도 대기에 쓴다 (nais3와 동일). */
  retryAfterMs?: number;

  constructor(kind: NaiErrorKind, message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = "NaiError";
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Retry-After 헤더(초)를 ms로 바꾼다. 없거나 이상하면 0. */
export function parseRetryAfterMs(res: Response): number {
  const raw = res.headers.get("retry-after");
  if (!raw) return 0;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  return Math.round(seconds * 1000);
}

/**
 * 브라우저 직접 호출이 막혔을 때 보여줄 안내.
 * NovelAI API는 브라우저 직접 호출(CORS)을 허용하지 않아서, 브라우저에서 바로 부르면
 * 네트워크 오류(TypeError)로 실패할 수 있다. 그 경우 이 안내를 보여준다.
 */
export const NAI_CORS_GUIDE =
  "브라우저에서 NovelAI API로 직접 닿지 않았습니다. " +
  "NovelAI는 브라우저 직접 호출(CORS)을 허용하지 않아서, 웹 브라우저에서는 막힐 수 있습니다. " +
  "데스크톱 앱(.exe)으로 쓰거나, 토큰이 맞는지 확인한 뒤 다시 시도해 주세요. " +
  "토큰은 NovelAI 계정 설정에서 받는 영구 액세스 토큰(Bearer 토큰)이다.";

function modelDef(model: NaiModelId): NaiModelDef {
  const base = model.replace(/-inpainting$/, "") as NaiModelId;
  return NAI_MODELS.find((m) => m.id === base) ?? NAI_MODELS[0];
}

/** V4+용 v4_prompt / v4_negative_prompt 블록. */
function v4PromptBlock(
  text: string,
  charCaptions: { char_caption: string; centers: { x: number; y: number }[] }[] = [],
  useCoords = false,
): Record<string, unknown> {
  return {
    caption: { base_caption: text, char_captions: charCaptions },
    use_coords: useCoords,
    use_order: true,
  };
}

export interface NaiPreparedCharRef {
  referenceType: NaiCharRefType;
  strength: number;
  fidelity: number;
  imageBase64?: string;
  cacheSecretKey?: string;
  partName?: string;
  preferSameOutfit?: boolean;
  v5Strength?: number;
}

/**
 * V5 Precise Reference 키 (nais3 preciseReferenceParameters와 동일).
 * 이미지는 multipart 파트로 보내고 {cache_secret_key: PNG SHA-256, data: 파트 이름}으로 가리킨다.
 */
function preciseReferenceParameters(refs: NaiPreparedCharRef[]): Record<string, unknown> {
  for (const r of refs) {
    if (!r.cacheSecretKey || !r.partName) {
      throw new NaiError("config", "V5 레퍼런스에는 캐시 키와 파트 이름이 필요하다.");
    }
  }
  return {
    director_reference_descriptions: refs.map((r) => ({
      caption: {
        base_caption: preciseReferenceCaption(r.referenceType, r.preferSameOutfit),
        char_captions: [],
      },
      legacy_uc: false,
    })),
    director_reference_information_extracted: refs.map(() => 1),
    director_reference_strength_values: refs.map((r) => preciseReferenceStrength(r)),
    // V5에는 Fidelity가 없다 — 웹 UI는 늘 0을 보낸다.
    director_reference_secondary_strength_values: refs.map(() => 0),
    director_reference_images_cached: refs.map((r) => ({
      cache_secret_key: r.cacheSecretKey,
      data: r.partName,
    })),
  };
}

/**
 * 생성 요청 본문을 만든다 (action/input/model/parameters).
 * nais3 buildGenerateImagePayload의 t2i·i2i·인페인트 경로와 동일한 규칙이다.
 * model에는 인페인트 전환이 끝난 실제 실행 모델을 넘겨도 되고, 기본 모델을 넘겨도 된다
 * (마스크가 있으면 여기서 전환한다 — 멱등).
 */
export function buildNaiPayload(opts: NaiGenerateOptions): Record<string, unknown> {
  const def = modelDef(opts.model);
  // V5 Full Medium effort는 별도 증류 모델 id로 보낸다.
  let effectiveModel =
    opts.effort === "medium" && opts.model === "nai-diffusion-5-full"
      ? NAI_V5_FULL_MEDIUM
      : opts.model;
  // 인페인트: 마스크가 있고 아직 인페인트 모델이 아니면 전환한다 (nais3와 동일).
  const hasMask = Boolean(opts.source?.maskBase64);
  if (hasMask && !effectiveModel.includes("inpainting")) {
    effectiveModel = inpaintingModelFor(effectiveModel);
  }
  // NAI 공식: 참조는 High effort가 필요하다. UI에서 참조를 켤 때 이미 High로
  // 전환하지만, 저장된 씬 파라미터 등 낡은 Medium 요청이 들어오면 여기서 High로
  // 바꿔서 보낸다 (참조가 실제로 있을 때만 — 없으면 Medium 그대로).
  // 인페인트 모델 id에는 토글이 없어 전환이 안 일어난다.
  if ((opts.characterReferences ?? []).length > 0) {
    effectiveModel = withHighEffortForReferences(effectiveModel, true);
  }
  const v5 = isV5Model(effectiveModel);
  const medium = isMediumEffortModel(effectiveModel);
  // Medium effort는 steps·sampler·UC 프리셋을 고정하고 사용자 UC를 비우며
  // cfg_rescale 필드 자체를 지운다. 사용자의 High 값은 호출 쪽 state에 그대로 남는다.
  const steps = medium ? MEDIUM_EFFORT_FIXED.steps : opts.steps;
  const sampler = medium ? MEDIUM_EFFORT_FIXED.sampler : opts.sampler;
  const ucPreset: UcPresetIndex = medium
    ? MEDIUM_EFFORT_FIXED.ucPreset
    : (opts.ucPreset ?? 0);
  const qualityToggle = opts.qualityToggle ?? true;
  const userPrompt = removeComments(opts.prompt);
  const userNegative = medium ? "" : removeComments(opts.negativePrompt);
  const transparent = v5 && (opts.transparentBackground ?? false);
  const promptWithQuality = transparent
    ? mergeQualityTags(
        userPrompt ? `${userPrompt}, transparent background` : "transparent background",
        qualityToggle,
      )
    : mergeQualityTags(userPrompt, qualityToggle);
  const negative = v5
    ? mergeUcPresetForModel(userNegative, ucPreset, effectiveModel, userPrompt)
    : mergeUcPreset(userNegative, ucPreset);
  const seed = opts.seed === -1 ? randomSeed() : opts.seed;
  // 캐릭터 프롬프트 (nais3 payload.ts와 동일):
  // 켜져 있고 내용이 있는 것만, 모델별 최대 수까지. 위치 지정은 2명 이상일 때만.
  // 캐릭터 프롬프트도 주석(#)을 제거한다. Medium effort는 캐릭터 UC를 비운다.
  const maxChars = v5 ? 32 : 6;
  const activeChars = (opts.characterPrompts ?? [])
    .map((c) => ({
      ...c,
      prompt: removeComments(c.prompt),
      negativePrompt: medium ? "" : removeComments(c.negativePrompt),
    }))
    .filter((c) => c.enabled && c.prompt.trim())
    .slice(0, maxChars);
  const useCoords = (opts.useCoords ?? false) && activeChars.length >= 2;
  const charCenter = (c: (typeof activeChars)[number]): { x: number; y: number } =>
    useCoords ? (c.center ?? { x: 0.5, y: 0.5 }) : { x: 0.5, y: 0.5 };

  // 레퍼런스 가능 여부 — V5 인페인트는 불가 (Medium + 참조는 위에서 High로 전환된다).
  const refsAllowed = referencesAllowed(effectiveModel, hasMask);
  const refs = opts.characterReferences ?? [];
  if (refs.length > 0 && !refsAllowed) {
    throw new NaiError(
      "config",
      hasMask && isV5Model(effectiveModel)
        ? "V5에서는 인페인트와 레퍼런스(Precise Reference)를 함께 쓸 수 없습니다."
        : "이 모델에서는 레퍼런스를 쓸 수 없습니다.",
    );
  }
  // V5 Precise Reference는 generateNaiImage가 파트로 준비한 것만 받는다.
  // 보낼 레퍼런스만 남긴다 — 미지원 모델의 Outfit은 빼고, 강도는 모델 상한으로 자른다.
  // V5 인페인트는 레퍼런스를 보내지 않는다 (nais3 buildGenerateImagePayload와 동일).
  const caps = modelCapabilities(effectiveModel);
  const preparedRefs: NaiPreparedCharRef[] = (
    referencesAllowed(effectiveModel, hasMask) ? refs : []
  ).flatMap((r) => {
    const referenceType = referenceTypeForModel(r.referenceType, effectiveModel);
    if (!referenceType) return [];
    const fidelity = caps.characterReferenceFidelity ? r.fidelity : 1;
    // V5에서 올린 강도(최대 5)가 V4.5(최대 1)로 그대로 가지 않게 모델 상한으로 자른다.
    const strength = clampReferenceStrength(r.strength, effectiveModel);
    return [
      {
        referenceType,
        strength,
        fidelity,
        imageBase64: r.imageBase64,
        cacheSecretKey: r.cacheSecretKey,
        partName: r.partName,
        preferSameOutfit: r.preferSameOutfit,
        v5Strength: r.v5Strength,
      },
    ];
  });
  // 바이브는 V5에서 못 쓴다 (nais3의 silent drop과 동일 — UI 버튼도 막는다).
  const vibes = v5 ? [] : (opts.vibes ?? []);
  for (const v of vibes) {
    if (!v.encodedVibeBase64) {
      throw new NaiError("config", "바이브 인코딩이 안 됐다. 먼저 인코딩해 주세요.");
    }
  }

  const parameters: Record<string, unknown> = {
    width: opts.width,
    height: opts.height,
    scale: opts.scale,
    sampler,
    steps,
    seed,
    n_samples: opts.count,
    ucPreset,
    qualityToggle,
    sm: false,
    sm_dyn: false,
    dynamic_thresholding: false,
    controlnet_strength: 1,
    legacy: false,
    add_original_image: true,
    ...(medium ? {} : { cfg_rescale: opts.cfgRescale ?? 0 }),
    noise_schedule: v5 ? "karras" : (opts.noiseSchedule ?? "karras"),
    params_version: def.paramsVersion,
    image_format: "png",
    ...(opts.source
      ? hasMask
        ? {
            // 인페인트: NativeInfillingRequest + noise. mask는 8px 격자 정렬된 base64.
            noise: opts.source.noise,
            request_type: "NativeInfillingRequest",
            ...(opts.source.imagePartName
              ? { image: opts.source.imagePartName }
              : { image: opts.source.imageBase64 }),
            mask: opts.source.maskBase64,
          }
        : {
            strength: opts.source.strength,
            noise: opts.source.noise,
            extra_noise_seed: Math.max(0, seed - 1),
            color_correct: false,
            ...(opts.source.imagePartName
              ? { image: opts.source.imagePartName }
              : { image: opts.source.imageBase64 }),
          }
      : {}),
  };
  if (v5) {
    parameters.tag_hint_qt = qualityToggle ? QUALITY_PRESET_HINT.standard : QUALITY_PRESET_HINT.none;
    parameters.tag_hint_uc_preset = UC_PRESET_HINT[ucPreset];
    if (transparent) {
      parameters.straight_alpha = true;
      parameters.tag_hint_transparent_background = true;
    }
  } else {
    // Variety+는 V4/V4.5 계열(V3 포함)에만 보낸다. 끄면 null로 보낸다 (nais3와 동일).
    parameters.skip_cfg_above_sigma = varietySigma({
      model: effectiveModel,
      variety: opts.variety ?? false,
      width: opts.width,
      height: opts.height,
    });
  }
  if (def.v4) {
    parameters.v4_prompt = v4PromptBlock(
      promptWithQuality,
      activeChars.map((c) => ({ char_caption: c.prompt, centers: [charCenter(c)] })),
      useCoords,
    );
    parameters.v4_negative_prompt = {
      caption: {
        base_caption: negative,
        char_captions: activeChars.map((c) => ({
          char_caption: c.negativePrompt,
          centers: [charCenter(c)],
        })),
      },
    };
    parameters.use_coords = useCoords;
    parameters.characterPrompts = activeChars.map((c) => ({
      prompt: c.prompt,
      uc: c.negativePrompt,
      center: charCenter(c),
      enabled: true,
    }));
  } else {
    parameters.uc = negative;
  }
  parameters.normalize_reference_strength_multiple = true;
  // 인페인트는 strength를 여기로 (NAIS2: inpaintImg2ImgStrength = userStrength 0.7).
  parameters.inpaintImg2ImgStrength = hasMask ? (opts.source?.strength ?? 1) : 1;
  // 캐릭터 레퍼런스.
  if (preparedRefs.length > 0 && v5) {
    Object.assign(parameters, preciseReferenceParameters(preparedRefs));
  } else if (preparedRefs.length > 0) {
    parameters.director_reference_descriptions = preparedRefs.map((r) => ({
      caption: { base_caption: r.referenceType, char_captions: [] },
      legacy_uc: false,
    }));
    parameters.director_reference_information_extracted = preparedRefs.map(() => 1);
    parameters.director_reference_strength_values = preparedRefs.map((r) => r.strength);
    parameters.director_reference_secondary_strength_values = preparedRefs.map(
      (r) => 1 - r.fidelity,
    );
    if (preparedRefs.some((r) => r.imageBase64)) {
      parameters.director_reference_images = preparedRefs
        .filter((r) => r.imageBase64)
        .map((r) => r.imageBase64);
    }
  }
  // 바이브.
  if (vibes.length > 0) {
    parameters.reference_strength_multiple = vibes.map((v) => v.strength);
    parameters.reference_image_multiple = vibes.map((v) => v.encodedVibeBase64);
  }
  return {
    action: hasMask ? "infill" : opts.source ? "img2img" : "generate",
    input: promptWithQuality,
    model: effectiveModel,
    parameters,
  };
}

/** 생성 결과 파일 이름 (nais3-personal과 같은 모양: 날짜_시간_시드_번호). */
export function naiFilename(seed: number, index: number, now = new Date()): string {
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  const stamp =
    `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_` +
    `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `nai_${stamp}_${seed}_${index}.png`;
}

/** ZIP 응답에서 PNG들을 꺼낸다. PNG 단건 응답이면 그대로 쓴다. */
export function extractPngs(bytes: Uint8Array, contentType: string): Uint8Array[] {
  if (contentType.includes("image/png")) return [bytes];
  const files = unzipSync(bytes, {
    filter: (file) => !file.name.endsWith("/") && /\.png$/i.test(file.name),
  });
  const images = Object.values(files);
  if (images.length === 0) throw new NaiError("empty", "NovelAI 응답에 이미지가 없었다.");
  return images;
}

/**
 * 바이브 인코딩 — POST /ai/encode-vibe, JSON {image, information_extracted, model}.
 * 응답은 인코딩된 바이브 바이너리 그대로 (base64로 돌려준다). 2 Anlas.
 * nais3 prepareVibes와 동일.
 */
export async function encodeNaiVibe(
  apiKey: string,
  imageBase64: string,
  informationExtracted: number,
  model: string,
  timeoutMs = 60000,
): Promise<string> {
  const key = apiKey.trim();
  if (!key) throw new NaiError("config", "NAI API 키(토큰)를 입력해 주세요.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(NAI_ENCODE_VIBE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        image: imageBase64,
        information_extracted: informationExtracted,
        model,
      }),
      signal: controller.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new NaiError("network", "바이브 인코딩 시간이 초과했습니다. 다시 시도해 주세요.");
    }
    throw new NaiError("network", NAI_CORS_GUIDE);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let detail = "";
    try {
      const text = await res.text();
      if (text) detail = text.slice(0, 200);
    } catch {
      // 오류 본문을 못 읽으면 상태만 보여준다.
    }
    throw new NaiError(
      "http",
      `바이브 인코딩 실패 (HTTP ${res.status})${detail ? `: ${detail}` : ""}`,
      res.status,
    );
  }
  return bytesToBase64(new Uint8Array(await res.arrayBuffer()));
}

export interface NaiPreparedRequest {
  body: BodyInit;
  headers: Record<string, string>;
  seed: number;
  effectiveModel: string;
}

/**
 * 생성 요청 준비 — 바이브 인코딩·레퍼런스 준비·마스크 정규화·페이로드·본문까지.
 * generateNaiImage(ZIP)와 generateNaiImageStream(스트리밍)이 공유한다.
 * stream=true면 n_samples를 1로 고정하고 parameters.stream="msgpack"을 붙인다
 * (nais3 payload.ts: 스트리밍 시 stream: "msgpack", n_samples: 1).
 */
export async function prepareNaiRequest(
  opts: NaiGenerateOptions,
  stream: boolean,
): Promise<NaiPreparedRequest> {
  const apiKey = opts.apiKey.trim();
  if (!apiKey) {
    throw new NaiError("config", "NAI API 키(토큰)를 입력해 주세요.");
  }
  if (!opts.prompt.trim()) {
    throw new NaiError("config", "프롬프트를 입력해 주세요.");
  }
  const hasMask = Boolean(opts.source?.maskBase64);
  // 유효 모델 — Effort 적용 후 인페인트 전환 (nais3 main/index.ts와 동일).
  const baseEffModel =
    opts.effort === "medium" && opts.model === "nai-diffusion-5-full"
      ? NAI_V5_FULL_MEDIUM
      : opts.model;
  let effectiveModel =
    hasMask && !baseEffModel.includes("inpainting")
      ? inpaintingModelFor(baseEffModel)
      : baseEffModel;
  // NAI 공식: 참조는 High effort가 필요하다. UI에서 참조를 켤 때 이미 High로
  // 전환하지만, 저장된 씬 파라미터 등 낡은 Medium 요청이 들어오면 여기서 High로
  // 바꿔서 보낸다 (참조가 실제로 있을 때만 — 없으면 Medium 그대로).
  // 인페인트면 참조가 없어 전환이 안 일어난다 (V5 인페인트 + 참조는 아래에서 막는다).
  if ((opts.characterReferences ?? []).length > 0) {
    effectiveModel = withHighEffortForReferences(effectiveModel, true);
  }
  const caps = modelCapabilities(effectiveModel);
  // 바이브는 V5에서 못 쓴다 (UI 버튼도 막지만 여기서도 걸러 Anlas 낭비를 막는다).
  const vibeInputs = caps.vibes ? (opts.vibes ?? []) : [];
  // 레퍼런스 가능 여부 (V5 인페인트는 불가 — Medium + 참조는 위에서 High로 전환된다).
  const refsAllowed = referencesAllowed(effectiveModel, hasMask);
  const refInputs = (opts.characterReferences ?? []).filter(
    // 이 모델이 받지 않는 종류(예: V4.5의 Outfit)는 이미지 처리 없이 건너뛴다 (nais3와 동일).
    (r) => referenceTypeForModel(r.referenceType, effectiveModel) !== null,
  );
  if (refInputs.length > 0 && !refsAllowed) {
    throw new NaiError(
      "config",
      hasMask && isV5Model(effectiveModel)
        ? "V5에서는 인페인트와 레퍼런스(Precise Reference)를 함께 쓸 수 없습니다."
        : "이 모델에서는 레퍼런스를 쓸 수 없습니다.",
    );
  }

  // 바이브 인코딩 — 미인코딩 건만 (2 Anlas씩). 인코딩 모델은 기본 모델이다
  // (nais3와 동일 — 인페인트 전환 전 request.model로 인코딩한다).
  const vibes: { strength: number; encodedVibeBase64: string }[] = [];
  for (let i = 0; i < vibeInputs.length; i++) {
    const v = vibeInputs[i];
    let encoded = v.encodedVibeBase64;
    if (!encoded) {
      if (!v.imageBase64) {
        throw new NaiError("config", "바이브 이미지가 없어 인코딩할 수 없다.");
      }
      encoded = await encodeNaiVibe(apiKey, v.imageBase64, v.informationExtracted ?? 0.7, opts.model);
      opts.onVibeEncoded?.(i, encoded);
    }
    vibes.push({ strength: v.strength, encodedVibeBase64: encoded });
  }

  // 레퍼런스 준비 + multipart 파트 — 전송 직전에 모델별 형식으로 가공한다
  // (nais3 prepareCharRefs와 동일: 저장된 원본을 canvas/bucket으로 맞춘다).
  const parts = new Map<string, Uint8Array<ArrayBuffer>>();
  let preparedRefs: NaiPreparedCharRef[] = [];
  if (refInputs.length > 0) {
    const refMode = modelCapabilities(effectiveModel).characterReferenceImages;
    if (isV5Model(effectiveModel)) {
      // V5 Precise Reference — 이미지는 multipart 파트로, payload에는 SHA-256 키와 파트 이름만.
      // 캐시 키는 보내는 PNG(가공된 것)의 SHA-256이다.
      preparedRefs = await Promise.all(
        refInputs.map(async (r, index) => {
          if (!r.imageBase64) {
            throw new NaiError("config", "레퍼런스 이미지가 없다.");
          }
          const processed = await processCharRefImage(r.imageBase64, refMode);
          const bytes = base64ToBytes(processed);
          const partName = preciseReferencePartName(index);
          parts.set(partName, bytes);
          return {
            referenceType: r.referenceType,
            strength: r.strength,
            fidelity: r.fidelity,
            preferSameOutfit: r.preferSameOutfit,
            v5Strength: r.v5Strength,
            cacheSecretKey: await sha256Hex(bytes),
            partName,
          };
        }),
      );
    } else {
      preparedRefs = await Promise.all(
        refInputs.map(async (r) => ({
          referenceType: r.referenceType,
          strength: r.strength,
          fidelity: r.fidelity,
          imageBase64: r.imageBase64
            ? await processCharRefImage(r.imageBase64, refMode)
            : undefined,
          preferSameOutfit: r.preferSameOutfit,
          v5Strength: r.v5Strength,
        })),
      );
    }
  }

  // 마스크 정규화 (8px 격자 정렬).
  let source: (NaiSourceInput & { imagePartName?: string }) | null = opts.source ?? null;
  if (source?.maskBase64) {
    const normalized = await normalizeInpaintMask(source.maskBase64, opts.width, opts.height);
    source = { ...source, maskBase64: normalized };
  }

  // V5 레퍼런스가 있으면 요청 전체를 multipart로 보낸다 (nais3 게이트웨이와 동일).
  // i2i 원본 이미지도 파트로 옮긴다. 마스크는 base64 그대로 JSON에 둔다.
  const multipart = isV5Model(effectiveModel) && preparedRefs.length > 0;
  if (multipart && source) {
    parts.set("image", base64ToBytes(source.imageBase64));
    source = { ...source, imagePartName: "image" };
  }

  const payload = buildNaiPayload({
    ...opts,
    model: effectiveModel as NaiModelId,
    vibes,
    characterReferences: preparedRefs,
    source,
  });
  const seed = (payload.parameters as Record<string, unknown>).seed as number;
  if (stream) {
    // 스트리밍은 장당 1장씩, msgpack 프레임을 달라고 한다 (nais3와 동일).
    (payload.parameters as Record<string, unknown>).stream = "msgpack";
    (payload.parameters as Record<string, unknown>).n_samples = 1;
  }
  const payloadJson = JSON.stringify(payload);
  let body: BodyInit = payloadJson;
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` };
  if (multipart) {
    // 웹 UI와 같은 모양: "request"(filename blob, JSON) + 이름 붙은 PNG 파트들.
    // Content-Type은 fetch가 boundary와 함께 정한다.
    const form = new FormData();
    form.append("request", new Blob([payloadJson], { type: "application/json" }), "blob");
    for (const [name, bytes] of parts) {
      form.append(name, new Blob([bytes as BlobPart], { type: "image/png" }), name);
    }
    body = form;
  } else {
    headers["Content-Type"] = "application/json";
  }
  return { body, headers, seed, effectiveModel };
}

export async function generateNaiImage(opts: NaiGenerateOptions): Promise<NaiGeneratedImage[]> {
  const { body, headers, seed } = await prepareNaiRequest(opts, false);

  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 180000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(NAI_GENERATE_URL, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new NaiError("network", "요청 시간이 초과했습니다 (180초). 다시 시도해 주세요.");
    }
    // TypeError: 네트워크 실패 / CORS 차단 (브라우저가 막은 경우).
    throw new NaiError("network", NAI_CORS_GUIDE);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    let detail = "";
    try {
      const text = await res.text();
      if (text) detail = text.slice(0, 300);
    } catch {
      // 오류 본문을 못 읽으면 상태만 보여준다.
    }
    throw new NaiError(
      "http",
      `NovelAI 오류 (HTTP ${res.status})${detail ? `: ${detail}` : ". 토큰과 모델명을 확인해 주세요."}`,
      res.status,
      parseRetryAfterMs(res),
    );
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  const contentType = res.headers.get("content-type") ?? "";
  const pngs = extractPngs(bytes, contentType);
  const out: NaiGeneratedImage[] = [];
  for (let i = 0; i < pngs.length; i++) {
    const blob = new Blob([pngs[i] as BlobPart], { type: "image/png" });
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new NaiError("empty", "결과 이미지를 읽지 못했다."));
      reader.readAsDataURL(blob);
    });
    // 여러 장이면 시드가 1씩 늘어난다.
    out.push({ blob, dataUrl, filename: naiFilename(seed + i, i), seed: seed + i });
  }
  return out;
}

// ---------------------------------------------------------------------------
// NAI API 키 저장 (브라우저 로컬만 — 서버로 보내지 않는다).
// 개인 AI 연결과 같은 세 가지 방식이다.
// ---------------------------------------------------------------------------

const NAI_KEY_STORAGE_KEY = "canvas-atelier-nai-key";

/** 이번 실행 메모리에서만 쓰는 키 ("매번 입력" 방식). 새로고침하면 사라진다. */
let memoryKey = "";

function safeGet(storage: Storage | undefined, key: string): string | null {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // 저장 실패 시 무시한다 (프라이빗 모드 등).
  }
}

function safeRemove(storage: Storage | undefined, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // 무시한다.
  }
}

export interface StoredNaiKey {
  key: string;
  mode: KeyStorageMode;
}

/** 저장된 키를 읽는다. localStorage(브라우저에 저장) → sessionStorage(이번 세션만) 순이다. */
export function loadStoredNaiKey(): StoredNaiKey | null {
  const fromBrowser =
    typeof localStorage !== "undefined" ? safeGet(localStorage, NAI_KEY_STORAGE_KEY) : null;
  if (fromBrowser) return { key: fromBrowser, mode: "browser" };
  const fromSession =
    typeof sessionStorage !== "undefined" ? safeGet(sessionStorage, NAI_KEY_STORAGE_KEY) : null;
  if (fromSession) return { key: fromSession, mode: "session" };
  return null;
}

/**
 * 키를 저장한다. "매번 입력"이면 어디에도 저장하지 않고 메모리에서만 쓴다.
 * 빈 키를 저장하면 저장된 키를 지운다.
 */
export function saveNaiKey(key: string, mode: KeyStorageMode): void {
  safeRemove(typeof localStorage !== "undefined" ? localStorage : undefined, NAI_KEY_STORAGE_KEY);
  safeRemove(
    typeof sessionStorage !== "undefined" ? sessionStorage : undefined,
    NAI_KEY_STORAGE_KEY,
  );
  memoryKey = "";
  const trimmed = key.trim();
  if (!trimmed) return;
  memoryKey = trimmed;
  if (mode === "browser") {
    safeSet(typeof localStorage !== "undefined" ? localStorage : undefined, NAI_KEY_STORAGE_KEY, trimmed);
  } else if (mode === "session") {
    safeSet(
      typeof sessionStorage !== "undefined" ? sessionStorage : undefined,
      NAI_KEY_STORAGE_KEY,
      trimmed,
    );
  }
  // mode === "none": 메모리에서만 쓴다.
}

export function clearNaiKey(): void {
  saveNaiKey("", "none");
}

/** 지금 쓸 수 있는 키 (메모리 → 저장된 키 순). 키 값 자체는 반환만 하고 로그에 찍지 않는다. */
export function getActiveNaiKey(): string {
  if (memoryKey) return memoryKey;
  return loadStoredNaiKey()?.key ?? "";
}

/** 화면에 보여줄 키 가림 표시. 끝 4글자만 보인다. */
export function maskNaiKey(key: string): string {
  if (!key) return "(키 없음)";
  if (key.length <= 4) return "••••";
  return `••••••••${key.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// 시드 잠금 저장 (nais3 generation-store와 동일: localStorage 'seed_locked').
// ---------------------------------------------------------------------------

const NAI_SEED_LOCKED_KEY = "canvas-atelier-nai-seed-locked";

export function loadSeedLocked(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(NAI_SEED_LOCKED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSeedLocked(locked: boolean): void {
  safeSet(
    typeof localStorage !== "undefined" ? localStorage : undefined,
    NAI_SEED_LOCKED_KEY,
    locked ? "1" : "0",
  );
}
