// NAI 이미지 생성 — 브라우저에서 NovelAI API로 직접 fetch한다.
// 별도 Cloudflare/백엔드 없음, 서버 저장 없음. 공용 키도 없다.
// API 키는 내보내기 JSON에 절대 들어가지 않고, 콘솔 로그에도 찍지 않는다.
// 개인 작품 데이터는 들어 있지 않다.
//
// 엔드포인트/요청 형식 (2026-12-08 확인 — nais3-personal의 src/main/nai/endpoints.ts,
// src/main/nai/payload.ts, src/gateway/nai-core.ts를 참고해 직접 호출용으로 다시 썼다):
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

export type NaiModelId =
  | "nai-diffusion-4-5-full"
  | "nai-diffusion-4-5-curated"
  | "nai-diffusion-4-full"
  | "nai-diffusion-5-full"
  | "nai-diffusion-3"
  | "nai-diffusion-furry-3";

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
  { id: "nai-diffusion-3", label: "NAI Diffusion Anime V3", v4: false, paramsVersion: 1 },
  { id: "nai-diffusion-furry-3", label: "NAI Diffusion Furry V3", v4: false, paramsVersion: 1 },
];

export const DEFAULT_NAI_MODEL: NaiModelId = "nai-diffusion-4-5-full";

export const NAI_GENERATE_URL = "https://image.novelai.net/ai/generate-image";

/** NAI 팝업 창이 캔버스 창으로 이미지 노드 태그를 보낼 때 쓰는 postMessage 타입. */
export const NAI_TAGS_MESSAGE = "canvas-atelier-nai-image-tags";

/** 가로/세로 해상도 프리셋 (NAI 권장 크기). */
export const NAI_SIZES: { label: string; width: number; height: number }[] = [
  { label: "세로 832×1216", width: 832, height: 1216 },
  { label: "가로 1216×832", width: 1216, height: 832 },
  { label: "정사각 1024×1024", width: 1024, height: 1024 },
  { label: "세로 512×768", width: 512, height: 768 },
  { label: "가로 768×512", width: 768, height: 512 },
];

export interface NaiGenerateOptions {
  apiKey: string;
  model: NaiModelId;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  steps: number;
  scale: number;
  seed: number;
  sampler: string;
  /** 한 번에 만들 장수 (1~4). */
  count: number;
  /** 밀리초. 기본 180초 (이미지 생성은 오래 걸린다). */
  timeoutMs?: number;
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

  constructor(kind: NaiErrorKind, message: string, status?: number) {
    super(message);
    this.name = "NaiError";
    this.kind = kind;
    this.status = status;
  }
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
  return NAI_MODELS.find((m) => m.id === model) ?? NAI_MODELS[0];
}

/** V4+용 v4_prompt / v4_negative_prompt 블록. */
function v4PromptBlock(text: string): Record<string, unknown> {
  return {
    caption: { base_caption: text, char_captions: [] },
    use_coords: false,
    use_order: true,
  };
}

/** 생성 요청 본문을 만든다 (action/input/model/parameters). */
export function buildNaiPayload(opts: NaiGenerateOptions): Record<string, unknown> {
  const def = modelDef(opts.model);
  const seed = opts.seed === 0 ? Math.floor(Math.random() * 4294967295) : opts.seed;
  const parameters: Record<string, unknown> = {
    width: opts.width,
    height: opts.height,
    scale: opts.scale,
    sampler: opts.sampler,
    steps: opts.steps,
    seed,
    n_samples: opts.count,
    ucPreset: 0,
    qualityToggle: false,
    sm: false,
    sm_dyn: false,
    dynamic_thresholding: false,
    controlnet_strength: 1,
    legacy: false,
    add_original_image: false,
    cfg_rescale: 0,
    noise_schedule: "native",
    params_version: def.paramsVersion,
    image_format: "png",
  };
  if (def.v4) {
    parameters.v4_prompt = v4PromptBlock(opts.prompt);
    parameters.v4_negative_prompt = v4PromptBlock(opts.negativePrompt);
    parameters.characterPrompts = [];
  } else {
    parameters.uc = opts.negativePrompt;
  }
  return {
    action: "generate",
    input: opts.prompt,
    model: opts.model,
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

export async function generateNaiImage(opts: NaiGenerateOptions): Promise<NaiGeneratedImage[]> {
  const apiKey = opts.apiKey.trim();
  if (!apiKey) {
    throw new NaiError("config", "NAI API 키(토큰)를 입력해 주세요.");
  }
  if (!opts.prompt.trim()) {
    throw new NaiError("config", "프롬프트를 입력해 주세요.");
  }
  const payload = buildNaiPayload(opts);
  const seed = (payload.parameters as Record<string, unknown>).seed as number;

  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 180000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(NAI_GENERATE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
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
