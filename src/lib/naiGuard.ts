// Anlas 보호 (무료 범위 지킴이) — nais3-personal src/shared/anlas-guard.ts 이식.
// NAI는 직접 API 키 입력 방식만이다 (공용 백엔드/공유 키 없음).
//
// nais3 동작 (upstream 가드):
// - "무료가 아니면 생성하지 않기"(blockPaid): Anlas가 드는 요청은 보내지 않고 이유를 알린다.
// - "하루 Anlas 상한"(dailyCap, 기본 100, 로컬 자정 기준): 오늘 쓴 Anlas + 이번 요청이
//   상한을 넘으면 보내지 않고 남은 예약을 멈춘다.
// - 유료 사유: 구독·해상도·스텝·레퍼런스·바이브 인코딩·멀티바이브·배경제거·업스케일.
// - 잔액 스냅샷으로 오늘 사용량을 센다 (연속 스냅샷 사이 감소분의 합 — naiAnlasLog.ts).
// - 실제 차단은 요청을 보내기 직전(큐 실행 시)에 하고, 예약 전에는 묶음 전체를 미리 확인한다.
//
// Atelier 적응점:
// - i18n이 없어 한국어 문장을 직접 쓴다 (문구는 nais3 catalog-ko와 동일하게 맞췄다).
// - Electron 메인 프로세스·SQLite가 없어, 판정·차단·스냅샷 모두 브라우저 안에서 한다.
// - 기본값 차이: nais3는 두 보호 모두 기본 꺼짐('1'일 때만 켠다)이지만, Atelier는
//   승인된 사양대로 기본 켜짐이다 (설정에서 끌 수 있다). 상한 기본값 100은 nais3와 같다.
// - E3(Medium 자동 전환)과의 관계: 가드는 큐에 들어간 요청의 모델 그대로(전환 전 Medium)
//   기준으로 비용을 계산한다 — nais3 메인 가드(requestCharge)도 인페인트 뒤의 모델 전환보다
//   앞이 아니라, High 전환이 일어나는 파이프라인보다 먼저 판정한다. 참조가 있으면
//   Medium/High 어느 쪽이든 유료로 판단해 막는 결정 자체는 같다.

import { estimateAnlas, opusFreeMisses, type AnlasEstimateInput, type OpusFreeMiss } from "./naiAnlas";
import { directorAugmentCost, directorAugmentEstimateInput, UPSCALE_ANLAS_COST } from "./naiDirector";
import type { DirectorAiMethod } from "./naiDirector";

export const NAI_GUARD_STORAGE_PREFIX = "canvas-atelier-nai-anlas-guard";

export const ANLAS_GUARD_KEYS = {
  blockPaid: "anlas_guard_block_paid",
  dailyCapEnabled: "anlas_guard_daily_cap_enabled",
  dailyCap: "anlas_guard_daily_cap",
} as const;

export const DEFAULT_DAILY_ANLAS_CAP = 100;
const MAX_DAILY_ANLAS_CAP = 1_000_000;

export interface AnlasGuardSettings {
  blockPaid: boolean;
  dailyCapEnabled: boolean;
  /** 로컬 자정부터 쓸 수 있는 Anlas (0 = 유료 요청 전부 차단) */
  dailyCap: number;
}

/** 빈 값·잘못된 값은 기본 상한, 소수는 버림 */
export function normalizeDailyAnlasCap(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return DEFAULT_DAILY_ANLAS_CAP;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_DAILY_ANLAS_CAP;
  return Math.min(Math.floor(n), MAX_DAILY_ANLAS_CAP);
}

function guardStorageKey(key: string): string {
  return `${NAI_GUARD_STORAGE_PREFIX}-${key}`;
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(guardStorageKey(key));
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(guardStorageKey(key), value);
  } catch {
    // 저장 실패는 무시한다 (프라이빗 모드 등).
  }
}

/**
 * Atelier 기본값은 두 보호 모두 켜짐 (nais3는 기본 꺼짐이지만 승인된 사양이 켜짐이다).
 * 저장된 값이 '0'일 때만 끈다.
 */
export function readAnlasGuardSettings(
  get: (key: string) => string | null | undefined = readStored,
): AnlasGuardSettings {
  return {
    blockPaid: get(ANLAS_GUARD_KEYS.blockPaid) !== "0",
    dailyCapEnabled: get(ANLAS_GUARD_KEYS.dailyCapEnabled) !== "0",
    dailyCap: normalizeDailyAnlasCap(get(ANLAS_GUARD_KEYS.dailyCap)),
  };
}

export function anlasGuardSettingEntries(settings: AnlasGuardSettings): [string, string][] {
  return [
    [ANLAS_GUARD_KEYS.blockPaid, settings.blockPaid ? "1" : "0"],
    [ANLAS_GUARD_KEYS.dailyCapEnabled, settings.dailyCapEnabled ? "1" : "0"],
    [ANLAS_GUARD_KEYS.dailyCap, String(normalizeDailyAnlasCap(settings.dailyCap))],
  ];
}

export function loadNaiGuardSettings(): AnlasGuardSettings {
  return readAnlasGuardSettings();
}

export function saveNaiGuardSettings(settings: AnlasGuardSettings): void {
  for (const [key, value] of anlasGuardSettingEntries(settings)) {
    writeStored(key, value);
  }
}

export function anlasGuardEnabled(settings: AnlasGuardSettings): boolean {
  return settings.blockPaid || settings.dailyCapEnabled;
}

/** 무료가 아닌 이유 — 사용자에게 무엇을 바꾸면 되는지 알려 주는 단위 */
export type AnlasPaidReason =
  | OpusFreeMiss
  | "subscriptionUnknown"
  | "characterReference"
  | "vibeEncoding"
  | "multiVibe"
  | "backgroundRemoval"
  | "upscale";

/** 요청 1건이 쓸 것으로 추정한 Anlas와 그 이유 */
export interface AnlasCharge {
  cost: number;
  reasons: AnlasPaidReason[];
}

const FREE_CHARGE: AnlasCharge = { cost: 0, reasons: [] };

export const UPSCALE_CHARGE: AnlasCharge = { cost: UPSCALE_ANLAS_COST, reasons: ["upscale"] };

/** Opus가 아니면 해상도·스텝을 줄여도 무료가 되지 않으니 구독 사유만 남긴다 */
function freeMissReasons(input: AnlasEstimateInput, tierKnown: boolean): AnlasPaidReason[] {
  const misses = opusFreeMisses(input);
  if (misses.includes("notOpus")) return [tierKnown ? "notOpus" : "subscriptionUnknown"];
  return misses;
}

/** 생성 요청 1건(1장)의 비용과 사유. tierKnown=false면 구독 조회 실패로 Opus가 아니라고 본 것 */
export function generationCharge(input: AnlasEstimateInput, tierKnown = true): AnlasCharge {
  const estimate = estimateAnlas(input);
  if (estimate.free) return FREE_CHARGE;
  const reasons: AnlasPaidReason[] = [];
  if (estimate.generation > 0) reasons.push(...freeMissReasons(input, tierKnown));
  if (estimate.charRef > 0) reasons.push("characterReference");
  if (estimate.vibeEncoding > 0) reasons.push("vibeEncoding");
  if (estimate.vibeGeneration > 0) reasons.push("multiVibe");
  return { cost: estimate.total, reasons };
}

export function directorCharge(
  method: DirectorAiMethod | "upscale",
  width: number,
  height: number,
  isOpus: boolean,
  tierKnown = true,
): AnlasCharge {
  if (method === "upscale") return UPSCALE_CHARGE;
  const cost = directorAugmentCost(method, width, height, isOpus);
  if (cost === 0) return FREE_CHARGE;
  if (method === "bg-removal") return { cost, reasons: ["backgroundRemoval"] };
  return {
    cost,
    reasons: freeMissReasons(directorAugmentEstimateInput(method, width, height, isOpus), tierKnown),
  };
}

export type AnlasGuardBlock =
  | {
      kind: "paid";
      cost: number;
      reasons: AnlasPaidReason[];
      /** 막은 묶음 중 유료 요청 수 / 전체 요청 수 */
      paidCount: number;
      total: number;
    }
  | { kind: "dailyCap"; cost: number; spentToday: number; cap: number };

/**
 * 요청 묶음(1건 이상)을 보내도 되는지. 막아야 하면 이유를, 보내도 되면 null.
 * 무료 묶음은 상한과 무관하게 통과한다.
 */
export function checkAnlasGuard(
  settings: AnlasGuardSettings,
  charges: readonly AnlasCharge[],
  spentToday: number,
): AnlasGuardBlock | null {
  const cost = charges.reduce((sum, charge) => sum + charge.cost, 0);
  if (cost <= 0) return null;
  if (settings.blockPaid) {
    const paid = charges.filter((charge) => charge.cost > 0);
    return {
      kind: "paid",
      cost,
      reasons: [...new Set(paid.flatMap((charge) => charge.reasons))],
      paidCount: paid.length,
      total: charges.length,
    };
  }
  if (settings.dailyCapEnabled && spentToday + cost > settings.dailyCap) {
    return { kind: "dailyCap", cost, spentToday, cap: settings.dailyCap };
  }
  return null;
}

const PAID_REASON_MESSAGES: Record<AnlasPaidReason, string> = {
  notOpus: "Opus 구독 아님",
  subscriptionUnknown: "구독 정보 확인 실패",
  opusUsage: "V5 게이지 소진 또는 확인 실패",
  resolution: "해상도 1024² 초과",
  steps: "스텝 28 초과",
  characterReference: "캐릭터 레퍼런스",
  vibeEncoding: "새 바이브 인코딩",
  multiVibe: "바이브 5개 이상",
  backgroundRemoval: "배경 제거 (항상 유료)",
  upscale: "업스케일 (항상 1 Anlas)",
};

export function formatAnlasPaidReasons(reasons: readonly AnlasPaidReason[]): string {
  return reasons.map((reason) => PAID_REASON_MESSAGES[reason]).join(", ");
}

export function formatAnlasGuardBlock(block: AnlasGuardBlock): string {
  if (block.kind === "dailyCap") {
    return `하루 Anlas 상한을 넘어 보내지 않았습니다: 오늘 ${block.spentToday} + 이번 ${block.cost} > 상한 ${block.cap} Anlas. Anlas 보호 설정에서 상한을 바꿀 수 있습니다.`;
  }
  const reasons = formatAnlasPaidReasons(block.reasons);
  return block.total > 1
    ? `${block.total}장 중 ${block.paidCount}장이 무료 범위를 벗어나 예약하지 않았습니다: ${reasons} (예상 ${block.cost} Anlas). Anlas 보호 설정에서 "무료가 아니면 생성하지 않기"를 끄면 보낼 수 있습니다.`
    : `무료 범위를 벗어나 보내지 않았습니다: ${reasons} (예상 ${block.cost} Anlas). Anlas 보호 설정에서 "무료가 아니면 생성하지 않기"를 끄면 보낼 수 있습니다.`;
}

/**
 * 잔액 스냅샷으로 쓴 Anlas를 센다 — 연속 스냅샷 사이 감소분의 합 (충전·구매로 늘어난 구간은 무시).
 * breaks에 든 행은 다른 계정으로 바뀐 첫 스냅샷이라, 바로 앞 행(다른 계정)과의 차이 대신
 * 값으로 준 "그 계정 직전 잔액 대비 감소분"을 센다 (모르면 0).
 */
export function anlasUsageFromSnapshots(
  rows: readonly { id: number; balance: number }[],
  breaks: ReadonlyMap<number, number> = new Map(),
): number {
  let used = 0;
  for (let i = 1; i < rows.length; i++) {
    const carried = breaks.get(rows[i].id);
    const drop = carried ?? rows[i - 1].balance - rows[i].balance;
    if (drop > 0) used += drop;
  }
  return used;
}
