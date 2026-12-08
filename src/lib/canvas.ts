// 캔버스 데이터 모델 (로컬 전용 — 서버 저장 없음).
// 노드/연결은 export v2 JSON의 nodes[]/connections[]와 같은 모양으로 만든다.
// 개인 작품 데이터는 들어 있지 않다. 기본 제목은 "새 스토리" 같은 일반 이름이다.

import { NODE_TYPES } from "./nodeTypes";
import type { NodeTypeId } from "./nodeTypes";
import { countTokensTotal } from "./tokenizer";
import type { TokenCount } from "./tokenizer";

export interface CanvasNodeEntry {
  [key: string]: string;
}

/**
 * 트리거 조건 블록 (export v2의 conditionBlocks).
 * 이 앱에는 조건 편집기가 없어서, 가져온 JSON의 조건을 그대로 보관했다가
 * 내보낼 때 다시 쓰는 용도다. 새로 만든 트리거는 조건이 없어서
 * 내보낼 때 기본값(equal + 처음 값)으로 채워진다.
 */
export interface TriggerCondition {
  variableName: string;
  variableType: string;
  numberCondition: string;
  numberValue: number;
  booleanValue: boolean;
  stringValue: string;
  variableNodeUid: string;
}

/**
 * 스토리 노드에 적용된 공통 부분의 스냅샷.
 * 오른쪽 공통 패널을 고쳐도 노드는 이 스냅샷을 유지한다. 적용하기를 눌러야 바뀐다.
 */
export interface AppliedCommon {
  coreContext: string;
  text: string;
  hash: string;
}

/** 공통 부분을 자기만의 부분 맨 앞에 붙인다. 둘 다 비어 있으면 ""이다. */
export function mergeCommonText(common: string, own: string): string {
  if (!common) return own;
  if (!own) return common;
  return `${common}\n\n${own}`;
}

export interface CanvasNode {
  uid: string;
  hash: string;
  type: NodeTypeId;
  x: number;
  y: number;
  title: string;
  /** 타입별 텍스트 필드 (coreContext, text, prologue 등).
   *  스토리 노드에서는 중요 정보/전체 스토리의 "자기만의 부분"만 들어 있다.
   *  합쳐진 전체 내용은 effectiveStoryField(공통 + 자기만의 부분)로 본다. */
  fields: Record<string, string>;
  /** 스토리 노드에 적용된 공통 부분 스냅샷. 스토리 노드가 아니면 undefined. */
  appliedCommon?: AppliedCommon;
  /** lorebook / presetNote 항목. 키는 타입마다 다르다. */
  entries: CanvasNodeEntry[];
  /** 이미지 노드 태그. 실제 이미지는 Rplay 스토리 엔진에서 넣는다 (images[]는 빈 배열 유지). */
  tags: string[];
  /** 이미지 노드가 스탠딩 세트인지. 스탠딩은 standingImageSet에만 잇는다. */
  isStanding: boolean;
  /** 트리거 노드의 조건 블록 (가져온 JSON에서 보관한 것). 트리거가 아니면 undefined. */
  triggerConditions?: TriggerCondition[];
}

export interface CanvasConnection {
  uid: string;
  sourceNodeId: string;
  sourcePort: string;
  targetNodeId: string;
  targetPort: string;
}

export function makeUid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `node-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const HASH_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz0123456789";

export function makeHash(existing: Set<string>): string {
  for (;;) {
    let hash = "";
    for (let i = 0; i < 5; i++) {
      hash += HASH_CHARS[Math.floor(Math.random() * HASH_CHARS.length)];
    }
    if (!existing.has(hash)) return hash;
  }
}

export interface FieldDef {
  key: string;
  label: string;
  multiline: boolean;
  /** 토큰 한도 (가이드 기준). 없으면 한도 표시를 하지 않는다. */
  tokenLimit?: number;
  /** true면 권장 상한을 넘겨도 내보내기를 막지 않는 경고 수준이다. */
  softLimit?: boolean;
  options?: string[];
}

/**
 * 타입별 편집 필드 정의.
 * 한도 출처: RPLAY 캔버스 가이드.
 * - story coreContext 권장 상한 약 2,000 / text 30,000 / prologue 700 / prologueGuide 300
 *   (프롬프트 입력 확장 1단계당 coreContext 한도가 1200씩 늘어난다.
 *   유효 한도는 src/lib/advancedSettings.ts의 storyCoreContextLimit 참조)
 * - character coreContext 300 / text 30,000
 * - updateRule text 400
 * - lorebook 항목 text 300 (항목별)
 * - presetNote prompt 500 (항목별)
 * - choice text 150 / direction 25 (항목별)
 */
export const FIELD_DEFS: Record<NodeTypeId, FieldDef[]> = {
  story: [
    { key: "coreContext", label: "중요 정보", multiline: true, tokenLimit: 2000, softLimit: true },
    { key: "text", label: "전체 스토리", multiline: true, tokenLimit: 30000 },
    { key: "prologue", label: "시작 메시지", multiline: true, tokenLimit: 700 },
    { key: "prologueGuide", label: "시작 가이드", multiline: true, tokenLimit: 300 },
    { key: "creatorNotice", label: "제작자 안내", multiline: true },
    { key: "isStart", label: "시작 노드", multiline: false, options: ["true", "false"] },
    { key: "outputFormat", label: "출력 형식", multiline: false, options: ["chat", "visualNovel"] },
  ],
  character: [
    { key: "name", label: "이름", multiline: false },
    { key: "aliases", label: "별칭 (쉼표로 구분)", multiline: false },
    { key: "coreContext", label: "중요 정보", multiline: true, tokenLimit: 300 },
    { key: "text", label: "상세 설명", multiline: true, tokenLimit: 30000 },
    { key: "startingDialogue", label: "인물 첫 대사", multiline: true },
    { key: "hoverDescription", label: "호버 설명", multiline: false },
  ],
  user: [
    { key: "name", label: "이름", multiline: false },
    { key: "text", label: "유저 설정", multiline: true },
  ],
  image: [
    { key: "isStanding", label: "스탠딩 세트", multiline: false, options: ["true", "false"] },
  ],
  lorebook: [],
  presetNote: [],
  variable: [
    { key: "variableName", label: "변수 이름", multiline: false },
    { key: "variableType", label: "변수 형식", multiline: false, options: ["number", "boolean", "string"] },
    { key: "initValue", label: "처음 값", multiline: false },
  ],
  updateRule: [{ key: "text", label: "규칙 본문", multiline: true, tokenLimit: 400 }],
  trigger: [{ key: "text", label: "메모", multiline: true }],
  statusView: [
    { key: "statusMode", label: "상태창 모드", multiline: false, options: ["basic", "advanced"] },
    { key: "statusTitle", label: "상태창 제목", multiline: false },
    { key: "displayStates", label: "표시 항목 (한 줄에 하나, 이름: 값)", multiline: true },
    { key: "htmlContent", label: "HTML (고급 모드)", multiline: true },
  ],
  achievement: [
    { key: "achievementName", label: "업적 이름", multiline: false },
    { key: "description", label: "설명", multiline: true },
    { key: "hint", label: "힌트", multiline: false },
    { key: "isHidden", label: "숨김", multiline: false, options: ["true", "false"] },
  ],
  hub: [{ key: "text", label: "메모", multiline: true }],
  choice: [
    { key: "text", label: "선택지 작성 규칙", multiline: true, tokenLimit: 150 },
    { key: "directions", label: "방향 3개 (한 줄에 하나, 각 25토큰 이내)", multiline: true },
    { key: "initialChoices", label: "처음 선택지 (한 줄에 하나)", multiline: true },
  ],
};

/** 항목(매크로/프리셋) 편집기의 필드 정의. */
export const ENTRY_DEFS: Record<"lorebook" | "presetNote", FieldDef[]> = {
  lorebook: [
    { key: "key", label: "낱말 (| 로 구분, 항상이면 비움)", multiline: false },
    { key: "text", label: "내용", multiline: true, tokenLimit: 300 },
  ],
  presetNote: [
    { key: "title", label: "제목", multiline: false },
    { key: "description", label: "설명", multiline: false },
    { key: "prompt", label: "지시문", multiline: true, tokenLimit: 500 },
  ],
};

const DEFAULT_TITLES: Record<NodeTypeId, string> = {
  story: "새 스토리",
  character: "새 인물",
  user: "유저",
  image: "새 이미지",
  lorebook: "새 매크로 프롬프트",
  presetNote: "새 프리셋 노트",
  variable: "새 변수",
  updateRule: "새 업데이트 규칙",
  trigger: "새 트리거",
  statusView: "새 상태창",
  achievement: "새 업적",
  hub: "새 허브",
  choice: "새 선택지",
};

export function defaultFields(type: NodeTypeId): Record<string, string> {
  switch (type) {
    case "story":
      return {
        coreContext: "",
        text: "",
        prologue: "",
        prologueGuide: "",
        creatorNotice: "",
        isStart: "false",
        outputFormat: "chat",
      };
    case "character":
      return {
        name: "캐릭터 A",
        aliases: "",
        coreContext: "",
        text: "",
        startingDialogue: "",
        hoverDescription: "",
      };
    case "user":
      return { name: "{{user}}", text: "" };
    case "image":
      return { isStanding: "false" };
    case "variable":
      return { variableName: "새_변수", variableType: "number", initValue: "0" };
    case "updateRule":
      return { text: "" };
    case "trigger":
      return { text: "" };
    case "statusView":
      return { statusMode: "basic", statusTitle: "", displayStates: "", htmlContent: "" };
    case "achievement":
      return { achievementName: "", description: "", hint: "", isHidden: "false" };
    case "choice":
      return { text: "", directions: "", initialChoices: "" };
    case "hub":
      return { text: "" };
    default:
      return {};
  }
}

export function createNode(
  type: NodeTypeId,
  x: number,
  y: number,
  existingHashes: Set<string>,
  appliedCommon?: AppliedCommon,
): CanvasNode {
  return {
    uid: makeUid(),
    hash: makeHash(existingHashes),
    type,
    x: Math.round(x),
    y: Math.round(y),
    title: DEFAULT_TITLES[type],
    fields: defaultFields(type),
    appliedCommon: type === "story" ? appliedCommon : undefined,
    entries:
      type === "lorebook"
        ? [{ key: "", text: "" }]
        : type === "presetNote"
          ? [{ title: "", description: "", prompt: "" }]
          : [],
    tags: [],
    isStanding: false,
  };
}

/** 노드의 토큰 계산 대상 텍스트들을 모은다 (칸별).
 *  스토리 노드의 중요 정보/전체 스토리는 합쳐진 내용(적용된 공통 + 자기만의 부분)으로 센다. */
export function nodeTokenFields(
  node: CanvasNode,
  /** 프롬프트 입력 확장 단계를 적용한 스토리 중요 정보 유효 한도.
   *  없으면 FIELD_DEFS의 기본값(2000)을 쓴다. 스토리 coreContext에만 적용한다. */
  storyCoreContextLimit?: number,
): { key: string; label: string; text: string; limit?: number; softLimit?: boolean }[] {
  const out: { key: string; label: string; text: string; limit?: number; softLimit?: boolean }[] = [];
  for (const def of FIELD_DEFS[node.type]) {
    if (def.options) continue; // 선택형 필드는 토큰 계산 대상이 아니다.
    if (def.key === "name" || def.key === "aliases") continue; // 이름/별칭은 토큰 한도 대상이 아니다.
    const own = node.fields[def.key] ?? "";
    const text =
      node.type === "story" && (def.key === "coreContext" || def.key === "text")
        ? mergeCommonText(node.appliedCommon ? node.appliedCommon[def.key] : "", own)
        : own;
    const limit =
      node.type === "story" && def.key === "coreContext" && storyCoreContextLimit !== undefined
        ? storyCoreContextLimit
        : def.tokenLimit;
    out.push({
      key: def.key,
      label: def.label,
      text,
      limit,
      softLimit: def.softLimit,
    });
  }
  if (node.type === "lorebook") {
    node.entries.forEach((entry, i) => {
      out.push({
        key: `entry[${i}].text`,
        label: `항목 ${i + 1} 내용`,
        text: entry.text ?? "",
        limit: 300,
      });
    });
  }
  if (node.type === "presetNote") {
    node.entries.forEach((entry, i) => {
      out.push({
        key: `entry[${i}].prompt`,
        label: `항목 ${i + 1} 지시문`,
        text: entry.prompt ?? "",
        limit: 500,
      });
    });
  }
  if (node.type === "choice") {
    (node.fields.directions ?? "")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .forEach((line, i) => {
        out.push({
          key: `directions[${i}]`,
          label: `방향 ${i + 1}`,
          text: line,
          limit: 25,
        });
      });
  }
  return out;
}

/** 노드 전체 토큰 수 (칸별 합계). */
export function nodeTotalTokens(node: CanvasNode): TokenCount {
  return countTokensTotal(nodeTokenFields(node).map((f) => f.text));
}

/** 노드 표시 이름: 스토리/인물은 title, 인물은 name이 있으면 name을 쓴다. */
export function nodeDisplayName(node: CanvasNode): string {
  if (node.type === "character" && node.fields.name) return node.fields.name;
  if (node.type === "user") return "{{user}}";
  return node.title || node.type;
}

// --- 포트 위치 (카드 렌더링과 같은 상수를 쓴다) ---

export const NODE_CARD_WIDTH = 208;
export const NODE_PORT_ROW_HEIGHT = 20;
export const NODE_HEADER_HEIGHT = 30;
/** 타입 라벨 줄 높이. */
export const NODE_TYPE_LABEL_HEIGHT = 15;
/** 내용 미리보기 블록 높이 (3줄). */
export const NODE_PREVIEW_HEIGHT = 44;
/** 포트 행 영역이 시작하는 y (헤더 + 타입 라벨 + 미리보기 + 상단 여백). */
export const NODE_PORTS_TOP =
  NODE_HEADER_HEIGHT + NODE_TYPE_LABEL_HEIGHT + NODE_PREVIEW_HEIGHT + 2; // 91

/** 카드 안에 보여줄 내용 미리보기 텍스트 (프롬프트/본문 일부).
 *  스토리 노드는 합쳐진 내용(적용된 공통 + 자기만의 부분)으로 본다 —
 *  공통을 적용하면 카드 미리보기에도 공통이 보여서 "적용됨"이 눈에 보인다. */
export function nodePreviewText(node: CanvasNode): string {
  const f = node.fields;
  switch (node.type) {
    case "story": {
      const text = mergeCommonText(node.appliedCommon?.text ?? "", f.text ?? "");
      if (text) return text;
      return mergeCommonText(node.appliedCommon?.coreContext ?? "", f.coreContext ?? "");
    }
    case "character":
      return f.coreContext || f.text || "";
    case "presetNote":
      return node.entries.map((e) => e.prompt ?? "").filter(Boolean).join(" / ");
    case "lorebook":
      return node.entries.map((e) => e.text ?? "").filter(Boolean).join(" / ");
    case "variable":
      return f.variableName ? `${f.variableName} = ${f.initValue ?? ""}` : "";
    case "image":
      return node.tags.length > 0 ? node.tags.join(", ") : "";
    case "achievement":
      return f.description || f.achievementName || "";
    case "choice":
      return f.text || f.directions || "";
    case "statusView":
      return f.statusTitle || f.displayStates || "";
    default:
      return f.text || f.coreContext || "";
  }
}

/** 허브가 현재 싣고 있는 타입들 (허브로 들어온 연결의 출발 타입). */
export function hubCarriedTypes(
  node: CanvasNode,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): string[] {
  if (node.type !== "hub") return [];
  const types: string[] = [];
  for (const conn of connections) {
    if (conn.targetNodeId !== node.uid) continue;
    const source = nodes.find((n) => n.uid === conn.sourceNodeId);
    if (!source) continue;
    const t = outputTypeOf(source, conn.sourcePort, nodes, connections);
    if (t && !types.includes(t)) types.push(t);
  }
  return types;
}

/** 노드의 출력 포트 목록. 허브는 싣고 있는 타입마다 hubOutput_<type>을 만든다. */
export function outputPortsOf(
  node: CanvasNode,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): { port: string; type: string }[] {
  if (node.type === "hub") {
    return hubCarriedTypes(node, nodes, connections).map((t) => ({
      port: `hubOutput_${t}`,
      type: t,
    }));
  }
  const def = NODE_TYPES[node.type];
  return def.outputs.map((o) => ({
    port: o.port,
    type: o.accepts[0] ?? o.port,
  }));
}

/** 출력 포트가 내보내는 타입. 허브는 hubOutput_<type>에서 타입을 읽는다. */
export function outputTypeOf(
  node: CanvasNode,
  port: string,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): string | null {
  const found = outputPortsOf(node, nodes, connections).find((p) => p.port === port);
  return found ? found.type : null;
}

/** 입력 포트 목록 (허브는 hubInput 하나). */
export function inputPortsOf(node: CanvasNode): { port: string; accepts: string[] }[] {
  return NODE_TYPES[node.type].inputs.map((p) => ({ port: p.port, accepts: p.accepts }));
}

/** 카드 안에서 포트 점의 상대 위치. 입력은 왼쪽 경계선, 출력은 오른쪽 경계선 (둘 다 미리보기 아래부터). */
export function portAnchor(
  node: CanvasNode,
  dir: "input" | "output",
  index: number,
): { x: number; y: number } {
  void node;
  void dir;
  const y = NODE_PORTS_TOP + index * NODE_PORT_ROW_HEIGHT + NODE_PORT_ROW_HEIGHT / 2;
  return { x: dir === "input" ? 0 : NODE_CARD_WIDTH, y };
}
