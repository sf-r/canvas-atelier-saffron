// Anlas 비용 추정 + 구독 정보 (Opus 사용량).
// nais3-personal src/shared/anlas.ts + src/shared/subscription.ts를 그대로 가져왔다.
// NAI 웹 번들의 실제 비용 함수를 이식한 것이다 (2026-07-05 _app 번들에서 추출).
//
// 확인된 사실 (nais3 주석 그대로):
// - V4/4.5 계열 비용: ceil(2.951823174884865e-6·px + 5.753298233447344e-7·px·steps)
//   (SMEA 미사용 기준 — V4.5는 SMEA 없음)
// - i2i/인페인트: ceil(비용 × strength), 최소 2
// - 무료 조건(eX): "캐릭터 레퍼런스 없음" && px ≤ 1024² && steps ≤ 28, Opus 구독 시
//   요청당 1장 차감 — NAIS3는 배치를 요청 N개(각 1장)로 쪼개므로 조건 충족 시 배치 전체 무료
// - 프롬프트 길이는 비용에 영향 없음
// - 바이브 인코딩: encode-vibe 1회당 2 Anlas, 인코딩 캐시 재사용 시 0
// - 구형 업스케일러는 해상도별 0~7 Anlas였지만 V5 Curated 업스케일러는 고정 1 Anlas

import { effectiveSteps, isMediumEffortModel, isV5Model } from "./nai";

export type NaiSubscriptionTier = "paper" | "tablet" | "scroll" | "opus";

/** Opus V5 충전 게이지 상태 (NAI /user/subscription 응답의 usage). */
export interface NaiOpusUsage {
  /** 남은 충전 허용량(%). 부스트 중에는 100을 넘을 수 있다. */
  percent: number;
  /** 허용량이 바닥나 V5가 Anlas로 넘어갔으면 true. */
  isNegative: boolean;
  /** +1%당 걸리는 시간(초). 0이면 충전 정지. */
  timeUntilNextPercent: number;
  /** 부스트로 산 추가 허용량 (0–400). */
  purchasedPercent?: number;
}

export interface NaiSubscriptionInfo {
  tier: NaiSubscriptionTier;
  anlasFixed: number;
  anlasPurchased: number;
  usage?: NaiOpusUsage;
  /** 유료 구독이 만료됨 — tier는 paper로 내려가고 V5 게이지도 쓸 수 없다. */
  expired?: boolean;
}

/** NAI /user/subscription 응답 중 NAIS3가 읽는 필드. */
export interface NaiSubscriptionResponse {
  tier?: number;
  /** 구독 만료 시각 (UNIX 초). */
  expiresAt?: number;
  /** 0 = RETAIL, 1 = B2B, 2 = SERVICE, 3 = SUPPORT, 4 = ADMIN */
  accountType?: number;
  trainingStepsLeft?: { fixedTrainingStepsLeft?: number; purchasedTrainingSteps?: number };
  usage?: NaiOpusUsage;
}

const RETAIL_ACCOUNT = 0;

/**
 * NAI 웹 subscriptionIsActive와 같은 판정. 만료된 구독은 tier가 남아 있어도
 * 혜택(무료 생성·V5 게이지)이 없다. 만료 시각이 없는 응답은 활성으로 취급한다.
 */
function subscriptionIsActive(data: NaiSubscriptionResponse, nowMs: number): boolean {
  if (data.accountType !== undefined && data.accountType !== RETAIL_ACCOUNT) return true;
  if (typeof data.expiresAt !== "number") return true;
  return data.expiresAt > nowMs / 1000 && (data.tier ?? 0) > 0;
}

export function parseSubscriptionResponse(
  data: NaiSubscriptionResponse,
  nowMs = Date.now(),
): NaiSubscriptionInfo {
  const tierNames = ["paper", "tablet", "scroll", "opus"] as const;
  const active = subscriptionIsActive(data, nowMs);
  const tier = active ? (tierNames[data.tier ?? 0] ?? "paper") : "paper";
  const usage = data.usage;
  const validUsage =
    tier === "opus" &&
    usage &&
    Number.isFinite(usage.percent) &&
    typeof usage.isNegative === "boolean" &&
    Number.isFinite(usage.timeUntilNextPercent) &&
    usage.timeUntilNextPercent >= 0 &&
    (usage.purchasedPercent === undefined || Number.isFinite(usage.purchasedPercent));
  return {
    tier,
    anlasFixed: data.trainingStepsLeft?.fixedTrainingStepsLeft ?? 0,
    anlasPurchased: data.trainingStepsLeft?.purchasedTrainingSteps ?? 0,
    ...(validUsage ? { usage } : {}),
    ...(!active && (data.tier ?? 0) > 0 ? { expired: true } : {}),
  };
}

/** 구독 정보 조회 — GET /user/subscription, Bearer 토큰. */
export async function fetchNaiSubscription(apiKey: string): Promise<NaiSubscriptionInfo> {
  const key = apiKey.trim();
  if (!key) throw new Error("NAI API 키(토큰)를 입력해 주세요.");
  const res = await fetch("https://image.novelai.net/user/subscription", {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    throw new Error(`구독 정보를 불러오지 못했다 (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as NaiSubscriptionResponse;
  return parseSubscriptionResponse(data);
}

// ---------------------------------------------------------------------------
// Opus 사용량 표시 (nais3 src/shared/anlas.ts와 동일)
// ---------------------------------------------------------------------------

export function displayOpusUsagePercent(usage: NaiOpusUsage): number {
  return usage.isNegative ? 0 : Math.max(0, usage.percent);
}

export function opusUsagePurchasedPercent(usage: NaiOpusUsage): number {
  return Math.max(0, usage.purchasedPercent ?? 0);
}

/**
 * V5 게이지를 더 쓸 수 없는지 — 일반 게이지를 다 쓰면 Extra Usage(부스트)를 이어서 쓰므로
 * 둘 다 바닥나야 소진이다 (nais3 src/shared/anlas.ts isOpusUsageDepleted와 동일).
 */
export function isOpusUsageDepleted(usage: NaiOpusUsage): boolean {
  return usage.isNegative || Math.max(0, usage.percent) + opusUsagePurchasedPercent(usage) <= 0;
}

/** NAI 웹 usageRefillRatePerDay: 1%당 주기(초)를 하루 충전량으로 환산, 0 = 충전 정지. */
export function opusUsageRefillPercentPerDay(usage: NaiOpusUsage): number {
  return usage.timeUntilNextPercent <= 0
    ? 0
    : Math.round((86400 / usage.timeUntilNextPercent) * 10) / 10;
}

/** 충전 상태 문구. 100% 미만이고 주기가 양수일 때만 충전 속도를 보여 준다. */
export function formatOpusUsageRefill(usage: NaiOpusUsage): string {
  if (displayOpusUsagePercent(usage) >= 100) return "100% 이상 — 충전 멈춤";
  const perDay = opusUsageRefillPercentPerDay(usage);
  if (perDay <= 0) return "100% 미만인데 충전이 멈춰 있다";
  return `하루에 약 ${perDay}%씩 충전`;
}

// ---------------------------------------------------------------------------
// Anlas 비용 추정
// ---------------------------------------------------------------------------

export interface AnlasEstimateInput {
  /** Generation model. V5 paid generations cost 1.5× V4.5. */
  model?: string;
  width: number;
  height: number;
  steps: number;
  /** i2i/인페인트 강도 (t2i는 1). */
  strength?: number;
  /** 활성 캐릭터 레퍼런스 수 — 장당 CHARREF_COST씩 별도 부과. */
  charRefCount?: number;
  isOpus: boolean;
  /** 배치 장수 (큐는 요청 N개 × 1장). */
  batchCount: number;
  /** 이번 생성에서 새로 인코딩해야 하는 바이브 수 (캐시된 것 제외). */
  unencodedVibes?: number;
  /** 활성 바이브 수 — V4 이상은 4개 초과분마다 장당 2 Anlas. */
  vibeCount?: number;
  /** V5 Opus rechargeable allowance is empty (subscription.usage.isNegative). */
  opusUsageExhausted?: boolean;
}

export interface AnlasEstimate {
  /** 장당 생성 비용 (무료 적용 전). */
  perImage: number;
  /** 생성 비용 합계 (무료 적용 후). */
  generation: number;
  /** 캐릭터 레퍼런스 사용료 (장당·레퍼당). */
  charRef: number;
  /** 바이브 인코딩 비용 (1회성, 캐시되면 이후 0). */
  vibeEncoding: number;
  /** V4 이상에서 바이브 4개 초과분의 장당 추가 비용. */
  vibeGeneration: number;
  total: number;
  free: boolean;
  /** V5 generation consumes the rechargeable allowance instead of Anlas. */
  usesOpusUsage: boolean;
}

/** 생성 요청과 비용 배지가 동일한 source strength 기본값을 쓰게 한다. */
export function effectiveGenerationStrength(
  hasSource: boolean,
  hasMask: boolean,
  configured?: number,
): number {
  return hasSource ? (configured ?? (hasMask ? 1 : 0.7)) : 1;
}

const VIBE_ENCODE_COST = 2;
/**
 * V5 Full Medium effort는 스텝 수 대신 고정식으로 계산한다 — 상수항까지 1.75로 나누고
 * 올림하지 않는다 (novelai.net 가격 함수, 2026-11-25 번들에서 확인 — upstream v1.0.34).
 */
const MEDIUM_EFFORT_STEP_TERMS = 23;
const MEDIUM_EFFORT_DIVISOR = 1.75;
/**
 * 캐릭터 레퍼런스 사용료 (장당·레퍼당) — 실측 기반 추정.
 * 검증 사례: Opus·1024²·28스텝·캐릭레퍼 1 → 장당 5 차감 (생성 자체는 무료 유지).
 */
const CHARREF_COST = 5;

/** V5 Curated 전용 업스케일러는 입력 크기·구독 등급과 무관하게 고정 1 Anlas. */
export const UPSCALE_ANLAS_COST = 1;

/** Opus 무료 조건 중 어긋난 것 (eX). Opus가 아니면 게이지 조건은 따지지 않는다 */
export type OpusFreeMiss = "notOpus" | "opusUsage" | "resolution" | "steps";

/** 빈 배열이면 무료 범위 — 생성 비용과 가드 사유가 같은 조건을 쓴다 (nais3 opusFreeMisses와 동일) */
export function opusFreeMisses(input: AnlasEstimateInput): OpusFreeMiss[] {
  const px = Math.max(input.width * input.height, 65536);
  const steps = effectiveSteps(input.model ?? "", input.steps);
  const isV5 = isV5Model(input.model ?? "");
  const misses: OpusFreeMiss[] = [];
  if (!input.isOpus) misses.push("notOpus");
  // V5는 게이지가 남았다고 확인된 경우만 무료 (조회 실패·소진은 Anlas)
  else if (isV5 && input.opusUsageExhausted !== false) misses.push("opusUsage");
  if (px > 1048576) misses.push("resolution");
  if (steps > 28) misses.push("steps");
  return misses;
}

export function estimateAnlas(input: AnlasEstimateInput): AnlasEstimate {
  const px = Math.max(input.width * input.height, 65536);
  const strength = input.strength ?? 1;

  // V5 Full Medium: (상수항 + 스텝항×23) / 1.75, 올림 없음. 그 외: ceil(상수항 + 스텝항×steps)
  const medium = isMediumEffortModel(input.model ?? "");
  const steps = effectiveSteps(input.model ?? "", input.steps);
  let base = medium
    ? (2.951823174884865e-6 * px + 5.753298233447344e-7 * px * MEDIUM_EFFORT_STEP_TERMS) /
      MEDIUM_EFFORT_DIVISOR
    : Math.ceil(2.951823174884865e-6 * px + 5.753298233447344e-7 * px * steps);
  const isV5 = input.model?.startsWith("nai-diffusion-5-") ?? false;
  if (isV5) base *= 1.5;
  const perImage = Math.max(Math.ceil(base * strength), 2);

  // 캐릭레퍼는 무료 조건을 깨지 않는다 (실측) — 대신 아래에서 별도 사용료 부과
  const freeEligible =
    px <= 1048576 && steps <= 28 && input.isOpus && (!isV5 || input.opusUsageExhausted === false);

  const generation = freeEligible ? 0 : perImage * input.batchCount;
  const charRef = (input.charRefCount ?? 0) * CHARREF_COST * input.batchCount;
  const vibeEncoding = (input.unencodedVibes ?? 0) * VIBE_ENCODE_COST;
  const supportsMultivibeSurcharge =
    input.model?.startsWith("nai-diffusion-4-") || input.model?.startsWith("nai-diffusion-5-");
  const vibeGeneration = supportsMultivibeSurcharge
    ? Math.max((input.vibeCount ?? 0) - 4, 0) * 2 * input.batchCount
    : 0;
  const total = generation + charRef + vibeEncoding + vibeGeneration;

  return {
    perImage,
    generation,
    charRef,
    vibeEncoding,
    vibeGeneration,
    total,
    free: total === 0,
    usesOpusUsage: isV5 && freeEligible,
  };
}

/** 예상 비용을 한 줄 문구로 만든다 (nais3 formatAnlasEstimate와 같은 내용). */
export function formatAnlasEstimate(estimate: AnlasEstimate, batchCount = 1): string {
  if (estimate.usesOpusUsage) {
    return batchCount > 1
      ? "Opus V5 충전 게이지에서 차감 (게이지가 바닥나면 남은 장은 Anlas로)"
      : "Opus V5 충전 게이지에서 차감";
  }
  if (estimate.free) return "무료 생성 (Opus, 1024² 이하·28스텝 이하)";

  const parts = [
    estimate.generation > 0 ? `생성 ${estimate.generation}` : "",
    estimate.charRef > 0 ? `레퍼런스 ${estimate.charRef}` : "",
    estimate.vibeEncoding > 0 ? `바이브 인코딩 ${estimate.vibeEncoding}` : "",
    estimate.vibeGeneration > 0 ? `바이브 추가 ${estimate.vibeGeneration}` : "",
  ].filter(Boolean);
  return `예상 ${estimate.total} Anlas${parts.length ? ` (${parts.join(", ")})` : ""}`;
}
