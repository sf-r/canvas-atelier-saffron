// 메타데이터 바이브·레퍼런스 복원 — 기록/라이브러리 불러오기용.
// nais3-personal의 importMetadataVibes + metadata-store applyToMain과 동일 의미론:
// - 인코딩이 있는 바이브만 복원한다 (원본 이미지 없음 — 인코딩만으로 복원).
// - 켜진 바이브·레퍼런스를 전부 끄고 메타에 있는 것만 켠다 (메타 재현).
// - 같은 인코딩·같은 이미지를 가진 기존 항목은 새로 만들지 않고 재사용한다.
// - 인코딩 모델이 지금 모델과 다르면 그 바이브는 건너뛴다 (인코딩은 모델별이라
//   다른 모델에서는 쓸 수 없고, 원본 이미지가 없어 다시 인코딩할 수도 없다).
// 레퍼런스 복원은 nais3 메타데이터 적용에 없는 Atelier 고유 기능이다 (같은 의미론 적용).
// 직접 NAI 토큰 입력만 유지, Worker 백엔드 없음.

import type { NaiCharRefInput, NaiVibeInput } from "./nai";
import type { NaiHistoryCharRef, NaiHistoryVibe } from "./naiHistory";
import {
  makeThumbnail,
  newCharRefItem,
  snapshotCharRefImage,
  type NaiCharRefItem,
  type NaiVibeItem,
} from "./naiRefs";

/** 0~1로 자른다. 잘못된 값이면 기본값. */
export function clamp01(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : fallback;
}

/** 인페인트 접미사를 뗀 기본 모델 id (바이브 인코딩은 기본 모델 기준). */
export function baseModelOf(model: string): string {
  return model.replace(/-inpainting$/, "");
}

// ---------------------------------------------------------------------------
// 기록용 스냅샷 만들기 (생성 시점)
// ---------------------------------------------------------------------------

/** 켠 바이브 입력 + 원본 항목 → 기록에 남길 바이브 목록. 인코딩된 것만 남긴다. */
export function buildHistoryVibes(
  inputs: NaiVibeInput[],
  items: NaiVibeItem[],
  model: string,
): NaiHistoryVibe[] {
  const base = baseModelOf(model);
  const out: NaiHistoryVibe[] = [];
  inputs.forEach((input, i) => {
    if (!input.encodedVibeBase64) return;
    const item = items[i];
    out.push({
      name: item?.name || `메타데이터 바이브 ${out.length + 1}`,
      encoded: input.encodedVibeBase64,
      strength: clamp01(input.strength, 0.6),
      informationExtracted: clamp01(input.informationExtracted, 0.7),
      model: base,
      thumbnail: item?.thumbnail ?? "",
    });
  });
  return out;
}

/** 켠 레퍼런스 입력 + 원본 항목 → 기록에 남길 레퍼런스 목록 (스냅샷 포함). */
export async function buildHistoryCharRefs(
  inputs: NaiCharRefInput[],
  items: NaiCharRefItem[],
  snapshot: (
    imageBase64: string,
  ) => Promise<{ imageBase64: string; sha256: string }> = snapshotCharRefImage,
): Promise<NaiHistoryCharRef[]> {
  const out: NaiHistoryCharRef[] = [];
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    if (!input.imageBase64) continue;
    const item = items[i];
    let snap: { imageBase64: string; sha256: string };
    try {
      snap = await snapshot(input.imageBase64);
    } catch {
      // 이 항목 스냅샷 실패 — 기록에서만 빼고 생성은 계속한다.
      continue;
    }
    out.push({
      name: item?.name || `레퍼런스 ${out.length + 1}`,
      imageBase64: snap.imageBase64,
      imageSha256: snap.sha256,
      refType: input.referenceType,
      strength: clamp01(input.strength, 0.6),
      fidelity: clamp01(input.fidelity, 0.6),
      v5Strength: input.v5Strength,
      preferSameOutfit: input.preferSameOutfit,
    });
  }
  return out;
}

/** 씬 경로용 — 입력(인코딩·이미지)으로 현재 항목을 찾아 이름·썸네일을 붙인다.
 * 못 찾으면 null (그 항목은 스냅샷에서 뺀다 — 상태가 바뀐 경우). */
export function matchVibeItems(
  inputs: NaiVibeInput[],
  items: NaiVibeItem[],
): (NaiVibeItem | null)[] {
  return inputs.map((input) => {
    if (input.encodedVibeBase64) {
      const hit = items.find((item) =>
        Object.values(item.encoded ?? {}).some((e) => e.data === input.encodedVibeBase64),
      );
      if (hit) return hit;
    }
    if (input.imageBase64) {
      return items.find((item) => item.imageBase64 === input.imageBase64) ?? null;
    }
    return null;
  });
}

/** 씬 경로용 — 입력 이미지로 현재 항목을 찾는다. 못 찾으면 null. */
export function matchCharRefItems(
  inputs: NaiCharRefInput[],
  items: NaiCharRefItem[],
): (NaiCharRefItem | null)[] {
  return inputs.map((input) =>
    input.imageBase64
      ? (items.find((item) => item.imageBase64 === input.imageBase64) ?? null)
      : null,
  );
}

// ---------------------------------------------------------------------------
// 복원 계획 (순수 — DOM 없음)
// ---------------------------------------------------------------------------

export interface VibeRestorePlan {
  /** 재사용할 기존 항목 (id + 적용할 강도·정보량). */
  reuse: { id: string; strength: number; informationExtracted: number }[];
  /** 새로 만들 항목 (인코딩 전용 — 원본 이미지 없음). */
  create: NaiVibeItem[];
  /** 모델이 달라 건너뛴 바이브 수. */
  skipped: number;
}

/**
 * 메타 바이브 복원 계획 — nais3 importMetadataVibes와 동일:
 * 같은 인코딩을 가진 기존 항목은 재사용(강도는 메타 값, 정보량은 인코딩 당시 값),
 * 없으면 인코딩 전용 항목을 새로 만든다. 같은 인코딩이 두 번 나오면 두 번째는
 * 새로 만든다 (이미 쓴 항목은 다시 쓰지 않는다).
 */
export function planVibeRestore(
  current: NaiVibeItem[],
  meta: NaiHistoryVibe[],
  model: string,
): VibeRestorePlan {
  const base = baseModelOf(model);
  const plan: VibeRestorePlan = { reuse: [], create: [], skipped: 0 };
  const used = new Set<string>();
  meta.forEach((m, index) => {
    if (!m.encoded || baseModelOf(m.model ?? "") !== base) {
      plan.skipped++;
      return;
    }
    const strength = clamp01(m.strength, 0.6);
    const ie = clamp01(m.informationExtracted, 0.7);
    const match = current.find((item) => {
      if (used.has(item.id)) return false;
      return Object.values(item.encoded ?? {}).some((e) => e.data === m.encoded);
    });
    if (match) {
      const entry = Object.values(match.encoded ?? {}).find((e) => e.data === m.encoded);
      used.add(match.id);
      // 인코딩 당시 정보량으로 맞춘다 (nais3 reuse와 동일).
      plan.reuse.push({
        id: match.id,
        strength,
        informationExtracted: entry ? entry.ie : ie,
      });
      return;
    }
    const name = m.name || `메타데이터 바이브 ${index + 1}`;
    plan.create.push({
      id: `vibe-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
      name,
      imageBase64: "",
      thumbnail: m.thumbnail ?? "",
      enabled: true,
      strength,
      infoExtracted: ie,
      encoded: { [base]: { ie, data: m.encoded } },
    });
  });
  return plan;
}

/** 계획 적용 — 켜진 바이브를 전부 끄고 재사용·새 항목만 켠다. */
export function applyVibePlan(current: NaiVibeItem[], plan: VibeRestorePlan): NaiVibeItem[] {
  const reuseById = new Map(plan.reuse.map((r) => [r.id, r]));
  const next = current.map((item) => {
    const patch = reuseById.get(item.id);
    if (!patch) return item.enabled ? { ...item, enabled: false } : item;
    return {
      ...item,
      enabled: true,
      strength: patch.strength,
      infoExtracted: patch.informationExtracted,
    };
  });
  return [...next, ...plan.create];
}

export interface CharRefRestorePlan {
  /** 재사용할 기존 항목 (id + 적용할 설정). */
  reuse: {
    id: string;
    refType: NaiCharRefItem["refType"];
    strength: number;
    fidelity: number;
    v5Strength?: number;
    preferSameOutfit?: boolean;
  }[];
  /** 새로 만들 항목 (스냅샷 이미지 사용). */
  create: NaiCharRefItem[];
}

export interface CharRefRestoreDeps {
  snapshot?: (
    imageBase64: string,
  ) => Promise<{ imageBase64: string; sha256: string }>;
  thumbnail?: (imageBase64: string) => Promise<string>;
}

/**
 * 메타 레퍼런스 복원 계획 — 바이브와 같은 의미론:
 * 스냅샷 SHA-256이 같은 기존 항목은 재사용(설정은 메타 값으로),
 * 없으면 스냅샷 이미지로 새 항목을 만든다. 같은 이미지가 두 번 나오면
 * 두 번째는 새로 만든다.
 */
export async function planCharRefRestore(
  current: NaiCharRefItem[],
  meta: NaiHistoryCharRef[],
  deps: CharRefRestoreDeps = {},
): Promise<CharRefRestorePlan> {
  const snapshot = deps.snapshot ?? snapshotCharRefImage;
  const thumbnail = deps.thumbnail ?? makeThumbnail;
  const plan: CharRefRestorePlan = { reuse: [], create: [] };
  const used = new Set<string>();
  // 현재 항목의 스냅샷 해시 — 원본 바이트가 같으면 바로 맞추고, 아니면 스냅샷으로 맞춘다.
  const currentHashes = new Map<string, string>();
  for (const item of current) {
    if (!item.imageBase64) continue;
    // 메타 이미지와 바이트가 똑같으면 스냅샷 계산 없이 정확 일치로 가린다.
    if (meta.some((m) => m.imageBase64 === item.imageBase64)) continue;
    try {
      const snap = await snapshot(item.imageBase64);
      currentHashes.set(item.id, snap.sha256);
    } catch {
      // 스냅샷 실패한 항목은 재사용 매칭에서 빠진다.
    }
  }
  for (const m of meta) {
    const match = current.find((item) => {
      if (used.has(item.id)) return false;
      if (m.imageBase64 === item.imageBase64) return true;
      return currentHashes.get(item.id) === m.imageSha256;
    });
    if (match) {
      used.add(match.id);
      plan.reuse.push({
        id: match.id,
        refType: m.refType,
        strength: clamp01(m.strength, 0.6),
        fidelity: clamp01(m.fidelity, 0.6),
        v5Strength: m.v5Strength,
        preferSameOutfit: m.preferSameOutfit,
      });
      continue;
    }
    const thumb = await thumbnail(m.imageBase64).catch(() => "");
    const created = newCharRefItem(m.name || "레퍼런스", m.imageBase64, thumb);
    created.refType = m.refType;
    created.strength = clamp01(m.strength, 0.6);
    created.fidelity = clamp01(m.fidelity, 0.6);
    created.v5Strength = m.v5Strength;
    created.preferSameOutfit = m.preferSameOutfit;
    created.enabled = true;
    plan.create.push(created);
  }
  return plan;
}

/** 계획 적용 — 켜진 레퍼런스를 전부 끄고 재사용·새 항목만 켠다. */
export function applyCharRefPlan(
  current: NaiCharRefItem[],
  plan: CharRefRestorePlan,
): NaiCharRefItem[] {
  const reuseById = new Map(plan.reuse.map((r) => [r.id, r]));
  const next = current.map((item) => {
    const patch = reuseById.get(item.id);
    if (!patch) return item.enabled ? { ...item, enabled: false } : item;
    return {
      ...item,
      enabled: true,
      refType: patch.refType,
      strength: patch.strength,
      fidelity: patch.fidelity,
      v5Strength: patch.v5Strength,
      preferSameOutfit: patch.preferSameOutfit,
    };
  });
  return [...next, ...plan.create];
}
