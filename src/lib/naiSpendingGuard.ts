// Anlas 0 보호 — nais3-personal src/shared/spending-guard.ts 이식.
// 켜 두면 무료라고 확인할 수 없는 생성은 보내지 않는다. 슬롯으로 수십~수백 장을 한 번에
// 예약할 때 설정 실수로 Anlas가 새는 것을 막기 위한 것이다.
//
// 앱 쪽 사전 점검일 뿐 서버의 과금 상한은 아니다. 기준은 NAI 웹의 무료 조건
// (Opus 구독, 1024×1024 픽셀 이하, 28스텝 이하, i2i·인페인트 없음)에
// 보수적인 조건(캐릭터 레퍼런스 없음, 새 바이브 인코딩 없음, 바이브 4개 이하)을 더했다.
//
// Atelier 적응점:
// - i18n이 없어 한국어 문장을 직접 쓴다 (문구는 nais3 catalog-ko와 동일).
// - Electron 메인·브라우저 게이트웨이가 없어, 요청 판정은 예약 전에, 계정 판정은
//   큐 실행 직전에 브라우저 안에서 한다.
// - nais3는 브라우저(웹) 버전에서만 동작하지만, Atelier는 팝업이 곧 브라우저 환경이라
//   같은 판정을 그대로 쓴다.

import { effectiveSteps, isV5Model } from "./nai";
import { isOpusUsageDepleted, type NaiOpusUsage } from "./naiAnlas";

export const SPENDING_GUARD_STORAGE_KEY = "canvas-atelier-nai-spending-guard";

export function loadNaiSpendingGuard(
  get: (key: string) => string | null | undefined = defaultSpendingGuardRead,
): boolean {
  // 기본 꺼짐 (nais3와 동일 — 저장된 값이 '1'일 때만 켠다).
  return get(SPENDING_GUARD_STORAGE_KEY) === "1";
}

function defaultSpendingGuardRead(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function saveNaiSpendingGuard(enabled: boolean): void {
  try {
    localStorage.setItem(SPENDING_GUARD_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // 저장 실패는 무시한다.
  }
}

/** 0 보호 판정에 필요한 요청 정보 (nais3 GenerationRequest의 해당 부분만). */
export interface SpendingGuardRequest {
  model: string;
  width: number;
  height: number;
  steps: number;
  /** i2i·인페인트 원본이 있으면 true. */
  hasSource: boolean;
}

export interface SpendingRefs {
  characterCount: number;
  vibeCount: number;
  unencodedVibes: number;
}

export interface SpendingStatus {
  tier: string | null;
  usage?: NaiOpusUsage;
  expired?: boolean;
}

/** 요청 자체가 무료 조건을 벗어나면 이유를, 괜찮으면 null을 돌려준다 */
export function requestSpendingBlocker(
  request: SpendingGuardRequest,
  refs: SpendingRefs,
): string | null {
  const pixels = request.width * request.height;
  const steps = effectiveSteps(request.model, request.steps);
  if (request.hasSource) return "i2i·인페인트는 무료 여부를 확인할 수 없습니다";
  if (refs.characterCount > 0) return "캐릭터 레퍼런스는 Anlas를 씁니다";
  if (refs.unencodedVibes > 0) return "새 바이브 인코딩은 Anlas를 씁니다";
  if (refs.vibeCount > 4) return "바이브 5개 이상은 Anlas를 씁니다";
  if (!Number.isFinite(pixels) || request.width <= 0 || request.height <= 0 || pixels > 1048576)
    return "해상도가 1024×1024 픽셀을 넘습니다";
  if (!Number.isFinite(steps) || steps < 1 || steps > 28) return "스텝이 28을 넘습니다";
  return null;
}

/** 계정 상태가 무료 생성을 보장하지 못하면 이유를 돌려준다 (이후 예약도 멈출 이유) */
export function accountSpendingBlocker(
  request: SpendingGuardRequest,
  status: SpendingStatus,
): string | null {
  if (status.expired || status.tier !== "opus") return "활성 Opus 구독을 확인할 수 없습니다";
  if (isV5Model(request.model)) {
    const usage = status.usage;
    if (!usage || isOpusUsageDepleted(usage)) return "V5 게이지 소진 또는 확인 실패";
  }
  return null;
}
