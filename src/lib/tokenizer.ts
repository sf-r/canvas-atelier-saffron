// o200k_base 토큰 계산 (브라우저에서 동작).
// js-tiktoken의 getEncoding("o200k_base")을 쓴다. 가이드 기준과 동일하다.
// 인코더는 한 번만 만들어 재사용한다 (o200k_base 생성 비용이 크다).

import { getEncoding } from "js-tiktoken";
import type { Tiktoken } from "js-tiktoken";

let encoding: Tiktoken | null = null;
let loadError: Error | null = null;

/** 인코더가 준비됐는지 (실제 o200k_base로 세는 상태인지). */
export function isTokenizerReady(): boolean {
  return encoding !== null;
}

export function getTokenizerError(): Error | null {
  return loadError;
}

function getOrCreateEncoding(): Tiktoken | null {
  if (encoding) return encoding;
  if (loadError) return null;
  try {
    encoding = getEncoding("o200k_base");
    return encoding;
  } catch (err) {
    loadError = err instanceof Error ? err : new Error(String(err));
    return null;
  }
}

export interface TokenCount {
  count: number;
  /** true면 실제 o200k_base로 센 값, false면 추정치(문자 수 / 4)이다. */
  exact: boolean;
}

/** 텍스트의 토큰 수를 센다. 빈 문자열은 0이다. */
export function countTokens(text: string): TokenCount {
  if (!text) return { count: 0, exact: true };
  const enc = getOrCreateEncoding();
  if (enc) {
    return { count: enc.encode(text).length, exact: true };
  }
  // 폴백: 인코더를 불러오지 못한 경우에만 쓰는 추정치.
  return { count: Math.ceil(text.length / 4), exact: false };
}

/** 여러 텍스트의 토큰 수 합계. */
export function countTokensTotal(texts: string[]): TokenCount {
  let count = 0;
  let exact = true;
  for (const t of texts) {
    const r = countTokens(t);
    count += r.count;
    if (!r.exact) exact = false;
  }
  return { count, exact };
}
