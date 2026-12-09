// Director AI 도구 — NAI augment-image / upscale 직접 호출.
// nais3-personal의 디렉터 모드(src/renderer/src/components/director-mode.tsx) AI 그룹 +
// gateway(src/gateway/nai-core.ts) 'director'/'upscale' 라우트와 동일.
// 서버 저장 없음. 개인 작품 데이터는 들어 있지 않다.
//
// 확인된 사실 (nais3 코드 + NovelAI OpenAPI 스키마에서 직접 확인):
// - augment-image: POST https://image.novelai.net/ai/augment-image,
//   JSON {req_type, image, width, height, prompt?, defry?}, 응답 201 ZIP.
//   req_type 7개: bg-removal, lineart, sketch, colorize, emotion, declutter,
//   declutter-keep-bubbles. colorize는 prompt(선택) + defry(0~5),
//   emotion은 prompt를 `${감정};;${추가 프롬프트}`로 합치고 defry(0~5).
// - upscale: POST https://image.novelai.net/ai/upscale, multipart FormData.
//   image 파트(PNG 파일) + request 파트(JSON {image: "image",
//   model: "nai-diffusion-5-curated", declared_blur_sigma: 0}).
//   고정 2배 (scale 파라미터 없음), 응답 ZIP (裸 PNG일 수도 있음).
// - 비용 (nais3 src/shared/anlas.ts 그대로):
//   업스케일은 입력 크기·구독 등급과 무관하게 고정 1 Anlas.
//   augment는 입력을 1MP 이상(최대 3MP)으로 정규화한 뒤 28-step 이미지 비용 계산.
//   일반 툴은 Opus 무료 조건 적용, 배경 제거는 예외로 `기본 비용 × 3 + 5`.
//   832×1216 실측: 일반 툴 Opus 0 / 비Opus 20, 배경 제거 65 Anlas.
// - 주의: NovelAI는 브라우저 직접 호출(CORS)을 허용하지 않으므로 웹 브라우저에서는
//   막힐 수 있다. 데스크톱 앱(.exe)에서는 Tauri CSP가 image.novelai.net을 허용한다.
//   AI 도구는 이미지를 NovelAI 서버로 보내고 Anlas가 차감된다.

import { extractPngs, NaiError, NAI_CORS_GUIDE } from "./nai";
import { estimateAnlas, UPSCALE_ANLAS_COST } from "./naiAnlas";

export const NAI_AUGMENT_URL = "https://image.novelai.net/ai/augment-image";
export const NAI_UPSCALE_URL = "https://image.novelai.net/ai/upscale";
/** V5 Curated 전용 업스케일러 모델 (2026-08 멀티파트 업스케일 교체 이후 고정값). */
export const NAI_UPSCALE_MODEL = "nai-diffusion-5-curated";

export type DirectorAiMethod =
  | "bg-removal"
  | "lineart"
  | "sketch"
  | "colorize"
  | "emotion"
  | "declutter"
  | "declutter-keep-bubbles";

export type DirectorAiToolId = DirectorAiMethod | "upscale";

export const DIRECTOR_AI_TOOLS: {
  id: DirectorAiToolId;
  label: string;
  desc: string;
}[] = [
  { id: "upscale", label: "업스케일 (V5)", desc: "2배로 키워준다 (고정 1 Anlas)" },
  { id: "bg-removal", label: "배경 제거", desc: "인물만 남기고 배경을 투명하게" },
  { id: "lineart", label: "라인아트", desc: "선화만 추출" },
  { id: "sketch", label: "스케치", desc: "스케치 스타일로 변환" },
  { id: "colorize", label: "컬러라이즈", desc: "선화에 프롬프트대로 색을 입힌다" },
  { id: "emotion", label: "표정 변경", desc: "표정을 바꾼다" },
  { id: "declutter", label: "잡티 제거", desc: "워터마크·잡티를 지운다" },
  { id: "declutter-keep-bubbles", label: "잡티 제거 (말풍선 유지)", desc: "말풍선을 남기고 잡티를 지운다" },
];

/** 표정 변경 감정 목록 (nais3 웹 번들 확정 — 19개). */
export const DIRECTOR_EMOTIONS = [
  "neutral",
  "happy",
  "sad",
  "angry",
  "scared",
  "surprised",
  "shy",
  "disgusted",
  "smug",
  "bored",
  "laughing",
  "irritated",
  "aroused",
  "embarrassed",
  "worried",
  "love",
  "determined",
  "hurt",
  "playful",
] as const;

export type DirectorEmotion = (typeof DIRECTOR_EMOTIONS)[number];

/** augment-image 비용 계산용 해상도 정규화 (nais3 normalizeDirectorDimensions 그대로). */
export function normalizeDirectorDimensions(
  width: number,
  height: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  let w = width;
  let h = height;
  const maxPixels = 3_145_728;
  const minPixels = 1_048_576;
  if (w * h > maxPixels) {
    const ratio = Math.sqrt(maxPixels / (w * h));
    w = Math.floor(w * ratio);
    h = Math.floor(h * ratio);
  }
  if (w * h < minPixels) {
    const ratio = Math.sqrt(minPixels / (w * h));
    w = Math.floor(w * ratio);
    h = Math.floor(h * ratio);
  }
  return { width: w, height: h };
}

/**
 * 디렉터 툴 비용을 계산하는 이미지 비용 입력 — 무료 조건 판정(가드)에도 같은 입력을 쓴다
 * (nais3 directorAugmentEstimateInput과 동일).
 */
export function directorAugmentEstimateInput(
  method: DirectorAiMethod,
  width: number,
  height: number,
  isOpus: boolean,
): { width: number; height: number; steps: number; isOpus: boolean; batchCount: number } {
  const normalized = normalizeDirectorDimensions(width, height);
  return {
    width: normalized.width,
    height: normalized.height,
    steps: 28,
    isOpus: method === "bg-removal" ? false : isOpus,
    batchCount: 1,
  };
}

/**
 * augment-image 디렉터 툴 예상 비용 (nais3 directorAugmentCost 그대로).
 * 일반 툴은 Opus 무료 조건이 적용되지만 배경 제거는 예외이며 `기본 비용 × 3 + 5`다.
 */
export function directorAugmentCost(
  method: DirectorAiMethod,
  width: number,
  height: number,
  isOpus: boolean,
): number {
  const estimate = estimateAnlas(directorAugmentEstimateInput(method, width, height, isOpus));
  return method === "bg-removal" ? estimate.perImage * 3 + 5 : estimate.generation;
}

export { UPSCALE_ANLAS_COST };

export interface DirectorAugmentOptions {
  /** colorize의 안내 프롬프트 (없으면 보내지 않는다). */
  prompt?: string;
  /** colorize/emotion의 defry (0~5, 없으면 보내지 않는다). */
  defry?: number;
}

export interface DirectorRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** augment-image 요청 조립 (nais3 gateway 'director' 라우트와 동일). */
export function buildAugmentRequest(
  token: string,
  method: DirectorAiMethod,
  imageBase64: string,
  width: number,
  height: number,
  opts: DirectorAugmentOptions = {},
): DirectorRequest {
  const requestBody: Record<string, unknown> = {
    req_type: method,
    image: imageBase64.replace(/^data:[^,]+,/, ""),
    width,
    height,
  };
  if (opts.prompt !== undefined) requestBody.prompt = opts.prompt;
  if (opts.defry !== undefined) requestBody.defry = opts.defry;
  return {
    url: NAI_AUGMENT_URL,
    headers: {
      Authorization: `Bearer ${token.trim()}`,
      "Content-Type": "application/json",
      "x-correlation-id": Math.random().toString(36).slice(2, 8),
    },
    body: JSON.stringify(requestBody),
  };
}

export interface DirectorUpscaleRequest {
  url: string;
  headers: Record<string, string>;
  form: FormData;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/^data:[^,]+,/, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** upscale 요청 조립 (nais3 gateway 'upscale' 라우트와 동일). */
export function buildUpscaleRequest(token: string, imageBase64: string): DirectorUpscaleRequest {
  const form = new FormData();
  form.append(
    "image",
    new Blob([base64ToBytes(imageBase64) as BlobPart], { type: "image/png" }),
  );
  form.append(
    "request",
    new Blob(
      [JSON.stringify({ image: "image", model: NAI_UPSCALE_MODEL, declared_blur_sigma: 0 })],
      { type: "application/json" },
    ),
  );
  return {
    url: NAI_UPSCALE_URL,
    headers: {
      Authorization: `Bearer ${token.trim()}`,
      "x-correlation-id": Math.random().toString(36).slice(2, 8),
      "x-initiated-at": new Date().toISOString(),
    },
    form,
  };
}

async function fetchImageResult(res: Response): Promise<string> {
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
      `NovelAI 오류 (HTTP ${res.status})${detail ? `: ${detail}` : ". 토큰을 확인해 주세요."}`,
      res.status,
    );
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const contentType = res.headers.get("content-type") ?? "";
  const pngs = extractPngs(bytes, contentType);
  return bytesToBase64(pngs[0]);
}

function withTimeout(timeoutMs: number): { controller: AbortController; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return { controller, done: () => clearTimeout(timer) };
}

/**
 * augment-image 디렉터 툴 실행 — 결과 PNG base64(data: 접두어 없음)를 돌려준다.
 * colorize는 prompt + defry, emotion은 `${감정};;${추가 프롬프트}` + defry를
 * 호출하는 쪽에서 만들어 넘긴다 (nais3 director-mode.tsx와 동일).
 */
export async function runDirectorAugment(
  token: string,
  method: DirectorAiMethod,
  imageBase64: string,
  width: number,
  height: number,
  opts: DirectorAugmentOptions = {},
  timeoutMs = 180000,
): Promise<string> {
  const key = token.trim();
  if (!key) throw new NaiError("config", "NAI API 키(토큰)를 입력해 주세요.");
  const req = buildAugmentRequest(key, method, imageBase64, width, height, opts);
  const { controller, done } = withTimeout(timeoutMs);
  try {
    const res = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: req.body,
      signal: controller.signal,
    });
    return await fetchImageResult(res);
  } catch (e) {
    if (e instanceof NaiError) throw e;
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new NaiError("network", "요청 시간이 초과했습니다 (180초). 다시 시도해 주세요.");
    }
    // TypeError: 네트워크 실패 / CORS 차단 (브라우저가 막은 경우).
    throw new NaiError("network", NAI_CORS_GUIDE);
  } finally {
    done();
  }
}

/** V5 업스케일 실행 — 결과 PNG base64(data: 접두어 없음)를 돌려준다. 고정 2배, 1 Anlas. */
export async function upscaleNaiImage(
  token: string,
  imageBase64: string,
  timeoutMs = 180000,
): Promise<string> {
  const key = token.trim();
  if (!key) throw new NaiError("config", "NAI API 키(토큰)를 입력해 주세요.");
  const req = buildUpscaleRequest(key, imageBase64);
  const { controller, done } = withTimeout(timeoutMs);
  try {
    const res = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: req.form,
      signal: controller.signal,
    });
    return await fetchImageResult(res);
  } catch (e) {
    if (e instanceof NaiError) throw e;
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new NaiError("network", "요청 시간이 초과했습니다 (180초). 다시 시도해 주세요.");
    }
    throw new NaiError("network", NAI_CORS_GUIDE);
  } finally {
    done();
  }
}
