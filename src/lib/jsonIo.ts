// JSON 가져오기/내보내기 — 검증, 가져오기 파싱, 파일 저장/읽기.
// 내보내기 본문은 src/lib/export.ts(buildExportV2)가 만든다.
// 이 파일은 순수 로직 + 파일 저장만 담당한다. 서버 저장, 로그인, 백엔드는 없다.
// API 키는 이 파일이 닿는 곳에 없어서 내보내기 JSON에 들어갈 수 없다.

import { NODE_TYPES } from "./nodeTypes";
import type { NodeTypeId } from "./nodeTypes";
import {
  defaultFields,
  makeHash,
  nodeDisplayName,
  nodeTokenFields,
} from "./canvas";
import type { CanvasConnection, CanvasNode, TriggerCondition } from "./canvas";
import { effectiveStoryField } from "./commonPanel";
import { countTokens } from "./tokenizer";
import { isTauri } from "./naiSave";

/** 내보내기 파일 이름 (날짜_시간 붙임). */
export function exportFilename(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `canvas-atelier-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_` +
    `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.json`
  );
}

export interface ValidationIssue {
  severity: "error" | "warning";
  /** 문제가 있는 노드 (캔버스 전체 문제면 undefined). */
  nodeUid?: string;
  nodeName: string;
  message: string;
}

export interface ValidationResult {
  issues: ValidationIssue[];
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

function err(node: CanvasNode | null, message: string): ValidationIssue {
  return {
    severity: "error",
    nodeUid: node?.uid,
    nodeName: node ? nodeDisplayName(node) : "캔버스",
    message,
  };
}

function warn(node: CanvasNode | null, message: string): ValidationIssue {
  return {
    severity: "warning",
    nodeUid: node?.uid,
    nodeName: node ? nodeDisplayName(node) : "캔버스",
    message,
  };
}

/** 스토리에서 무방향으로 3단 이내에 있는 특정 타입 노드 수 (허브 경유 포함). */
export function reachableTypeCount(
  storyId: string,
  type: NodeTypeId,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): number {
  const byId = new Map(nodes.map((n) => [n.uid, n]));
  const adj = new Map<string, string[]>();
  for (const c of connections) {
    if (!adj.has(c.sourceNodeId)) adj.set(c.sourceNodeId, []);
    if (!adj.has(c.targetNodeId)) adj.set(c.targetNodeId, []);
    adj.get(c.sourceNodeId)!.push(c.targetNodeId);
    adj.get(c.targetNodeId)!.push(c.sourceNodeId);
  }
  const seen = new Set<string>([storyId]);
  const found = new Set<string>();
  let frontier = [storyId];
  for (let depth = 0; depth < 3; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (seen.has(nb)) continue;
        seen.add(nb);
        next.push(nb);
        if (byId.get(nb)?.type === type) found.add(nb);
      }
    }
    frontier = next;
  }
  return found.size;
}

/** 허브끼리 잇는 체인의 최대 깊이 (허브 → 허브 간선 따라). */
export function maxHubChainDepth(
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): number {
  const byId = new Map(nodes.map((n) => [n.uid, n]));
  const hubOut = new Map<string, string[]>();
  for (const c of connections) {
    if (byId.get(c.sourceNodeId)?.type === "hub" && byId.get(c.targetNodeId)?.type === "hub") {
      if (!hubOut.has(c.sourceNodeId)) hubOut.set(c.sourceNodeId, []);
      hubOut.get(c.sourceNodeId)!.push(c.targetNodeId);
    }
  }
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (visiting.has(id)) return 0; // 순환은 0으로 끊는다 (별도 오류는 연결 검증에서 다룬다).
    visiting.add(id);
    let best = 1;
    for (const next of hubOut.get(id) ?? []) {
      best = Math.max(best, 1 + depth(next));
    }
    visiting.delete(id);
    memo.set(id, best);
    return best;
  };
  let max = 0;
  for (const n of nodes) {
    if (n.type === "hub") max = Math.max(max, depth(n.uid));
  }
  return max;
}

function splitLines(value: string): string[] {
  return value
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/** 토큰 한도 검사 (nodeTokenFields 기준). softLimit(스토리 중요 정보 2,000 권장 상한 포함)은
 *  내보내기에서는 막는다 — 작업 중 상세 패널에서는 경고만 뜨지만,
 *  내보낼 때는 권장 상한을 넘긴 채로 Rplay에 가져가지 않게 차단한다.
 *  storyCoreContextLimit이 주어지면 스토리 중요 정보 한도로 그 값을 쓴다
 *  (프롬프트 입력 확장 단계 적용: 2000 + 단계 × 1200). */
function checkTokenLimits(
  node: CanvasNode,
  issues: ValidationIssue[],
  storyCoreContextLimit?: number,
): void {
  for (const f of nodeTokenFields(node, storyCoreContextLimit)) {
    if (f.limit === undefined) continue;
    const count = countTokens(f.text).count;
    if (count > f.limit) {
      issues.push(
        err(
          node,
          `${f.label}이(가) ${count}토큰으로 한도 ${f.limit}토큰을 넘었다` +
            (f.softLimit ? " (권장 상한)" : "") +
            ".",
        ),
      );
    }
  }
}

/** 내보내기 전 검증. 오류가 하나라도 있으면 내보내기를 막는다. */
export function validateCanvas(
  nodes: CanvasNode[],
  connections: CanvasConnection[],
  /** 프롬프트 입력 확장 단계를 적용한 스토리 중요 정보 유효 한도.
   *  없으면 기본값 2000을 쓴다. */
  storyCoreContextLimit?: number,
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const byId = new Map(nodes.map((n) => [n.uid, n]));

  if (nodes.length === 0) {
    issues.push(err(null, "내보낼 노드가 없다. 노드를 먼저 만들어 주세요."));
    return { issues, errors: issues, warnings: [] };
  }

  // 식별자 유일성.
  const uids = new Set<string>();
  const hashes = new Set<string>();
  for (const n of nodes) {
    if (uids.has(n.uid)) issues.push(err(n, "노드 uid가 중복됐다."));
    uids.add(n.uid);
    if (hashes.has(n.hash)) issues.push(err(n, "노드 hash가 중복됐다."));
    hashes.add(n.hash);
    if (n.x < 0 || n.y < 0) issues.push(err(n, "좌표에 음수가 있다."));
    if (!n.title.trim()) issues.push(warn(n, "표시 제목이 비어 있다."));
  }
  const connUids = new Set<string>();
  for (const c of connections) {
    if (connUids.has(c.uid)) issues.push(err(null, "연결 uid가 중복됐다."));
    connUids.add(c.uid);
    if (!byId.has(c.sourceNodeId) || !byId.has(c.targetNodeId)) {
      issues.push(err(null, "존재하지 않는 노드를 가리키는 연결이 있다."));
    }
  }

  // 시작 노드 수.
  const startCount = nodes.filter(
    (n) => n.type === "story" && n.fields.isStart === "true",
  ).length;
  if (startCount > 30) {
    issues.push(err(null, `시작 노드가 ${startCount}개로 한도 30개를 넘었다.`));
  }

  // 변수 이름 (중복·금지 문자·형식·처음 값).
  const varNames = new Map<string, CanvasNode>();
  for (const n of nodes) {
    if (n.type !== "variable") continue;
    const name = (n.fields.variableName ?? "").trim();
    if (!name) {
      issues.push(err(n, "변수 이름이 비어 있다."));
      continue;
    }
    if (name.includes("{") || name.includes("}")) {
      issues.push(err(n, `변수 이름 "${name}"에 { }를 쓸 수 없다.`));
    }
    const prev = varNames.get(name);
    if (prev) {
      issues.push(err(n, `변수 이름 "${name}"이(가) 다른 변수와 겹친다.`));
    } else {
      varNames.set(name, n);
    }
    const type = n.fields.variableType ?? "number";
    if (type !== "number" && type !== "boolean" && type !== "string") {
      issues.push(err(n, `변수 형식 "${type}"은 number/boolean/string 중 하나여야 한다.`));
      continue;
    }
    const init = (n.fields.initValue ?? "").trim();
    if (type === "number" && init !== "" && !Number.isFinite(Number(init))) {
      issues.push(err(n, `숫자 변수의 처음 값 "${init}"은 숫자가 아니다.`));
    }
    if (type === "boolean" && init !== "true" && init !== "false") {
      issues.push(err(n, `불린 변수의 처음 값은 true/false여야 한다 (지금: "${init}").`));
    }
    if (type === "string" && init.length > 100) {
      issues.push(err(n, `문자열 변수의 처음 값이 ${init.length}자로 100자 한도를 넘었다.`));
    }
  }

  // 노드별 필수 필드 + 토큰 한도.
  for (const n of nodes) {
    checkTokenLimits(n, issues, storyCoreContextLimit);
    const f = n.fields;
    switch (n.type) {
      case "story": {
        if ((f.outputFormat ?? "") !== "chat" && f.outputFormat !== "visualNovel") {
          issues.push(err(n, `출력 형식이 "${f.outputFormat ?? ""}"이다. chat/visualNovel 중 하나여야 한다.`));
        }
        const core = effectiveStoryField(n, "coreContext");
        const text = effectiveStoryField(n, "text");
        if (!core.trim() && !text.trim()) {
          issues.push(err(n, "중요 정보와 전체 스토리가 둘 다 비어 있다."));
        } else if (!core.trim()) {
          issues.push(warn(n, "중요 정보가 비어 있다."));
        }
        if (reachableTypeCount(n.uid, "updateRule", nodes, connections) > 7) {
          issues.push(err(n, "연결된 업데이트 규칙이 7개를 넘었다 (허브 경유 포함)."));
        }
        if (reachableTypeCount(n.uid, "variable", nodes, connections) > 50) {
          issues.push(err(n, "연결된 변수가 50개를 넘었다 (허브 경유 포함)."));
        }
        if (reachableTypeCount(n.uid, "presetNote", nodes, connections) > 10) {
          issues.push(err(n, "연결된 프리셋 노트가 10개를 넘었다 (허브 경유 포함)."));
        }
        if (reachableTypeCount(n.uid, "statusView", nodes, connections) > 1) {
          issues.push(err(n, "연결된 상태창이 1개를 넘었다 (허브 경유 포함)."));
        }
        if (reachableTypeCount(n.uid, "choice", nodes, connections) > 1) {
          issues.push(err(n, "연결된 선택지가 1개를 넘었다 (허브 경유 포함)."));
        }
        const hasCharacter = connections.some((c) => {
          if (c.targetNodeId !== n.uid || c.targetPort !== "characters") return false;
          const src = byId.get(c.sourceNodeId);
          return src?.type === "character" || src?.type === "user";
        });
        if (!hasCharacter) {
          issues.push(warn(n, "인물·유저가 연결되지 않았다."));
        }
        break;
      }
      case "character": {
        if (!(f.name ?? "").trim()) issues.push(err(n, "인물 이름이 비어 있다."));
        if (!(f.coreContext ?? "").trim()) issues.push(warn(n, "중요 정보가 비어 있다."));
        break;
      }
      case "image": {
        if (n.tags.length === 0) issues.push(warn(n, "이미지 태그가 없다. 태그 없이 내보내면 Rplay에서 이미지를 고를 수 없다."));
        break;
      }
      case "updateRule": {
        if (!(f.text ?? "").trim()) issues.push(err(n, "규칙 본문이 비어 있다."));
        break;
      }
      case "lorebook": {
        if (n.entries.length > 10) issues.push(err(n, `매크로 항목이 ${n.entries.length}개로 한도 10개를 넘었다.`));
        n.entries.forEach((e, i) => {
          if (!(e.text ?? "").trim()) issues.push(err(n, `매크로 항목 ${i + 1}의 내용이 비어 있다.`));
        });
        break;
      }
      case "presetNote": {
        if (n.entries.length > 10) issues.push(err(n, `프리셋 항목이 ${n.entries.length}개로 한도 10개를 넘었다.`));
        n.entries.forEach((e, i) => {
          if (!(e.prompt ?? "").trim()) issues.push(err(n, `프리셋 항목 ${i + 1}의 지시문이 비어 있다.`));
        });
        break;
      }
      case "choice": {
        if (!(f.text ?? "").trim()) issues.push(err(n, "선택지 작성 규칙이 비어 있다."));
        const dirs = splitLines(f.directions ?? "");
        if (dirs.length !== 3) {
          issues.push(err(n, `선택지 방향이 ${dirs.length}개이다. 3개가 필요하다 (빈 줄 없이).`));
        }
        const initials = splitLines(f.initialChoices ?? "");
        if (initials.length > 3) issues.push(err(n, `처음 선택지가 ${initials.length}개로 한도 3개를 넘었다.`));
        initials.forEach((line, i) => {
          if (line.length > 80) issues.push(err(n, `처음 선택지 ${i + 1}이(가) ${line.length}자로 80자 한도를 넘었다.`));
        });
        break;
      }
      case "achievement": {
        if (!(f.achievementName ?? "").trim()) issues.push(err(n, "업적 이름이 비어 있다."));
        break;
      }
      default:
        break;
    }
  }

  // 입력 포트별 최대 연결 수.
  for (const n of nodes) {
    for (const port of NODE_TYPES[n.type].inputs) {
      if (port.maxConnections === "unlimited") continue;
      const used = connections.filter(
        (c) => c.targetNodeId === n.uid && c.targetPort === port.port,
      ).length;
      if (used > port.maxConnections) {
        issues.push(
          err(n, `${port.port} 포트에 ${used}개가 이어져 한도 ${port.maxConnections}개를 넘었다.`),
        );
      }
    }
  }

  // 스탠딩 이미지 규칙.
  for (const c of connections) {
    const src = byId.get(c.sourceNodeId);
    const dst = byId.get(c.targetNodeId);
    if (!src || !dst) continue;
    if (src.type === "image" && dst.type === "character") {
      if (c.targetPort === "standingImageSet" && !src.isStanding) {
        issues.push(err(src, "스탠딩이 아닌 이미지 노드가 standingImageSet에 이어져 있다."));
      }
      if (c.targetPort !== "standingImageSet" && src.isStanding) {
        issues.push(err(src, "스탠딩 이미지 노드가 standingImageSet이 아닌 포트에 이어져 있다."));
      }
    }
  }

  // 허브 체인 최대 3단.
  if (maxHubChainDepth(nodes, connections) > 3) {
    issues.push(err(null, "허브 연결이 3단을 넘었다."));
  }

  // 트리거: 죽은 트리거 / 출발 스토리 없음 / 기본 조건 안내.
  for (const n of nodes) {
    if (n.type !== "trigger") continue;
    const outgoing = connections.some((c) => c.sourceNodeId === n.uid);
    if (!outgoing) issues.push(err(n, "출력이 어디에도 연결되지 않은 트리거이다 (죽은 트리거)."));
    const hasStory = connections.some((c) => {
      if (c.targetNodeId !== n.uid || c.targetPort !== "story") return false;
      return byId.get(c.sourceNodeId)?.type === "story";
    });
    if (!hasStory) issues.push(err(n, "출발 스토리가 연결되지 않았다 (스토리 → 트리거)."));
    if (!n.triggerConditions || n.triggerConditions.length === 0) {
      issues.push(
        warn(n, "조건이 기본값(equal + 처음 값)으로 내보내진다. Rplay 편집기에서 조건 값을 채워야 한다."),
      );
    }
  }

  // 비시작 스토리 도달 가능성 (시작 스토리에서 트리거 체인으로).
  const storyGraph = new Map<string, string[]>();
  for (const c of connections) {
    const src = byId.get(c.sourceNodeId);
    const dst = byId.get(c.targetNodeId);
    if (!src || !dst) continue;
    if (src.type === "story" && dst.type === "trigger") {
      if (!storyGraph.has(src.uid)) storyGraph.set(src.uid, []);
      storyGraph.get(src.uid)!.push(dst.uid);
    }
    if (src.type === "trigger" && dst.type === "story") {
      if (!storyGraph.has(src.uid)) storyGraph.set(src.uid, []);
      storyGraph.get(src.uid)!.push(dst.uid);
    }
  }
  const reached = new Set<string>();
  const queue = nodes
    .filter((n) => n.type === "story" && n.fields.isStart === "true")
    .map((n) => n.uid);
  for (const id of queue) reached.add(id);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of storyGraph.get(cur) ?? []) {
      if (!reached.has(next)) {
        reached.add(next);
        queue.push(next);
      }
    }
  }
  for (const n of nodes) {
    if (n.type === "story" && n.fields.isStart !== "true" && !reached.has(n.uid)) {
      issues.push(
        err(n, "어떤 시작 스토리에서도 트리거 체인으로 닿지 않는다. 시작 노드로 바꾸거나 트리거로 이어 주세요."),
      );
    }
  }

  // {{var_X}} / {{X}} 참조가 실제 변수를 가리키는지.
  const varNameSet = new Set(
    nodes.filter((n) => n.type === "variable").map((n) => (n.fields.variableName ?? "").trim()),
  );
  const checkVarRefs = (text: string, node: CanvasNode, label: string) => {
    for (const m of text.matchAll(/\{\{var_([^}]+)\}\}/g)) {
      const name = (m[1] ?? "").trim();
      if (name && !varNameSet.has(name)) {
        issues.push(err(node, `${label}에 없는 변수 {{var_${name}}}를 참조하고 있다.`));
      }
    }
  };
  for (const n of nodes) {
    if (n.type === "story") {
      checkVarRefs(effectiveStoryField(n, "coreContext"), n, "중요 정보");
      checkVarRefs(effectiveStoryField(n, "text"), n, "전체 스토리");
    }
    if (n.type === "updateRule") {
      checkVarRefs(n.fields.text ?? "", n, "규칙 본문");
    }
    if (n.type === "statusView") {
      for (const m of (n.fields.displayStates ?? "").matchAll(/\{\{([^}]+)\}\}/g)) {
        const name = (m[1] ?? "").trim();
        if (!name || name === "user") continue;
        if (!varNameSet.has(name)) {
          issues.push(err(n, `상태창 표시 항목에 없는 변수 {{${name}}}를 참조하고 있다.`));
        }
      }
    }
  }

  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  return { issues, errors, warnings };
}

// --- 가져오기 ---

export interface ImportResult {
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  /** 가져오지 못한 노드/연결 설명. */
  skipped: string[];
  /** 가져오기는 했지만 주의할 점. */
  warnings: string[];
}

const CREATABLE_TYPES = new Set(Object.keys(NODE_TYPES));

function asRecord(v: unknown): Record<string, unknown> | null {
  if (typeof v === "object" && v !== null && !Array.isArray(v)) {
    return v as Record<string, unknown>;
  }
  return null;
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string");
}

/** export v2 JSON 텍스트를 파싱해서 캔버스 노드/연결로 바꾼다.
 *  스토리 노드의 중요 정보/전체 스토리는 통째로 자기만의 부분으로 들어간다
 *  (JSON에는 공통 패널과 자기만의 부분이 나뉘어 있지 않다). 오른쪽 공통 패널은 바뀌지 않는다.
 *  외부 링크/관계/텍스트/오디오 노드는 이 앱에서 만들 수 없어서 가져오지 않고 건너뛴다.
 *  이미지 노드의 images[]는 파일이 아니라 해시라서 가져오지 않고, 태그만 유지한다. */
export function parseImportJson(text: string): ImportResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text) as unknown;
  } catch {
    throw new Error("JSON 파싱에 실패했다. 파일이 올바른 JSON인지 확인해 주세요.");
  }
  const root = asRecord(doc);
  if (!root) throw new Error("최상위가 객체가 아니다. export v2 JSON 파일을 넣어 주세요.");
  if (root.exportVersion !== 2) {
    throw new Error(`exportVersion이 ${String(root.exportVersion ?? "(없음)")}이다. export v2 JSON만 가져올 수 있다.`);
  }
  if (!Array.isArray(root.nodes)) throw new Error("nodes[]가 없다.");
  if (!Array.isArray(root.connections)) throw new Error("connections[]가 없다.");
  const metadataSet = asRecord(root.metadataSet) ?? {};

  const skipped: string[] = [];
  const warnings: string[] = [];
  const nodes: CanvasNode[] = [];
  const seenHashes = new Set<string>();
  const seenUids = new Set<string>();

  for (const raw of root.nodes as unknown[]) {
    const entry = asRecord(raw);
    if (!entry) {
      skipped.push("모양이 이상한 노드 항목 1개를 건너뛰었다.");
      continue;
    }
    const uid = asString(entry.uid);
    const type = asString(entry.type) as NodeTypeId;
    const title = asString(entry.title);
    if (!uid) {
      skipped.push("uid가 없는 노드 1개를 건너뛰었다.");
      continue;
    }
    if (seenUids.has(uid)) {
      skipped.push(`uid가 겹치는 노드 "${title || uid}"를 건너뛰었다.`);
      continue;
    }
    seenUids.add(uid);
    if (!CREATABLE_TYPES.has(type)) {
      skipped.push(
        `"${title || type}" (${type}) 노드는 이 앱에서 만들 수 없어서 가져오지 않았다 (외부 링크/관계/텍스트/오디오).`,
      );
      continue;
    }
    const meta = asRecord(metadataSet[uid]);
    if (!meta) {
      skipped.push(`"${title || type}" 노드는 metadataSet 항목이 없어서 건너뛰었다.`);
      continue;
    }
    const coords = asRecord(entry.coordinates);
    const x = Math.max(0, Math.round(Number(coords?.x ?? 0) || 0));
    const y = Math.max(0, Math.round(Number(coords?.y ?? 0) || 0));
    let hash = asString(entry.hash);
    if (!hash || seenHashes.has(hash)) {
      hash = makeHash(seenHashes);
    }
    seenHashes.add(hash);

    const node: CanvasNode = {
      uid,
      hash,
      type,
      x,
      y,
      title: asString(meta.title) || title || type,
      fields: defaultFields(type),
      entries: [],
      tags: [],
      isStanding: false,
    };
    const f = node.fields;
    const metaText = asString(meta.text);
    switch (type) {
      case "story": {
        // 합쳐진 전체 내용을 자기만의 부분으로 통째로 넣는다.
        f.coreContext = asString(meta.coreContext);
        f.text = metaText;
        f.prologue = asString(meta.prologue);
        f.prologueGuide = asString(meta.prologueGuide);
        f.creatorNotice = asString(meta.creatorNotice);
        f.isStart = meta.isStart === true ? "true" : "false";
        f.outputFormat = meta.outputFormat === "visualNovel" ? "visualNovel" : "chat";
        break;
      }
      case "character": {
        f.name = asString(meta.name);
        f.aliases = asStringArray(meta.aliases).join(", ");
        f.coreContext = asString(meta.coreContext);
        f.text = metaText;
        f.startingDialogue = asString(meta.startingDialogue);
        f.hoverDescription = asString(meta.hoverDescription);
        break;
      }
      case "user": {
        f.name = asString(meta.name) || "{{user}}";
        f.text = metaText;
        break;
      }
      case "image": {
        node.isStanding = meta.isStanding === true;
        f.isStanding = node.isStanding ? "true" : "false";
        const images = Array.isArray(meta.images) ? meta.images : [];
        if (images.length > 0) {
          warnings.push(
            `"${node.title}" 이미지 노드의 이미지 ${images.length}장은 파일이 아니라 해시라서 가져오지 않았다. 태그만 유지한다.`,
          );
        }
        const tags = new Set<string>();
        for (const img of images) {
          const rec = asRecord(img);
          if (rec) for (const t of asStringArray(rec.tags)) tags.add(t);
        }
        node.tags = [...tags];
        break;
      }
      case "lorebook": {
        const entries = Array.isArray(meta.entries) ? meta.entries : [];
        node.entries = entries.slice(0, 10).map((e) => {
          const rec = asRecord(e) ?? {};
          return { key: asString(rec.key), text: asString(rec.text) };
        });
        if (node.entries.length === 0) node.entries = [{ key: "", text: "" }];
        if (entries.length > 10) warnings.push(`"${node.title}" 매크로 항목이 10개를 넘어 앞 10개만 가져왔다.`);
        break;
      }
      case "presetNote": {
        const entries = Array.isArray(meta.entries) ? meta.entries : [];
        node.entries = entries.slice(0, 10).map((e) => {
          const rec = asRecord(e) ?? {};
          return {
            emoji: asString(rec.emoji),
            title: asString(rec.title),
            description: asString(rec.description),
            prompt: asString(rec.prompt),
            priority: rec.priority !== undefined ? String(rec.priority) : "",
          };
        });
        if (node.entries.length === 0) {
          node.entries = [{ title: "", description: "", prompt: "" }];
        }
        if (entries.length > 10) warnings.push(`"${node.title}" 프리셋 항목이 10개를 넘어 앞 10개만 가져왔다.`);
        break;
      }
      case "variable": {
        f.variableName = asString(meta.variableName);
        const vt = asString(meta.variableType);
        f.variableType = vt === "boolean" || vt === "string" ? vt : "number";
        f.initValue =
          meta.initValue === undefined || meta.initValue === null
            ? ""
            : String(meta.initValue);
        break;
      }
      case "updateRule": {
        f.text = metaText;
        break;
      }
      case "trigger": {
        f.text = metaText;
        const blocks = Array.isArray(meta.conditionBlocks) ? meta.conditionBlocks : [];
        node.triggerConditions = blocks
          .map((b) => asRecord(b))
          .filter((b): b is Record<string, unknown> => b !== null)
          .map((b) => {
            const vt = asString(b.variableType);
            return {
              variableName: asString(b.variableName),
              variableType: vt === "boolean" || vt === "string" ? vt : "number",
              numberCondition: asString(b.numberCondition) || "equal",
              numberValue: typeof b.numberValue === "number" ? b.numberValue : 0,
              booleanValue: b.booleanValue === true,
              stringValue: asString(b.stringValue),
              variableNodeUid: asString(b.variableNodeUid),
            } satisfies TriggerCondition;
          });
        break;
      }
      case "statusView": {
        f.statusMode = meta.statusMode === "advanced" ? "advanced" : "basic";
        f.statusTitle = asString(meta.statusTitle);
        f.htmlContent = asString(meta.htmlContent);
        const rows = Array.isArray(meta.displayStates) ? meta.displayStates : [];
        f.displayStates = rows
          .map((r) => {
            if (!Array.isArray(r)) return "";
            const cells = r.map((c) => String(c ?? ""));
            return cells.join(": ");
          })
          .filter((s) => s.trim() !== "")
          .join("\n");
        break;
      }
      case "achievement": {
        f.achievementName = asString(meta.achievementName);
        f.description = asString(meta.description);
        f.hint = asString(meta.hint);
        f.isHidden = meta.isHidden === true ? "true" : "false";
        break;
      }
      case "hub": {
        f.text = metaText;
        break;
      }
      case "choice": {
        f.text = metaText;
        f.directions = asStringArray(meta.directions).join("\n");
        f.initialChoices = asStringArray(meta.initialChoices).join("\n");
        break;
      }
      default:
        break;
    }
    nodes.push(node);
  }

  // 연결: 끝점이 둘 다 가져온 노드이고 포트가 존재하는 것만 살린다.
  const connections: CanvasConnection[] = [];
  const seenConns = new Set<string>();
  for (const raw of root.connections as unknown[]) {
    const entry = asRecord(raw);
    if (!entry) continue;
    const sourceId = asString(entry.sourceNodeId);
    const targetId = asString(entry.targetNodeId);
    const sourcePort = asString(entry.sourceOutputPortName);
    const targetPort = asString(entry.targetInputPortName);
    const key = `${sourceId}|${sourcePort}|${targetId}|${targetPort}`;
    if (seenConns.has(key)) continue;
    seenConns.add(key);
    const source = nodes.find((n) => n.uid === sourceId);
    const target = nodes.find((n) => n.uid === targetId);
    if (!source || !target) {
      skipped.push(`가져오지 않은 노드에 이어진 연결 1개를 건너뛰었다 (${sourcePort} → ${targetPort}).`);
      continue;
    }
    const sourceOk =
      source.type === "hub"
        ? sourcePort.startsWith("hubOutput_")
        : NODE_TYPES[source.type].outputs.some((o) => o.port === sourcePort);
    const targetOk = NODE_TYPES[target.type].inputs.some((p) => p.port === targetPort);
    if (!sourceOk || !targetOk) {
      skipped.push(
        `"${nodeDisplayName(source)}" → "${nodeDisplayName(target)}" 연결은 포트(${sourcePort} → ${targetPort})가 없어서 건너뛰었다.`,
      );
      continue;
    }
    connections.push({
      uid: asString(entry.uid) || `conn-${connections.length}-${Date.now()}`,
      sourceNodeId: sourceId,
      sourcePort,
      targetNodeId: targetId,
      targetPort,
    });
  }

  // 이미지 태그 복원: 내보내기 때 images[]는 빈 배열이라 태그가 직접 나가지 않는다.
  // 대신 characterImageTagMap(감정+상황 태그)과 tagCategorization(배경+상황 태그)에
  // 들어가 있으므로, 연결을 따라가서 다시 모은다. 어디에도 이어지지 않은 이미지나
  // 스탠딩 이미지의 태그는 export v2에 들어갈 곳이 없어서 복원되지 않는다
  // (가이드 「4.12」: 스탠딩 태그는 characterImageTagMap·tagCategorization에 넣지 않는다).
  const tagCat = asRecord(asRecord(root.canvas)?.tagCategorization);
  const commonTags = new Set<string>();
  const categories = Array.isArray(tagCat?.categories) ? (tagCat?.categories as unknown[]) : [];
  for (const c of categories) {
    const rec = asRecord(c);
    if (rec) for (const t of asStringArray(rec.tags)) commonTags.add(t);
  }
  for (const node of nodes) {
    if (node.type !== "image") continue;
    const tags = new Set<string>(node.tags);
    for (const c of connections) {
      if (c.sourceNodeId !== node.uid) continue;
      const target = nodes.find((n) => n.uid === c.targetNodeId);
      if (!target) continue;
      if (
        target.type === "character" &&
        (c.targetPort === "emotionImageSet" || c.targetPort === "situationImageSet")
      ) {
        const name = target.fields.name?.trim() || target.title;
        for (const n of nodes) {
          if (n.type !== "story") continue;
          const meta = asRecord(metadataSet[n.uid]);
          const map = asRecord(meta?.characterImageTagMap);
          if (map) for (const t of asStringArray(map[name])) tags.add(t);
        }
      }
      if (target.type === "story" && c.targetPort === "background") {
        for (const t of commonTags) tags.add(t);
      }
    }
    node.tags = [...tags];
  }

  return { nodes, connections, skipped, warnings };
}

// --- 파일 저장/읽기 ---

export type JsonSaveMethod = "tauri-folder" | "tauri-dialog" | "download";

export interface JsonSaveResult {
  method: JsonSaveMethod;
  path?: string;
}

/** 내보낸 JSON 텍스트를 파일로 저장한다.
 *  - Tauri + 이미지 저장 폴더 지정됨: 그 폴더에 바로 저장 (파일 이름 그대로).
 *  - Tauri + 폴더 미지정: 저장 다이얼로그.
 *  - 웹 또는 실패: 브라우저 다운로드. */
export async function saveExportJson(
  jsonText: string,
  filename: string,
  folder?: string,
): Promise<JsonSaveResult> {
  if (isTauri()) {
    try {
      const [{ save }, { writeFile }, { join }] = await Promise.all([
        import("@tauri-apps/plugin-dialog"),
        import("@tauri-apps/plugin-fs"),
        import("@tauri-apps/api/path"),
      ]);
      const bytes = new TextEncoder().encode(jsonText);
      if (folder && folder.trim()) {
        const path = await join(folder.trim(), filename);
        await writeFile(path, bytes);
        return { method: "tauri-folder", path };
      }
      const picked = await save({ defaultPath: filename });
      if (!picked) throw new Error("cancelled");
      await writeFile(picked, bytes);
      return { method: "tauri-dialog", path: picked };
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") {
        throw new Error("cancelled");
      }
      // 플러그인이 없거나 실패하면 다운로드로 폴백한다.
    }
  }
  const { downloadBlob } = await import("./director");
  downloadBlob(new Blob([jsonText], { type: "application/json" }), filename);
  return { method: "download" };
}

export function jsonSaveMethodLabel(result: JsonSaveResult): string {
  if (result.method === "tauri-folder") return `지정 폴더에 저장했다 (${result.path ?? ""})`;
  if (result.method === "tauri-dialog") return `저장했다 (${result.path ?? ""})`;
  return "다운로드로 저장했다 (지정 폴더 저장은 데스크톱 앱에서 된다).";
}
