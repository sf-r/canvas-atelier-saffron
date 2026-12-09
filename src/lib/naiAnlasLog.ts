// Anlas 잔액 스냅샷 로그 — nais3-personal src/main/nai/anlas-log.ts 이식.
// 사용량 = 기간 내 연속 스냅샷 간 "감소분"의 합 (충전/구매로 늘어난 구간은 무시).
// 여러 계정의 잔액이 한 로그에 섞이므로, 계정이 바뀐 첫 행은 경계로 남겨
// 계정 간 잔액 차이를 사용량으로 세지 않는다 (하루 상한이 잘못 걸리지 않게).
// 경계 행에는 대신 "그 계정이 마지막으로 본 잔액 대비 감소분"을 함께 남긴다 — 다른 계정
// 잔액을 본 뒤에 늦게 온 원래 계정 잔액도 실제 사용량을 잃지 않게.
// 계정별 마지막 잔액은 따로 둔다 (스키마 변경 없이).
//
// 기간 직전 스냅샷(기준점)은 기간 시작 직전 BASELINE_GRACE_MS 안에 찍힌 것만 쓴다.
// 그보다 오래된 기준점과의 차이는 앱이 꺼져 있던 동안(웹·다른 기기) 쓴 양일 수 있어
// 언제 썼는지 알 수 없으므로 오늘 사용량에 넣지 않는다. 대신 그날 처음 받은 잔액은
// 직전과 같아도 기록해 오늘의 기준점으로 삼는다 (가드는 판정 전에 잔액을 먼저 기록한다).
//
// Atelier 적응점:
// - Electron SQLite 대신 localStorage에 둔다 (숫자 몇 개라 충분하다). 저장 실패 시
//   메모리로 떨어진다 (프라이빗 모드·테스트 환경).
// - 계정 구분은 토큰의 짧은 해시(FNV-1a)로 한다. 토큰 자체는 어디에도 저장하지 않는다.

import { anlasUsageFromSnapshots } from "./naiGuard";

const LOG_KEY = "canvas-atelier-nai-anlas-log";
const ACCOUNT_KEY = "canvas-atelier-nai-anlas-log-account";
const BREAKS_KEY = "canvas-atelier-nai-anlas-log-breaks";
const LAST_BY_ACCOUNT_KEY = "canvas-atelier-nai-anlas-log-last-by-account";
const MAX_ROWS = 1000;
const MAX_BREAKS = 500;
/** 자정 직전에 시작해 자정 뒤에 끝난 생성까지는 이어서 센다 */
const BASELINE_GRACE_MS = 5 * 60 * 1000;

interface AnlasLogRow {
  id: number;
  balance: number;
  createdAt: string;
}

/** 계정이 바뀐 첫 행. drop은 그 계정 직전 잔액(since 시각에 본 값) 대비 감소분 */
interface AccountBreak {
  id: number;
  drop: number;
  since?: string;
}

interface AccountSnapshot {
  balance: number;
  at: string;
}

/** localStorage가 없으면 메모리로 떨어지는 작은 저장소. */
const memoryStore = new Map<string, string>();

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryStore.get(key) ?? null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    memoryStore.set(key, value);
  }
}

/** 토큰 식별용 짧은 해시 (FNV-1a 32비트). 토큰 자체는 저장하지 않는다. */
export function naiAccountKey(token: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function readRows(): AnlasLogRow[] {
  try {
    const parsed: unknown = JSON.parse(storageGet(LOG_KEY) ?? "null");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item: unknown): AnlasLogRow[] => {
      const row = item as Partial<AnlasLogRow> | null;
      if (!row || !Number.isInteger(row.id) || typeof row.balance !== "number") return [];
      return [{ id: row.id as number, balance: row.balance, createdAt: String(row.createdAt ?? "") }];
    });
  } catch {
    return [];
  }
}

function writeRows(rows: AnlasLogRow[]): void {
  storageSet(LOG_KEY, JSON.stringify(rows.slice(-MAX_ROWS)));
}

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(storageGet(key) ?? "null") as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

function accountBreaks(): AccountBreak[] {
  const parsed = readJson<unknown>(BREAKS_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item: unknown): AccountBreak[] => {
    // 이전 형식(행 id만)은 감소분 없이 경계로만 본다
    if (Number.isInteger(item)) return [{ id: item as number, drop: 0 }];
    const entry = item as Partial<AccountBreak> | null;
    if (!entry || !Number.isInteger(entry.id)) return [];
    const drop = typeof entry.drop === "number" && entry.drop > 0 ? entry.drop : 0;
    const since = typeof entry.since === "string" ? entry.since : undefined;
    return [{ id: entry.id as number, drop, ...(since ? { since } : {}) }];
  });
}

/** accountKey를 모르면(구 호출) 경계 없이 기록한다 */
export function logBalance(balance: number, accountKey?: string): void {
  const now = new Date();
  const nowIso = utcIso(now);
  const switched = accountKey !== undefined && storageGet(ACCOUNT_KEY) !== accountKey;
  if (switched) storageSet(ACCOUNT_KEY, accountKey as string);
  let previous: AccountSnapshot | undefined;
  if (accountKey !== undefined) {
    const lastByAccount = readJson<Record<string, AccountSnapshot>>(LAST_BY_ACCOUNT_KEY, {});
    previous = lastByAccount[accountKey];
    lastByAccount[accountKey] = { balance, at: nowIso };
    storageSet(LAST_BY_ACCOUNT_KEY, JSON.stringify(lastByAccount));
  }
  const rows = readRows();
  const last = rows.length > 0 ? rows[rows.length - 1] : undefined;
  // 같은 계정에서 변화 없으면 기록 생략 — 단 오늘 첫 스냅샷은 오늘의 기준점이라 남긴다.
  // 계정이 바뀐 행은 잔액이 우연히 같아도 경계로 남겨야 한다
  if (!switched && last?.balance === balance && last.createdAt >= utcIso(startOfDay(now))) return;
  const id = (last?.id ?? 0) + 1;
  rows.push({ id, balance, createdAt: nowIso });
  writeRows(rows);
  if (switched && last) {
    const entry: AccountBreak = {
      id,
      drop: previous ? Math.max(0, previous.balance - balance) : 0,
      ...(previous ? { since: previous.at } : {}),
    };
    storageSet(BREAKS_KEY, JSON.stringify([...accountBreaks(), entry].slice(-MAX_BREAKS)));
  }
}

/** 경계 행 id → 기간에 넣을 감소분. 그 계정 직전 잔액이 기준점처럼 오래됐으면 넣지 않는다 */
function breakDrops(graceIso: string): Map<number, number> {
  return new Map(
    accountBreaks().map(({ id, drop, since }) => [
      id,
      since !== undefined && since >= graceIso ? drop : 0,
    ]),
  );
}

function usageSince(since: Date): number {
  const sinceIso = utcIso(since);
  const graceIso = utcIso(new Date(since.getTime() - BASELINE_GRACE_MS));
  const rows = readRows();
  // 기간 직전 마지막 스냅샷 1개를 포함해야 기간 경계의 감소분을 놓치지 않는다.
  // 다만 유예 시간보다 오래된 기준점은 빼서 앱 밖에서 쓴 양을 기간에 넣지 않는다
  const inRange = rows.filter((r) => r.createdAt >= sinceIso);
  const before = rows.filter((r) => r.createdAt < sinceIso && r.createdAt >= graceIso);
  const baseline = before.length > 0 ? before[before.length - 1] : undefined;
  const selected = baseline ? [baseline, ...inRange] : inRange;
  return anlasUsageFromSnapshots(selected, breakDrops(graceIso));
}

function utcIso(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function anlasUsage(now = new Date()): { today: number; week: number } {
  return {
    today: usageSince(startOfDay(now)),
    week: usageSince(new Date(now.getTime() - 7 * 24 * 3600 * 1000)),
  };
}

/** 테스트용 — 로그를 전부 지운다. */
export function clearAnlasLog(): void {
  storageSet(LOG_KEY, "[]");
  storageSet(BREAKS_KEY, "[]");
  storageSet(LAST_BY_ACCOUNT_KEY, "{}");
}
