// 개인 AI 연결 — 브라우저에서 제공자 API로 직접 fetch한다.
// 별도 Cloudflare/백엔드 없음, 서버 저장 없음.
// API 키는 내보내기 JSON에 절대 들어가지 않고, 콘솔 로그에도 찍지 않는다.
// 개인 작품 데이터는 들어 있지 않다.
//
// 엔드포인트/요청 형식 (2026-12-08 확인):
// - Claude: POST https://api.anthropic.com/v1/messages
//   헤더 x-api-key + anthropic-version, 본문 {model, max_tokens, messages}
// - GPT: POST https://api.openai.com/v1/chat/completions
//   헤더 Authorization: Bearer, 본문 {model, messages}
// - Gemini: POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
//   헤더 x-goog-api-key, 본문 {contents: [{parts: [{text}]}]}
// - 커스텀: OpenAI 호환. baseUrl + /v1/chat/completions 로 GPT와 같은 형식을 보낸다.

export type ProviderId = "claude" | "openai" | "gemini" | "custom";

/** 키 저장 방식. 제공자마다 따로 고른다. */
export type KeyStorageMode = "browser" | "session" | "none";

export const KEY_STORAGE_LABELS: Record<KeyStorageMode, string> = {
  browser: "브라우저에 저장",
  session: "이번 세션만",
  none: "매번 입력 (저장 안 함)",
};

export interface ProviderDef {
  id: ProviderId;
  /** 버튼에 보이는 이름 */
  label: string;
  /** 키 입력칸 안내 */
  keyHint: string;
  defaultModel: string;
  /** 커스텀 제공자처럼 base URL 입력이 필요하면 true */
  needsBaseUrl: boolean;
  /** 브라우저 직접 호출 관련 안내 (있으면 화면에 보여준다) */
  corsNote?: string;
  endpoint: (model: string, baseUrl?: string) => string;
  headers: (apiKey: string) => Record<string, string>;
  body: (model: string, prompt: string) => unknown;
  /** 응답 JSON에서 결과 텍스트를 뽑는다. 없으면 ""이다. */
  parseText: (data: unknown) => string;
}

function joinTextParts(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => {
      if (typeof p === "object" && p !== null && "text" in p) {
        const t = (p as Record<string, unknown>).text;
        return typeof t === "string" ? t : "";
      }
      return "";
    })
    .join("");
}

function asRecord(data: unknown): Record<string, unknown> | null {
  if (typeof data === "object" && data !== null) return data as Record<string, unknown>;
  return null;
}

/** 커스텀 base URL을 /v1/chat/completions 엔드포인트로 만든다. */
export function customEndpoint(baseUrl: string): string {
  const base = (baseUrl || "").trim().replace(/\/+$/, "");
  if (!base) return "";
  if (base.endsWith("/chat/completions")) return base;
  if (base.endsWith("/v1")) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  claude: {
    id: "claude",
    label: "Claude",
    keyHint: "Anthropic API 키 (sk-ant-...)",
    defaultModel: "claude-sonnet-4-5",
    needsBaseUrl: false,
    corsNote:
      "Anthropic은 브라우저 직접 호출에 anthropic-dangerous-direct-browser-access 헤더가 필요해서, 이 앱은 그 헤더를 넣어 호출한다.",
    endpoint: () => "https://api.anthropic.com/v1/messages",
    headers: (apiKey) => ({
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    }),
    body: (model, prompt) => ({
      model,
      max_tokens: 4096,
      messages: [{ role: "user", content: prompt }],
    }),
    parseText: (data) => {
      const rec = asRecord(data);
      if (!rec) return "";
      return joinTextParts(rec.content);
    },
  },
  openai: {
    id: "openai",
    label: "GPT",
    keyHint: "OpenAI API 키 (sk-...)",
    defaultModel: "gpt-4o-mini",
    needsBaseUrl: false,
    corsNote:
      "OpenAI는 브라우저 직접 호출이 막힐 수 있다. 막히면 아래 CORS 안내가 뜬다.",
    endpoint: () => "https://api.openai.com/v1/chat/completions",
    headers: (apiKey) => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    }),
    body: (model, prompt) => ({
      model,
      messages: [{ role: "user", content: prompt }],
    }),
    parseText: (data) => {
      const rec = asRecord(data);
      if (!rec) return "";
      const choices = rec.choices;
      if (!Array.isArray(choices) || choices.length === 0) return "";
      const message = asRecord(choices[0])?.message;
      const content = asRecord(message)?.content;
      return typeof content === "string" ? content : "";
    },
  },
  gemini: {
    id: "gemini",
    label: "Gemini",
    keyHint: "Google AI Studio API 키 (AIza...)",
    defaultModel: "gemini-2.5-flash",
    needsBaseUrl: false,
    endpoint: (model) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    headers: (apiKey) => ({
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    }),
    body: (_model, prompt) => ({
      contents: [{ parts: [{ text: prompt }] }],
    }),
    parseText: (data) => {
      const rec = asRecord(data);
      if (!rec) return "";
      const candidates = rec.candidates;
      if (!Array.isArray(candidates) || candidates.length === 0) return "";
      const content = asRecord(candidates[0])?.content;
      return joinTextParts(asRecord(content)?.parts);
    },
  },
  custom: {
    id: "custom",
    label: "커스텀 API",
    keyHint: "커스텀 제공자 API 키",
    defaultModel: "",
    needsBaseUrl: true,
    corsNote:
      "OpenAI 호환 형식({baseUrl}/v1/chat/completions, Authorization: Bearer)으로 보낸다. 제공자 쪽 CORS 설정에 따라 브라우저 직접 호출이 막힐 수 있다.",
    endpoint: (_model, baseUrl) => customEndpoint(baseUrl ?? ""),
    headers: (apiKey) => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    }),
    body: (model, prompt) => ({
      model,
      messages: [{ role: "user", content: prompt }],
    }),
    parseText: (data) => {
      const rec = asRecord(data);
      if (!rec) return "";
      const choices = rec.choices;
      if (!Array.isArray(choices) || choices.length === 0) return "";
      const message = asRecord(choices[0])?.message;
      const content = asRecord(message)?.content;
      return typeof content === "string" ? content : "";
    },
  },
};

export const PROVIDER_LIST: ProviderDef[] = [
  PROVIDERS.claude,
  PROVIDERS.openai,
  PROVIDERS.gemini,
  PROVIDERS.custom,
];

// ---------------------------------------------------------------------------
// API 키 저장 (브라우저 로컬만 — 서버로 보내지 않는다)
// ---------------------------------------------------------------------------

const KEY_PREFIX = "canvas-atelier-ai-key-";

/** 이번 실행 메모리에서만 쓰는 키 ("매번 입력" 방식). 새로고침하면 사라진다. */
const memoryKeys = new Map<ProviderId, string>();

function storageKey(providerId: ProviderId): string {
  return `${KEY_PREFIX}${providerId}`;
}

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

export interface StoredKey {
  key: string;
  mode: KeyStorageMode;
}

/** 저장된 키를 읽는다. localStorage(브라우저에 저장) → sessionStorage(이번 세션만) 순이다. */
export function loadStoredKey(providerId: ProviderId): StoredKey | null {
  const key = storageKey(providerId);
  const fromBrowser =
    typeof localStorage !== "undefined" ? safeGet(localStorage, key) : null;
  if (fromBrowser) return { key: fromBrowser, mode: "browser" };
  const fromSession =
    typeof sessionStorage !== "undefined" ? safeGet(sessionStorage, key) : null;
  if (fromSession) return { key: fromSession, mode: "session" };
  return null;
}

/**
 * 키를 저장한다. "매번 입력"이면 어디에도 저장하지 않고 메모리에서만 쓴다.
 * 빈 키를 저장하면 저장된 키를 지운다.
 */
export function saveProviderKey(
  providerId: ProviderId,
  key: string,
  mode: KeyStorageMode,
): void {
  const storageKeyValue = storageKey(providerId);
  safeRemove(typeof localStorage !== "undefined" ? localStorage : undefined, storageKeyValue);
  safeRemove(
    typeof sessionStorage !== "undefined" ? sessionStorage : undefined,
    storageKeyValue,
  );
  memoryKeys.delete(providerId);
  const trimmed = key.trim();
  if (!trimmed) return;
  memoryKeys.set(providerId, trimmed);
  if (mode === "browser") {
    safeSet(typeof localStorage !== "undefined" ? localStorage : undefined, storageKeyValue, trimmed);
  } else if (mode === "session") {
    safeSet(
      typeof sessionStorage !== "undefined" ? sessionStorage : undefined,
      storageKeyValue,
      trimmed,
    );
  }
  // mode === "none": 메모리에서만 쓴다.
}

export function clearProviderKey(providerId: ProviderId): void {
  saveProviderKey(providerId, "", "none");
}

/** 지금 쓸 수 있는 키 (메모리 → 저장된 키 순). 키 값 자체는 반환만 하고 로그에 찍지 않는다. */
export function getActiveKey(providerId: ProviderId): string {
  const fromMemory = memoryKeys.get(providerId);
  if (fromMemory) return fromMemory;
  return loadStoredKey(providerId)?.key ?? "";
}

/** 화면에 보여줄 키 가림 표시. 끝 4글자만 보인다. */
export function maskKey(key: string): string {
  if (!key) return "(키 없음)";
  if (key.length <= 4) return "••••";
  return `••••••••${key.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// AI 호출
// ---------------------------------------------------------------------------

export type AiErrorKind = "config" | "network" | "http" | "empty";

export class AiError extends Error {
  kind: AiErrorKind;
  status?: number;

  constructor(kind: AiErrorKind, message: string, status?: number) {
    super(message);
    this.name = "AiError";
    this.kind = kind;
    this.status = status;
  }
}

/**
 * 브라우저 직접 호출이 막혔을 때 보여줄 안내.
 * fetch가 TypeError로 실패하면 네트워크/CORS 차단으로 본다.
 */
export const CORS_GUIDE =
  "브라우저에서 제공자 API로 직접 호출했는데 닿지 않았습니다. " +
  "제공자 쪽에서 브라우저 직접 호출(CORS)을 막았거나, 네트워크가 막혔을 수 있습니다. " +
  "제공자의 API 키 설정과 브라우저 직접 호출 허용 여부를 확인해 주세요.";

export interface AiCallOptions {
  apiKey: string;
  model: string;
  /** 커스텀 제공자 전용 base URL */
  baseUrl?: string;
  prompt: string;
  /** 밀리초. 기본 120초. */
  timeoutMs?: number;
}

export async function callAi(providerId: ProviderId, opts: AiCallOptions): Promise<string> {
  const def = PROVIDERS[providerId];
  const apiKey = opts.apiKey.trim();
  const model = opts.model.trim();
  if (!apiKey) {
    throw new AiError("config", "API 키를 입력해 주세요.");
  }
  if (!model) {
    throw new AiError("config", "모델명을 입력해 주세요.");
  }
  const baseUrl = (opts.baseUrl ?? "").trim();
  if (def.needsBaseUrl && !baseUrl) {
    throw new AiError("config", "커스텀 API base URL을 입력해 주세요.");
  }
  const url = def.endpoint(model, baseUrl);
  if (!url) {
    throw new AiError("config", "엔드포인트를 만들 수 없습니다. base URL을 확인해 주세요.");
  }

  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 120000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: def.headers(apiKey),
      body: JSON.stringify(def.body(model, opts.prompt)),
      signal: controller.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new AiError("network", "요청 시간이 초과했습니다 (120초). 다시 시도해 주세요.");
    }
    // TypeError: 네트워크 실패 / CORS 차단 (브라우저가 막은 경우).
    throw new AiError("network", CORS_GUIDE);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    let detail = "";
    try {
      const text = await res.text();
      const parsed = JSON.parse(text) as unknown;
      const rec = asRecord(parsed);
      const err = asRecord(rec?.error);
      const msg = err?.message ?? rec?.message;
      if (typeof msg === "string" && msg) detail = msg.slice(0, 300);
      else if (text) detail = text.slice(0, 300);
    } catch {
      // 오류 본문을 못 읽으면 상태만 보여준다.
    }
    throw new AiError(
      "http",
      `제공자 오류 (HTTP ${res.status})${detail ? `: ${detail}` : ". 키와 모델명을 확인해 주세요."}`,
      res.status,
    );
  }

  let data: unknown;
  try {
    data = (await res.json()) as unknown;
  } catch {
    throw new AiError("empty", "제공자 응답을 읽지 못했습니다.");
  }
  const text = def.parseText(data).trim();
  if (!text) {
    throw new AiError("empty", "제공자가 빈 결과를 돌려줬습니다. 프롬프트를 바꿔 다시 시도해 주세요.");
  }
  return text;
}

/**
 * 대상 텍스트 + 사용자 지시를 하나의 프롬프트로 합친다.
 * AI 기능은 하나로 고정하지 않는다 (초안 쓰기, 다듬기/압축 등 무엇이든 지시 가능).
 */
export function buildAiPrompt(
  targetLabel: string,
  targetText: string,
  instruction: string,
): string {
  return (
    `[작업 대상: ${targetLabel}]\n${targetText}\n\n` +
    `[요청]\n${instruction.trim()}\n\n` +
    `위 요청에 맞는 결과 텍스트를 돌려줘. 결과만 돌려주면 바로 노드에 넣기 좋다.`
  );
}
