// NAI 스트리밍 생성 — generate-image-stream.
// nais3-personal src/main/nai/stream.ts + src/main/nai/client.ts(generateImageStream)를
// 브라우저 환경으로 이식했다. Worker 백엔드는 쓰지 않고 직접 fetch한다.
//
// 포맷: [4바이트 길이(빅엔디언)][msgpack 메시지] 반복.
// 이벤트: intermediate(step_ix, image) → 진행 미리보기, final(image) → 완성본.
// 요청은 generate-image와 같은 JSON 페이로드 + parameters.stream="msgpack",
// 헤더 Accept: application/x-msgpack, n_samples=1 (prepareNaiRequest가 처리한다).
// 타임아웃은 두지 않는다 (nais3와 동일 — 취소는 AbortSignal로 한다).

import { decode as msgpackDecode } from "@msgpack/msgpack";
import {
  NAI_CORS_GUIDE,
  NAI_GENERATE_STREAM_URL,
  NaiError,
  naiFilename,
  parseRetryAfterMs,
  prepareNaiRequest,
  type NaiGenerateOptions,
  type NaiGeneratedImage,
} from "./nai";

export interface NaiStreamHandlers {
  /** 중간 프레임이 올 때마다. stepIx는 서버가 준 스텝 번호, preview는 PNG 바이트(없을 수 있음). */
  onProgress?: (stepIx: number, previewPng?: Uint8Array) => void;
  /** 이 생성의 취소 신호. */
  signal?: AbortSignal;
}

/**
 * generate-image-stream 응답 파서.
 * (nais3 src/main/nai/stream.ts readImageStream과 동일 — Buffer 대신 Uint8Array.)
 */
export async function readNaiImageStream(
  body: ReadableStream<Uint8Array>,
  handlers: NaiStreamHandlers = {},
): Promise<Uint8Array> {
  const reader = body.getReader();
  let buffer = new Uint8Array(0);
  let finalImage: Uint8Array | null = null;
  let apiError: string | null = null;

  try {
    while (true) {
      if (handlers.signal?.aborted) {
        await reader.cancel();
        throw new DOMException("Aborted", "AbortError");
      }
      const { done, value } = await reader.read();
      if (value) {
        const merged = new Uint8Array(buffer.length + value.length);
        merged.set(buffer);
        merged.set(value, buffer.length);
        buffer = merged;

        while (buffer.length >= 4) {
          const length =
            (buffer[0] << 24) | (buffer[1] << 16) | (buffer[2] << 8) | buffer[3];
          if (length <= 0 || length > 50_000_000) {
            throw new NaiError("http", `스트림 메시지 길이가 이상하다 (${length}).`);
          }
          if (buffer.length < 4 + length) break;

          const message = buffer.slice(4, 4 + length);
          buffer = buffer.slice(4 + length);

          const decoded = msgpackDecode(message) as Record<string, unknown>;
          const eventType = decoded.event_type ?? decoded.event;

          if (decoded.error || decoded.message) {
            apiError = String(decoded.error ?? decoded.message);
            await reader.cancel();
            throw new NaiError("http", `NovelAI 스트림 오류: ${apiError}`);
          }

          const image = decoded.image;
          if (eventType === "intermediate" && typeof decoded.step_ix === "number") {
            handlers.onProgress?.(
              decoded.step_ix,
              image instanceof Uint8Array ? image : undefined,
            );
          } else if (eventType === "final" && image instanceof Uint8Array) {
            finalImage = image;
          }
        }
      }
      if (done) break;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // 이미 해제됨
    }
  }

  if (!finalImage) {
    throw new NaiError("http", apiError ?? "스트림에서 완성 이미지를 받지 못했다.");
  }
  return finalImage;
}

function pngBytesToGeneratedImage(bytes: Uint8Array, seed: number): NaiGeneratedImage {
  const blob = new Blob([bytes as BlobPart], { type: "image/png" });
  // FileReader 없이 URL.createObjectURL로 data URL을 만든다 — 동기식이라 큐에서 쓰기 좋다.
  // 단, data URL이 필요하면 아래에서 FileReader로 변환한다 (기존 결과 형태와 동일하게).
  return { blob, dataUrl: "", filename: naiFilename(seed, 0), seed };
}

/**
 * 스트리밍으로 1장 생성한다. count는 무시하고 항상 1장이다 (큐가 장마다 호출한다).
 * 진행 프레임이 오면 onProgress로 알린다. 취소는 signal로 한다.
 */
export async function generateNaiImageStream(
  opts: NaiGenerateOptions,
  handlers: NaiStreamHandlers = {},
): Promise<NaiGeneratedImage> {
  const { body, headers, seed } = await prepareNaiRequest(opts, true);
  let res: Response;
  try {
    res = await fetch(NAI_GENERATE_STREAM_URL, {
      method: "POST",
      headers: { ...headers, Accept: "application/x-msgpack" },
      body,
      signal: handlers.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw e;
    }
    // TypeError: 네트워크 실패 / CORS 차단 (브라우저가 막은 경우).
    throw new NaiError("network", NAI_CORS_GUIDE);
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
  if (!res.body) {
    throw new NaiError("http", "스트리밍 응답 본문이 없다.");
  }

  const pngBytes = await readNaiImageStream(res.body, handlers);
  const out = pngBytesToGeneratedImage(pngBytes, seed);
  // 기존 결과 형태와 동일하게 data URL을 채운다.
  out.dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new NaiError("empty", "결과 이미지를 읽지 못했다."));
    reader.readAsDataURL(out.blob);
  });
  return out;
}
