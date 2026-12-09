// 무료 배경 제거 — 공개 Hugging Face Space(BRIA RMBG 2.0)에 이미지를 보내 배경을 지운다.
// Anlas는 쓰지 않지만 인터넷이 필요하고, 이미지가 제3자 Space로 전송된다.
// nais3-personal의 무료 배경 제거와 동일:
// - Electron 경로(src/main/images/background-removal.ts): @gradio/client(WebSocket 기반) +
//   sharp(업로드 전 정리·결과 PNG 변환). 1순위 BRIA RMBG 2.0, 실패·대기 초과 시
//   skytnt/anime-remove-background로 폴백.
// - Worker 라우트(src/gateway/free-bg-removal.ts): Gradio HTTP API를 fetch만으로 직접 호출.
//   Space id·API 이름·출력 선택 순서는 Electron 모듈과 같다 (거기가 기준).
// 이 앱은 백엔드가 없어 6단계 아티스트 태그 분석과 같이 @gradio/client를 브라우저에서
// 직접 쓴다 (Electron 경로와 같은 방식). Worker 라우트는 가져오지 않는다.
// - 첫 사용 동의는 실행 전에 확인한다 (nais3 director-mode.tsx의 확인 다이얼로그 +
//   director_free_bg_consent 설정과 동일 — 여기서는 localStorage에 저장).
// - 전송 전 생성 정보 제거는 두 겹이다. 브라우저가 보낼 때 흰 배경 위로 그려
//   알파 LSB 스텔스 데이터를 지우고 PNG로 다시 인코딩하고 (prepareFreeBgUpload —
//   Electron sharp prepare와 같은 효과), 여기서 PNG 청크를 한 번 더 거른다
//   (stripPngMetadata — tEXt/iTXt/zTXt/eXIf 제거, Worker의 2차 정리와 동일).
// - 동의 문구·진행 문구·실패 문구는 nais3 catalog-ko와 동일하다.
// 서버 저장 없음. 개인 작품 데이터는 들어 있지 않다.

import { breakAlpha } from "./director";

export type FreeBgRemovalSpace = "primary" | "fallback";

/** 무료 배경 제거 진행 상태 — position은 Space 대기열 순번(알 때만) */
export interface FreeBgRemovalProgress {
  space: FreeBgRemovalSpace;
  stage: "connecting" | "queued" | "processing";
  position?: number;
}

/** 무료 배경 제거 시도 하나의 실패 사유 — 모든 Space가 실패하면 시도마다 하나씩 */
export interface FreeBgRemovalAttempt {
  spaceId: string;
  reason: "timeout" | "error";
  message: string;
}

interface SpaceSpec {
  role: FreeBgRemovalSpace;
  id: string;
  endpoint: string;
  /** 엔드포인트의 이미지 파라미터 이름 */
  param: string;
  /** 출력 data에서 결과 이미지 후보를 우선순위대로 */
  pick: (data: unknown[]) => unknown[];
}

/**
 * 무료 배경 제거에 쓰는 Space (nais3 FREE_BG_REMOVAL_SPACES와 같은 순서·같은 선택).
 * - BRIA: 출력 [0] ImageSlider [결과(webp), 원본], [1] 투명 PNG 파일 — 무손실 PNG를 우선
 * - anime: 출력 [0] 마스크(흑백), [1] RGBA 결과 — 마스크를 결과로 쓰지 않게 [1]만
 */
export const FREE_BG_REMOVAL_SPACES: readonly SpaceSpec[] = [
  {
    role: "primary",
    id: "briaai/BRIA-RMBG-2.0",
    endpoint: "/image",
    param: "image",
    pick: (data) => [data[1], Array.isArray(data[0]) ? data[0][0] : undefined],
  },
  {
    role: "fallback",
    id: "skytnt/anime-remove-background",
    endpoint: "/rmbg_fn",
    param: "img",
    pick: (data) => [data[1]],
  },
];

/** 무료 배경 제거에 쓰는 Space 이름 (고유명사 — 번역하지 않음, nais3와 동일) */
export const FREE_BG_SPACE_NAMES: Record<FreeBgRemovalSpace, string> = {
  primary: "BRIA RMBG 2.0",
  fallback: "anime-remove-background",
};

/** 동의 다이얼로그 제목 (nais3 ui.freeBgConsentTitle과 동일) */
export const FREE_BG_CONSENT_TITLE = "이 이미지를 Hugging Face로 보낼까요?";
/** 동의 다이얼로그 본문 (nais3 ui.removeBgFreePrivacyNotice와 동일) */
export const FREE_BG_PRIVACY_NOTICE =
  "이미지가 제3자가 운영하는 공개 Hugging Face Space인 BRIA RMBG 2.0(briaai/BRIA-RMBG-2.0)으로, 실패하면 skytnt/anime-remove-background로 전송됩니다. BRIA RMBG 2.0 모델은 비상업적 용도로만 쓸 수 있는 라이선스(CC BY-NC 4.0)이며, 결과물은 각 Space의 이용 조건을 따릅니다. 공개하고 싶지 않은 이미지에는 쓰지 마세요. Anlas는 들지 않지만 인터넷이 필요하고, 대기열에 따라 시간이 걸릴 수 있습니다.";
/** 동의 다이얼로그 확인 버튼 (nais3 ui.freeBgConsentConfirm과 동일) */
export const FREE_BG_CONSENT_CONFIRM = "업로드하고 배경 제거";
/** 첫 번째 Space를 쓸 수 없어 예비 Space로 다시 시도할 때 (nais3 ui.freeBgUsingFallback과 동일) */
export const FREE_BG_USING_FALLBACK = "첫 번째 Space를 쓸 수 없어 예비 Space로 다시 시도합니다";

/** 무료 배경 제거 동의 저장 키 (nais3 director_free_bg_consent 설정과 같은 역할). */
export const FREE_BG_CONSENT_KEY = "canvas-atelier-director-free-bg-consent";

export function loadFreeBgConsent(): boolean {
  try {
    return localStorage.getItem(FREE_BG_CONSENT_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveFreeBgConsent(): void {
  try {
    localStorage.setItem(FREE_BG_CONSENT_KEY, "1");
  } catch {
    // 저장 실패는 무시한다 — 다음 실행 때 다시 물어본다.
  }
}

/** Space 연결(잠든 Space 깨우기 포함) 제한 — Electron과 같다 */
const CONNECT_TIMEOUT_MS = 45_000;
/** 대기열 + 처리 제한 — 넘으면 작업을 취소하고 다음 Space로 */
const JOB_TIMEOUT_MS = 120_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_RESULT_BYTES = 64 * 1024 * 1024;
const MAX_REDIRECTS = 3;
/** 요청 이미지 한도 — Worker 라우트의 MAX_INPUT_BYTES와 같다 */
const MAX_INPUT_BYTES = 40 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 업로드 전 남겨도 되는 PNG 청크 — 색·표시용만 남기고 텍스트·EXIF 등은 버린다 */
const PNG_KEEP_CHUNKS = new Set([
  "IHDR",
  "PLTE",
  "tRNS",
  "IDAT",
  "IEND",
  "gAMA",
  "cHRM",
  "sRGB",
  "iCCP",
  "bKGD",
  "pHYs",
  "sBIT",
]);

/** 모든 Space가 실패 — 각 시도의 사유를 담는다 (nais3 FreeBgRemovalError와 동일) */
export class FreeBgRemovalError extends Error {
  constructor(readonly attempts: FreeBgRemovalAttempt[]) {
    super(attempts.map((a) => `${a.spaceId}: ${a.message}`).join("; "));
    this.name = "FreeBgRemovalError";
  }
}

class SpaceTimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} timed out after ${Math.round(ms / 1000)}s`);
    this.name = "SpaceTimeoutError";
  }
}

/** gradio 이벤트 중 여기서 쓰는 부분 (nais3 Electron과 동일) */
type SpaceEvent =
  | { type: "data"; data: unknown }
  | {
      type: "status";
      stage: string;
      queue?: boolean;
      position?: number;
      message?: unknown;
      original_msg?: string;
      progress_data?: unknown;
    }
  | { type: string };

interface SpaceJob extends AsyncIterable<SpaceEvent> {
  cancel?: () => Promise<void>;
}

export interface SpaceClient {
  submit: (
    endpoint: string,
    data: Record<string, unknown>,
    eventData?: unknown,
    triggerId?: number | null,
    allEvents?: boolean,
  ) => SpaceJob;
  close?: () => void;
}

export interface FreeBgRemovalOptions {
  onProgress?: (progress: FreeBgRemovalProgress) => void;
  /** 첫 번째 Space가 실패해 예비 Space로 넘어갈 때 (nais3의 폴백 안내와 같은 자리). */
  onFallback?: () => void;
  /** 테스트용 주입 — 기본은 @gradio/client */
  connect?: (spaceId: string) => Promise<SpaceClient>;
  fetch?: typeof fetch;
  timeouts?: { connect?: number; job?: number; download?: number };
  /**
   * Space 출력 → 최종 이미지(예: 투명 PNG 변환). 던지면 그 Space는 실패로 보고 다음 Space로 넘어간다
   * — HTTP 200으로 깨진 이미지나 HTML을 돌려주는 Space도 폴백되게. 기본은 PNG 그대로·webp면 PNG로 변환.
   */
  decode?: (image: Uint8Array) => Promise<Uint8Array>;
  /**
   * 업로드 전 원본 정리 (메타데이터 제거 등). 던지면 Space를 시도하지 않고 그대로 실패한다
   * — 입력 문제는 Space를 바꿔도 해결되지 않는다. 기본은 그대로.
   */
  prepare?: (image: Uint8Array) => Promise<Uint8Array>;
}

/**
 * PNG에서 생성 정보가 들어갈 수 있는 청크를 버린다.
 * NAI PNG의 tEXt/iTXt(프롬프트·시드), zTXt, eXIf를 제거하고 색·표시용 청크와
 * 이미지 본문(IDAT)만 남긴다. PNG가 아니면 던진다 — 다른 형식은
 * 메타데이터를 떼어낼 수 없어, 모르고 보내는 대신 실패한다.
 * (nais3 Worker 라우트의 stripPngMetadata와 동일)
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8 || !PNG_SIGNATURE.every((value, index) => bytes[index] === value))
    throw new Error("Only PNG images are supported");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let total = 8;
  let offset = 8;
  let seenIhdr = false;
  let seenIend = false;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new Error("Image is not a valid PNG");
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const end = offset + 12 + length;
    if (end > bytes.length) throw new Error("Image is not a valid PNG");
    if (!seenIhdr && type !== "IHDR") throw new Error("Image is not a valid PNG");
    seenIhdr = true;
    if (PNG_KEEP_CHUNKS.has(type)) {
      kept.push(bytes.subarray(offset, end));
      total += end - offset;
    }
    if (type === "IEND") {
      seenIend = true;
      break;
    }
    offset = end;
  }
  if (!seenIend) throw new Error("Image is not a valid PNG");
  const result = new Uint8Array(total);
  let at = 0;
  for (const chunk of kept) {
    result.set(chunk, at);
    at += chunk.length;
  }
  return result;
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

/**
 * 업로드 전 원본 정리 — 흰 배경 위로 합쳐 PNG로 다시 인코딩한다.
 * NAI PNG의 tEXt/iTXt(프롬프트·시드)와 알파 채널 LSB의 스텔스 메타데이터가
 * 제3자 Space로 나가지 않게. 캔버스 다시 그리기는 메타데이터 청크를 버리고,
 * 흰색 합성은 투명 픽셀 밑에 숨은 RGB 값이 드러나지 않게 한다
 * (nais3 freeBgImageCodec.prepare의 sharp flatten과 같은 효과).
 * 여기에 PNG 청크 거르기를 한 번 더해 두 겹으로 만든다 (Worker의 2차 정리와 동일).
 */
export async function prepareFreeBgUpload(dataUrl: string): Promise<Uint8Array> {
  const flattened = await breakAlpha(dataUrl, "white");
  const bytes = base64ToBytes(flattened);
  return stripPngMetadata(bytes);
}

/** 이미지 바이트를 투명도를 살린 PNG base64(data: 접두어 없음)로 바꾼다. */
export async function ensurePngBase64(bytes: Uint8Array, mimeHint?: string): Promise<string> {
  const isPng =
    bytes.length >= 8 && PNG_SIGNATURE.every((value, index) => bytes[index] === value);
  if (isPng) return bytesToBase64(bytes);
  // webp 등 다른 형식이 오면 캔버스로 해독해 투명도를 살린 PNG로 통일한다
  // (nais3 freeBgImageCodec.decode의 sharp ensureAlpha().png()와 같은 효과).
  const mime =
    mimeHint ??
    (bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
      ? "image/webp"
      : "image/png");
  const blob = new Blob([new Uint8Array(bytes) as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Space returned an unreadable image"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const out = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("이미지를 만들지 못했다."))),
        "image/png",
      );
    });
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error("이미지를 읽지 못했다."));
      reader.readAsDataURL(out);
    });
    return dataUrl.replace(/^data:[^,]+,/, "");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 모든 Space가 실패했을 때의 안내 (nais3 freeBgRemovalFailureMessage와 동일 문구). */
export function freeBgRemovalFailureMessage(attempts: readonly FreeBgRemovalAttempt[]): string {
  const detail = attempts
    .map(
      (a) =>
        `${a.spaceId}: ${a.reason === "timeout" ? "응답 시간 초과 (대기열 혼잡)" : a.message.slice(0, 120)}`,
    )
    .join("; ");
  return `무료 배경 제거에 실패했습니다. 잠시 후 다시 시도하거나 NovelAI 배경 제거를 사용하세요. (${detail})`;
}

/** 무료 배경 제거 진행 문구 — gradio 대기열 순번은 0부터라 +1 해서 보여 준다 (nais3와 동일). */
export function freeBgProgressLabel(p: FreeBgRemovalProgress): string {
  const name = FREE_BG_SPACE_NAMES[p.space];
  if (p.stage === "connecting") return `${name}에 연결하는 중…`;
  if (p.stage === "queued")
    return p.position != null
      ? `${name} 대기열에서 기다리는 중… (${p.position + 1}번째)`
      : `${name} 대기열에서 기다리는 중…`;
  return `${name}에서 배경을 지우는 중…`;
}

/**
 * 무료 배경 제거 실행 — 결과 PNG base64(data: 접두어 없음)와 쓴 Space id를 돌려준다.
 * 1순위 BRIA가 실패·대기 초과하면 anime-remove-background로 폴백한다.
 * (nais3 Electron의 removeBackgroundFree와 동일 — @gradio/client 직접 호출)
 */
export async function removeBackgroundFree(
  image: Uint8Array,
  options: FreeBgRemovalOptions = {},
): Promise<{ base64: string; spaceId: string }> {
  if (image.length === 0) throw new Error("No image provided");
  if (image.length > MAX_INPUT_BYTES) throw new Error("Image is too large");
  const upload = options.prepare ? await options.prepare(image) : image;
  const attempts: FreeBgRemovalAttempt[] = [];
  for (const spec of FREE_BG_REMOVAL_SPACES) {
    try {
      const result = await runSpace(spec, upload, options);
      return { base64: result, spaceId: spec.id };
    } catch (e) {
      attempts.push({
        spaceId: spec.id,
        reason: e instanceof SpaceTimeoutError ? "timeout" : "error",
        message: e instanceof Error ? e.message : String(e),
      });
      if (spec.role === "primary") options.onFallback?.();
    }
  }
  throw new FreeBgRemovalError(attempts);
}

async function defaultConnect(spaceId: string): Promise<SpaceClient> {
  const { Client } = await import("@gradio/client");
  // gradio Client는 SpaceClient와 구조적으로 같다 (submit/close, 이벤트 스트림) — 캐스트 없이 반환한다
  return Client.connect(spaceId);
}

async function runSpace(
  spec: SpaceSpec,
  image: Uint8Array,
  options: FreeBgRemovalOptions,
): Promise<string> {
  const report = (stage: FreeBgRemovalProgress["stage"], position?: number): void =>
    options.onProgress?.({ space: spec.role, stage, ...(position != null ? { position } : {}) });
  const connectMs = options.timeouts?.connect ?? CONNECT_TIMEOUT_MS;
  const jobMs = options.timeouts?.job ?? JOB_TIMEOUT_MS;

  report("connecting");
  const connecting = (options.connect ?? defaultConnect)(spec.id);
  // 제한 시간 뒤에 늦게 붙은 연결은 바로 닫는다
  const client = await withTimeout(connecting, connectMs, "Connection", () => {
    void connecting.then(
      (late) => late.close?.(),
      () => {},
    );
  });
  try {
    // all_events=true — 대기열 순번·오류 상태도 받아서 진행 표시와 실패 판정에 쓴다
    const job = client.submit(
      spec.endpoint,
      { [spec.param]: new Blob([new Uint8Array(image) as BlobPart], { type: "image/png" }) },
      undefined,
      undefined,
      true,
    );
    const data = await withTimeout(collectData(job, report), jobMs, "Queue", () => {
      void job.cancel?.().catch(() => {});
    });
    const output = spec.pick(Array.isArray(data) ? data : []).find((c) => c != null);
    if (output == null) throw new Error("Space returned no image");
    const downloaded = await downloadOutput(output, options);
    const decode = options.decode ?? defaultDecode;
    try {
      const decoded = await decode(downloaded);
      return await ensurePngBase64(decoded);
    } catch (e) {
      throw new Error(
        `Space returned an unreadable image (${e instanceof Error ? e.message : e})`,
      );
    }
  } finally {
    try {
      client.close?.();
    } catch {
      // 이미 끊긴 연결
    }
  }
}

/** 기본 decode — 그대로 돌려준다 (ensurePngBase64가 형식을 통일한다). */
async function defaultDecode(image: Uint8Array): Promise<Uint8Array> {
  return image;
}

/** 이벤트 스트림에서 결과 data를 받을 때까지 진행 상태를 알린다 (nais3 Electron과 동일). */
async function collectData(
  job: SpaceJob,
  report: (stage: FreeBgRemovalProgress["stage"], position?: number) => void,
): Promise<unknown> {
  let result: unknown = undefined;
  let gotData = false;
  for await (const event of job) {
    if (event.type === "data" && "data" in event) {
      result = event.data;
      gotData = true;
      continue;
    }
    if (event.type !== "status" || !("stage" in event)) continue;
    if (event.stage === "error") {
      const msg = event.message;
      throw new Error(
        typeof msg === "string" && msg
          ? msg
          : msg
            ? JSON.stringify(msg)
            : "The Space reported an error",
      );
    }
    if (event.stage === "complete") {
      if (gotData) return result;
      continue;
    }
    // gradio는 처리 시작(process_starts)·진행률(progress)도 stage 'pending'으로 보낸다
    const started = event.original_msg === "process_starts" || event.progress_data != null;
    if (started || event.stage === "generating" || event.stage === "streaming")
      report("processing");
    else if (event.stage === "pending" && event.queue) report("queued", event.position);
  }
  if (gotData) return result;
  throw new Error("Space closed the connection without a result");
}

/** gradio 출력(FileData·URL·data URL) → 이미지 바이트. Space 호스트에서만 내려받는다 */
async function downloadOutput(output: unknown, options: FreeBgRemovalOptions): Promise<Uint8Array> {
  const ref =
    typeof output === "string"
      ? output
      : output &&
          typeof output === "object" &&
          typeof (output as { url?: unknown }).url === "string"
        ? (output as { url: string }).url
        : null;
  if (!ref) throw new Error("Unexpected Space output format");

  const dataUrl = /^data:image\/[\w.+-]+;base64,(.*)$/s.exec(ref);
  if (dataUrl) {
    // 디코딩 전에 크기부터 — base64 4글자 = 3바이트
    if (Math.floor((dataUrl[1].length * 3) / 4) > MAX_RESULT_BYTES) throw oversized();
    const buf = base64ToBytes(dataUrl[1]);
    if (buf.length === 0) throw new Error("Space returned an empty image");
    return buf;
  }

  let url: URL;
  try {
    url = new URL(ref);
  } catch {
    throw new Error("Unexpected Space output URL");
  }

  const downloadMs = options.timeouts?.download ?? DOWNLOAD_TIMEOUT_MS;
  const signal = AbortSignal.timeout(downloadMs);
  try {
    // 리다이렉트는 직접 따라가며 매 단계 호스트를 확인한다 — 허용 호스트를 거쳐 다른 곳으로 새지 않게
    for (let hop = 0; ; hop++) {
      if (!isHuggingFaceHost(url)) throw new Error(`Refusing to download from ${url.host}`);
      const response = await (options.fetch ?? fetch)(url, { signal, redirect: "manual" });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location || hop >= MAX_REDIRECTS) throw new Error("Too many redirects");
        url = new URL(location, url);
        continue;
      }
      if (!response.ok) throw new Error(`Result download failed (${response.status})`);
      const buf = await readCapped(response);
      if (buf.length === 0) throw new Error("Space returned an empty image");
      return buf;
    }
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
      throw new SpaceTimeoutError("Download", downloadMs);
    throw e;
  }
}

function oversized(): Error {
  return new Error("Space returned an oversized image");
}

/** 응답 본문을 받으면서 크기를 센다 — 다 받은 뒤 검사하면 큰 응답이 이미 메모리를 차지한다 */
async function readCapped(response: Response): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_RESULT_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw oversized();
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESULT_BYTES) {
      await reader.cancel().catch(() => {});
      throw oversized();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

function isHuggingFaceHost(url: URL): boolean {
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return host.endsWith(".hf.space") || host === "huggingface.co" || host.endsWith(".huggingface.co");
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  what: string,
  onTimeout?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new SpaceTimeoutError(what, ms));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
