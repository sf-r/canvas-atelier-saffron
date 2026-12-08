// 오른쪽 공통 스토리 패널 — 공통 부분(중요 정보 + 전체 스토리) 데이터 모델.
// 로컬 전용 (서버 저장 없음). 개인 작품 데이터는 들어 있지 않다.
//
// 규칙 (사용자와 정한 내용):
// - 오른쪽 패널의 공통 부분은 각 스토리 노드 맨 앞에 붙는다.
// - 오른쪽 패널을 고쳐도 캔버스의 노드는 자동으로 안 바뀐다.
//   노드는 적용 시점의 공통을 스냅샷(appliedCommon)으로 갖고 있다.
// - 캔버스에서 노드를 직접 고치면 자기만의 부분만 바뀌고 오른쪽은 안 바뀐다.
// - 공통 패널 내용은 세션 동안만 저장한다 (sessionStorage).
//   앱을 껐다 켜면 비워진다. 페이지 새로고침(같은 세션) 때는 유지된다.
// - 적용하기는 아래 적용하기 버튼으로만 한다 (바로 교체 / 비교화면).

import type { CanvasNode } from "./canvas";
import { mergeCommonText } from "./canvas";

/** 오른쪽 패널에 있는 공통 부분 전체. */
export interface CommonTemplate {
  coreContext: string;
  text: string;
  /** 내용 해시. 공통 내용이 바뀌었는지 판정하는 데 쓴다. */
  hash: string;
}

/** 한 스토리 노드에 적용된 공통 부분의 스냅샷. */
export interface AppliedCommon {
  coreContext: string;
  text: string;
  hash: string;
}

export const COMMON_TEMPLATE_STORAGE_KEY = "canvas-atelier-common-template";

export const DEFAULT_COMMON_TEMPLATE: CommonTemplate = {
  coreContext: "",
  text: "",
  hash: computeCommonHash("", ""),
};

/** 공통 내용의 해시 (짧은 djb2 hex). 버전 대신 쓴다. */
export function computeCommonHash(coreContext: string, text: string): string {
  const s = `${coreContext}\n---\n${text}`;
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function makeCommonTemplate(coreContext: string, text: string): CommonTemplate {
  return { coreContext, text, hash: computeCommonHash(coreContext, text) };
}

export function loadCommonTemplate(): CommonTemplate {
  try {
    // 이전 버전이 localStorage에 남긴 공통 템플릿은 더 이상 쓰지 않으니 지운다.
    // (지우지 않으면 구버전 내용이 디스크에 계속 남는다.)
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(COMMON_TEMPLATE_STORAGE_KEY);
    }
    if (typeof sessionStorage === "undefined") return { ...DEFAULT_COMMON_TEMPLATE };
    const raw = sessionStorage.getItem(COMMON_TEMPLATE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_COMMON_TEMPLATE };
    const parsed = JSON.parse(raw) as Partial<CommonTemplate>;
    const coreContext = parsed.coreContext ?? "";
    const text = parsed.text ?? "";
    return { coreContext, text, hash: computeCommonHash(coreContext, text) };
  } catch {
    return { ...DEFAULT_COMMON_TEMPLATE };
  }
}

export function saveCommonTemplate(template: CommonTemplate): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(
      COMMON_TEMPLATE_STORAGE_KEY,
      JSON.stringify({ coreContext: template.coreContext, text: template.text }),
    );
  } catch {
    // 저장 실패 시 무시한다.
  }
}

/** 템플릿을 노드에 찍을 스냅샷으로 바꾼다. */
export function snapshotCommon(template: CommonTemplate): AppliedCommon {
  return { coreContext: template.coreContext, text: template.text, hash: template.hash };
}

/** 스토리 노드의 실제(합쳐진) 중요 정보 / 전체 스토리. 공통이 맨 앞에 붙는다. */
export function effectiveStoryField(
  node: CanvasNode,
  key: "coreContext" | "text",
): string {
  if (node.type !== "story") return node.fields[key] ?? "";
  const common = node.appliedCommon ? node.appliedCommon[key] : "";
  return mergeCommonText(common, node.fields[key] ?? "");
}

/** 노드의 공통이 지금 오른쪽 패널과 다른지 (적용이 필요한지). */
export function isCommonOutdated(node: CanvasNode, template: CommonTemplate): boolean {
  if (node.type !== "story") return false;
  if (!node.appliedCommon) return template.coreContext !== "" || template.text !== "";
  return node.appliedCommon.hash !== template.hash;
}

/** 노드에 새 공통 스냅샷을 적용한다. 자기만의 부분(fields)은 그대로 둔다. */
export function applyCommonToNode(node: CanvasNode, template: CommonTemplate): CanvasNode {
  if (node.type !== "story") return node;
  return { ...node, appliedCommon: snapshotCommon(template) };
}

/**
 * 비교화면에서 합쳐진 내용을 다시 나눈다.
 * 합쳐진 내용이 새 공통으로 시작하면 앞부분을 공통으로 보고 뒷부분을 자기만의 부분으로 한다.
 * 공통으로 시작하지 않으면(사용자가 공통 부분을 고친 경우) 전체를 자기만의 부분으로 본다.
 * 그 경우에도 appliedCommon은 새 템플릿으로 찍히므로, 내보내기 시 공통이 앞에 한 번 더 붙는
 * 대신 자기만의 부분에 사용자가 고친 내용이 그대로 들어간다. 이 동작은 비교화면에 안내한다.
 */
export function splitMergedStoryField(merged: string, common: string): string {
  if (!common) return merged;
  const mergedTrimmed = merged.replace(/^\s+/, "");
  const commonTrimmed = common.replace(/\s+$/, "");
  if (mergedTrimmed.startsWith(commonTrimmed)) {
    return mergedTrimmed.slice(commonTrimmed.length).replace(/^\s+/, "");
  }
  return merged;
}

/**
 * 비교화면 적용용으로 합쳐진 한 필드를 나눈다.
 * 합쳐진 내용이 템플릿 공통으로 시작하면 앞부분은 스냅샷으로, 뒷부분은 자기만의 부분으로 한다.
 * 공통으로 시작하지 않으면(사용자가 공통 부분을 고친 경우) 합쳐진 전체를 자기만의 부분으로 하고
 * 그 필드의 스냅샷은 빈 문자열로 한다. 이렇게 해야 내보내기(스냅샷 + 자기만의 부분) 시
 * 공통이 두 번 들어가지 않는다.
 */
export function splitMergedFieldForApply(
  merged: string,
  common: string,
): { own: string; snapshotPart: string } {
  if (!common) return { own: merged, snapshotPart: "" };
  const mergedTrimmed = merged.replace(/^\s+/, "");
  const commonTrimmed = common.replace(/\s+$/, "");
  if (mergedTrimmed.startsWith(commonTrimmed)) {
    return {
      own: mergedTrimmed.slice(commonTrimmed.length).replace(/^\s+/, ""),
      snapshotPart: common,
    };
  }
  return { own: merged, snapshotPart: "" };
}
