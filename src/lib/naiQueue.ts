// 생성 큐 — 브라우저 로컬 버전.
// nais3-personal src/main/queue/generation-queue.ts를 브라우저 환경으로 이식했다.
// Electron 메인 프로세스 대신 팝업 안에서 돌아간다. DB/서버 저장 없음.
//
// 동작 (nais3와 동일):
// - 장마다 시드+i — 같은 시드 N장(동일 그림 N장) 방지, 시드 고정 시에도 각 장 재현 가능.
// - 슬롯이 있으면 조합마다 같은 시드 목록으로 펼친다 (planSlotQueue).
// - 한 번에 한 장씩 순차 실행, 장 사이에 600ms 대기.
// - 전이성 오류(408/429/500/502/503/504)면 지수 백오프 + 지터로 최대 3회 재시도.
//   Retry-After가 더 크면 그걸 따른다. 취소는 즉시 중단하고, 재시도 대기 중엔
//   retrying 플래그로 UI에 알린다 (state는 'generating' 유지).
// - 대기 중 항목은 취소하면 'cancelled', 생성 중 항목은 AbortController로 중단한다.

import { NaiError, type NaiGeneratedImage } from "./nai";
import type { AnlasCharge } from "./naiGuard";
import type { SpendingGuardRequest } from "./naiSpendingGuard";
import {
  MAX_SLOT_QUEUE,
  countSlotCombinations,
  expandSlotCombinations,
  findSlotDefinitions,
  type SlotLineSource,
} from "./naiPrompt";
import type { NaiCharacterPromptInput } from "./nai";
import type { NaiStyleRestoreRequest } from "./naiPngMetadata";
import type { NaiSceneQueueRequest } from "./naiScene";

/** 재시도 대상 HTTP 상태 — 전이성(rate-limit/서버 일시 오류)만. 4xx 클라이언트 오류는 제외. */
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
/** 전이성 오류 최대 재시도 횟수 (초기 시도 제외). */
const MAX_RETRIES = 3;
/** 백오프 기준·상한 (ms) — 실제 대기는 지수 백오프 + 지터, Retry-After가 더 크면 그걸 따름. */
const RETRY_BASE_MS = 2000;
const RETRY_MAX_MS = 20000;
/** 장 사이 대기 (nais3 기본 delayMs와 동일). */
export const NAI_QUEUE_DELAY_MS = 600;

export type NaiQueueItemState = "pending" | "generating" | "done" | "failed" | "cancelled";

export interface NaiQueueItem {
  id: string;
  state: NaiQueueItemState;
  seed: number;
  /** 슬롯 조합 표시용 라벨 ("값1_값2"). 없으면 "". */
  slotLabel: string;
  error?: string;
  /** 전이성 오류로 백오프 대기 중 — state는 'generating' 유지, UI 안내용. */
  retrying?: boolean;
  result?: NaiGeneratedImage;
}

/** 큐에 들어갈 1장 분량의 작업 — 슬롯이 채워진 최종 텍스트들. */
export interface NaiQueueJob {
  prompt: string;
  negativePrompt: string;
  characterPrompts: NaiCharacterPromptInput[];
  seed: number;
  slotLabel: string;
  /** 그림체 복구 작업이면 메타데이터에서 만든 요청 (모델·파라미터·원본이 장마다 다르다). */
  restore?: NaiStyleRestoreRequest;
  /** 씬 작업이면 씬 요청 (모델·파라미터·원본·레퍼런스가 장마다 다르다). */
  scene?: NaiSceneQueueRequest;
  /**
   * 가드 판정용 — 예약할 때 미리 계산해 둔다 (장마다 보내기 직전 다시 확인한다).
   * guardCharge는 이 1장의 upstream 가드 요금, spendingRequest는 0 보호 계정 판정용.
   */
  guardCharge?: AnlasCharge;
  spendingRequest?: SpendingGuardRequest;
}

/**
 * 예약 큐용: 슬롯 조합 × 수량. 각 조합 안에서 n번째 장은 시드+n (기존 배치 규칙과 동일),
 * 조합끼리는 같은 시드 목록을 쓴다. (nais3 planSlotQueue와 동일.)
 */
export function planNaiQueueJobs(
  base: {
    prompt: string;
    negativePrompt: string;
    characterPrompts: NaiCharacterPromptInput[];
  },
  count: number,
  seed: number,
  slotSource: SlotLineSource,
): { jobs: NaiQueueJob[]; slotComboCount: number } {
  const texts = [
    base.prompt,
    base.negativePrompt,
    ...base.characterPrompts.flatMap((c) => [c.prompt, c.negativePrompt]),
  ];
  const { slots, missing } = findSlotDefinitions(texts, slotSource);
  if (missing.length > 0) {
    throw new NaiError(
      "config",
      `슬롯 ${missing.map((name) => `"${name}"`).join(", ")}에 체크된 항목이 없습니다. 슬롯 목록에서 만들거나 항목을 체크하세요.`,
    );
  }
  const combinations = countSlotCombinations(slots);
  const copies = Math.max(1, Math.floor(count) || 1);
  if (slots.length > 0 && combinations * copies > MAX_SLOT_QUEUE) {
    throw new NaiError(
      "config",
      `슬롯 조합 ${combinations}개 × ${copies}장 = ${combinations * copies}장은 한 번에 예약할 수 있는 ${MAX_SLOT_QUEUE}장을 넘습니다.`,
    );
  }
  const jobs: NaiQueueJob[] = [];
  for (const expansion of expandSlotCombinations(texts, slotSource, slots)) {
    const [filledPrompt, filledNegative, ...filledChars] = expansion.texts;
    const charPrompts = base.characterPrompts.map((c, i) => ({
      ...c,
      prompt: filledChars[i * 2] ?? c.prompt,
      negativePrompt: filledChars[i * 2 + 1] ?? c.negativePrompt,
    }));
    for (let index = 0; index < copies; index++) {
      jobs.push({
        prompt: filledPrompt,
        negativePrompt: filledNegative,
        characterPrompts: charPrompts,
        seed: (seed + index) % 4294967296,
        slotLabel: expansion.slotLabel,
      });
    }
  }
  return { jobs, slotComboCount: combinations };
}

function isAbortError(e: unknown): boolean {
  return (
    e instanceof Error && (e.name === "AbortError" || e.message.toLowerCase().includes("abort"))
  );
}

/** 전이성(재시도 가능) 오류인지 — NaiError.status가 429/5xx 계열일 때만. */
function isRetryableError(e: unknown): boolean {
  const status = (e as { status?: number })?.status;
  return typeof status === "number" && RETRYABLE_STATUS.has(status);
}

/** 재시도 대기 시간 — 지수 백오프 + 지터, 서버가 준 Retry-After가 더 크면 그걸 존중. */
function retryDelayMs(e: unknown, attempt: number): number {
  const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt);
  const jittered = backoff + backoff * 0.25 * Math.random();
  const retryAfter = (e as { retryAfterMs?: number })?.retryAfterMs ?? 0;
  return Math.max(jittered, retryAfter);
}

/** 취소 시 즉시 깨어나는 sleep — 백오프 대기 중 사용자가 취소하면 곧바로 반환. */
function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(t);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export type NaiQueueProgressFn = (
  stepIx: number,
  totalSteps: number,
  previewDataUrl?: string,
) => void;

export type NaiQueueGenerateFn = (
  job: NaiQueueJob,
  signal: AbortSignal,
  onProgress: NaiQueueProgressFn,
) => Promise<NaiGeneratedImage>;

/** 가드가 막은 요청 — 큐는 이 오류를 받으면 남은 예약까지 멈춘다 (nais3 AnlasGuardError와 동일). */
export class NaiGuardError extends Error {
  readonly haltQueue = true;

  constructor(message: string) {
    super(message);
    this.name = "NaiGuardError";
  }
}

export interface NaiQueueEvents {
  onChange: (items: NaiQueueItem[]) => void;
  /** 한 장이 완성될 때마다 (결과 표시·기록 저장용). */
  onItemDone?: (item: NaiQueueItem, image: NaiGeneratedImage) => void;
  /** 한 장이 실패할 때마다. */
  onItemFailed?: (item: NaiQueueItem, error: string) => void;
  /** 가드가 큐를 멈췄을 때 — 멈춘 이유와 함께 멈춘 예약 수. */
  onGuardHalt?: (message: string, stopped: number) => void;
}

/** 브라우저 로컬 생성 큐. 팝업이 열려 있는 동안만 살아있다. */
export class NaiGenerationQueue {
  private items: NaiQueueItem[] = [];
  private jobs = new Map<string, NaiQueueJob>();
  private controllers = new Map<string, AbortController>();
  private running = false;
  private delayMs = NAI_QUEUE_DELAY_MS;
  private seq = 0;

  constructor(private readonly events: NaiQueueEvents) {}

  get snapshot(): NaiQueueItem[] {
    return [...this.items];
  }

  /** 항목에 묶인 작업 (슬롯이 채워진 최종 텍스트). */
  jobFor(id: string): NaiQueueJob {
    const job = this.jobs.get(id);
    if (!job) throw new Error("큐 작업을 찾을 수 없다.");
    return job;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** 대기 중 + 생성 중인 항목이 남아 있는지. */
  get hasActive(): boolean {
    return this.items.some((i) => i.state === "pending" || i.state === "generating");
  }

  enqueue(jobs: NaiQueueJob[]): NaiQueueItem[] {
    const created: NaiQueueItem[] = jobs.map((job) => {
      const item: NaiQueueItem = {
        id: `q-${Date.now()}-${this.seq++}`,
        state: "pending",
        seed: job.seed,
        slotLabel: job.slotLabel,
      };
      this.jobs.set(item.id, job);
      return item;
    });
    this.items.push(...created);
    this.events.onChange?.(this.snapshot);
    return created;
  }

  cancel(ids: string[]): void {
    for (const id of ids) {
      const item = this.items.find((i) => i.id === id);
      if (!item) continue;
      if (item.state === "pending") {
        item.state = "cancelled";
      } else if (item.state === "generating") {
        this.controllers.get(id)?.abort();
      }
    }
    this.events.onChange?.(this.snapshot);
  }

  cancelAll(): void {
    this.cancel(this.items.map((i) => i.id));
  }

  /**
   * 큐 실행. guardCheck가 있으면 장마다 보내기 직전에 확인한다 (nais3 메인 큐의
   * enforceGenerationGuard와 같은 위치). 막히면 그 장은 실패로 남기고 남은 대기
   * 항목은 취소한 뒤 멈춘다.
   */
  async run(
    generate: NaiQueueGenerateFn,
    onProgress: NaiQueueProgressFn,
    guardCheck?: (job: NaiQueueJob) => Promise<string | null>,
  ): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      let next: NaiQueueItem | undefined;
      while ((next = this.items.find((i) => i.state === "pending"))) {
        const job = this.jobs.get(next.id);
        if (!job) {
          next.state = "failed";
          next.error = "큐 작업을 찾을 수 없다.";
          this.events.onChange?.(this.snapshot);
          continue;
        }
        if (guardCheck) {
          const blocked = await guardCheck(job);
          if (blocked) {
            next.state = "failed";
            next.error = blocked;
            this.events.onItemFailed?.(next, blocked);
            const stopped = this.haltPending();
            this.events.onGuardHalt?.(blocked, stopped);
            this.events.onChange?.(this.snapshot);
            break;
          }
        }
        next.state = "generating";
        const controller = new AbortController();
        this.controllers.set(next.id, controller);
        this.events.onChange?.(this.snapshot);
        try {
          const image = await this.generateWithRetry(next, job, controller, generate, onProgress);
          next.state = "done";
          next.result = image;
          this.events.onItemDone?.(next, image);
        } catch (e) {
          if (controller.signal.aborted || isAbortError(e)) {
            next.state = "cancelled";
          } else if (e instanceof NaiGuardError) {
            // 생성 함수가 던진 가드 차단 — 남은 예약까지 멈춘다.
            next.state = "failed";
            next.error = e.message;
            this.events.onItemFailed?.(next, e.message);
            const stopped = this.haltPending();
            this.events.onGuardHalt?.(e.message, stopped);
            this.events.onChange?.(this.snapshot);
            break;
          } else {
            next.state = "failed";
            next.error = e instanceof Error ? e.message : String(e);
            this.events.onItemFailed?.(next, next.error);
          }
        } finally {
          this.controllers.delete(next.id);
          next.retrying = false;
        }
        this.events.onChange?.(this.snapshot);
        if (this.items.some((i) => i.state === "pending")) {
          await abortableSleep(this.delayMs, controller.signal);
        }
      }
    } finally {
      this.running = false;
      this.events.onChange?.(this.snapshot);
    }
  }

  /** 남은 대기 항목을 취소하고, 취소한 장수를 돌려준다. */
  private haltPending(): number {
    let stopped = 0;
    for (const item of this.items) {
      if (item.state === "pending") {
        item.state = "cancelled";
        stopped++;
      }
    }
    return stopped;
  }

  /**
   * 전이성 오류(429/5xx)면 백오프 후 재시도. 취소는 즉시 중단하고,
   * 재시도 대기 중엔 retrying 플래그로 UI에 알린다 (state는 'generating' 유지).
   * 같은 controller를 재시도 내내 공유하므로 대기 중 취소도 정상 반영된다.
   */
  private async generateWithRetry(
    item: NaiQueueItem,
    job: NaiQueueJob,
    controller: AbortController,
    generate: NaiQueueGenerateFn,
    onProgress: NaiQueueProgressFn,
  ): Promise<NaiGeneratedImage> {
    const { signal } = controller;
    for (let attempt = 0; ; attempt++) {
      try {
        return await generate(job, signal, onProgress);
      } catch (e) {
        if (signal.aborted || isAbortError(e)) throw e;
        if (attempt >= MAX_RETRIES || !isRetryableError(e)) throw e;
        item.retrying = true;
        this.events.onChange?.(this.snapshot);
        await abortableSleep(retryDelayMs(e, attempt), signal);
        item.retrying = false;
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        this.events.onChange?.(this.snapshot);
      }
    }
  }
}
