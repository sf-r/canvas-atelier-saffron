// MCP describe_node_types 기준 13종 노드 정의 (뼈대).
// 실제 MCP 값을 참고해 하드코딩했다. 개인 작품 데이터는 들어 있지 않다.

export type NodeTypeId =
  | "story"
  | "character"
  | "user"
  | "image"
  | "lorebook"
  | "presetNote"
  | "variable"
  | "updateRule"
  | "trigger"
  | "statusView"
  | "achievement"
  | "hub"
  | "choice";

export interface NodePort {
  port: string;
  accepts: string[];
  maxConnections: number | "unlimited";
  note?: string;
}

export interface NodeTypeDef {
  id: NodeTypeId;
  label: string;
  creatable: boolean;
  inputs: NodePort[];
  outputs: NodePort[];
  /** 스토리 노드 기준 한도 등, 해당 타입에만 있는 제한 */
  limits?: Record<string, number>;
  /** 토큰 한도 (가이드 기준). 숫자는 상한 토큰 수 */
  tokenLimits?: Record<string, number>;
}

export const NODE_TYPES: Record<NodeTypeId, NodeTypeDef> = {
  story: {
    id: "story",
    label: "스토리",
    creatable: true,
    inputs: [
      { port: "trigger", accepts: ["trigger"], maxConnections: "unlimited" },
      {
        port: "characters",
        accepts: ["character", "user"],
        maxConnections: "unlimited",
      },
      { port: "background", accepts: ["image"], maxConnections: "unlimited" },
      { port: "lorebook", accepts: ["lorebook"], maxConnections: "unlimited" },
      { port: "updateRule", accepts: ["updateRule"], maxConnections: 7 },
      { port: "statusView", accepts: ["statusView"], maxConnections: 1 },
      {
        port: "achievement",
        accepts: ["achievement"],
        maxConnections: "unlimited",
      },
      { port: "presetNote", accepts: ["presetNote"], maxConnections: 10 },
      {
        port: "externalLink",
        accepts: ["externalLink"],
        maxConnections: 2,
        note: "External Link partners only",
      },
      { port: "choice", accepts: ["choice"], maxConnections: 1 },
    ],
    outputs: [{ port: "trigger", accepts: ["story"], maxConnections: "unlimited" }],
    limits: { updateRule: 7, variable: 50, presetNote: 10, statusView: 1, choice: 1 },
    tokenLimits: {
      coreContext: 2000,
      text: 30000,
      prologue: 700,
      prologueGuide: 300,
    },
  },
  character: {
    id: "character",
    label: "인물",
    creatable: true,
    inputs: [
      { port: "emotionImageSet", accepts: ["image"], maxConnections: "unlimited" },
      { port: "situationImageSet", accepts: ["image"], maxConnections: "unlimited" },
      { port: "standingImageSet", accepts: ["image"], maxConnections: "unlimited" },
      {
        port: "speechStyle",
        accepts: ["text"],
        maxConnections: 1,
        note: "legacy port, no new connections",
      },
    ],
    outputs: [{ port: "character", accepts: ["character"], maxConnections: "unlimited" }],
    tokenLimits: { coreContext: 300, text: 30000 },
  },
  user: {
    id: "user",
    label: "유저",
    creatable: true,
    inputs: [],
    outputs: [{ port: "user", accepts: ["user"], maxConnections: "unlimited" }],
  },
  image: {
    id: "image",
    label: "이미지",
    creatable: true,
    inputs: [
      { port: "trigger", accepts: ["trigger"], maxConnections: "unlimited" },
    ],
    outputs: [{ port: "imageSet", accepts: ["image"], maxConnections: "unlimited" }],
  },
  lorebook: {
    id: "lorebook",
    label: "매크로 프롬프트",
    creatable: true,
    inputs: [{ port: "trigger", accepts: ["trigger"], maxConnections: 1 }],
    outputs: [{ port: "lorebook", accepts: ["lorebook"], maxConnections: "unlimited" }],
    tokenLimits: { entry: 300 },
  },
  presetNote: {
    id: "presetNote",
    label: "프리셋 노트",
    creatable: true,
    inputs: [{ port: "trigger", accepts: ["trigger"], maxConnections: 1 }],
    outputs: [
      { port: "presetNote", accepts: ["presetNote"], maxConnections: "unlimited" },
    ],
    limits: { entries: 10 },
    tokenLimits: { prompt: 500 },
  },
  variable: {
    id: "variable",
    label: "변수",
    creatable: true,
    inputs: [
      {
        port: "externalValue",
        accepts: ["externalLinkValue"],
        maxConnections: "unlimited",
        note: "External Link partners only",
      },
    ],
    outputs: [{ port: "variable", accepts: ["variable"], maxConnections: "unlimited" }],
  },
  updateRule: {
    id: "updateRule",
    label: "업데이트 규칙",
    creatable: true,
    inputs: [
      { port: "variable", accepts: ["variable"], maxConnections: "unlimited" },
    ],
    outputs: [
      { port: "updateRule", accepts: ["updateRule"], maxConnections: "unlimited" },
    ],
    tokenLimits: { text: 400 },
  },
  trigger: {
    id: "trigger",
    label: "트리거",
    creatable: true,
    inputs: [
      { port: "story", accepts: ["story"], maxConnections: "unlimited" },
      { port: "variable", accepts: ["variable"], maxConnections: "unlimited" },
    ],
    outputs: [{ port: "output", accepts: ["trigger"], maxConnections: "unlimited" }],
  },
  statusView: {
    id: "statusView",
    label: "상태창",
    creatable: true,
    inputs: [],
    outputs: [
      { port: "statusView", accepts: ["statusView"], maxConnections: "unlimited" },
    ],
  },
  achievement: {
    id: "achievement",
    label: "업적",
    creatable: true,
    inputs: [
      { port: "trigger", accepts: ["trigger"], maxConnections: "unlimited" },
    ],
    outputs: [
      { port: "achievement", accepts: ["achievement"], maxConnections: "unlimited" },
    ],
  },
  hub: {
    id: "hub",
    label: "허브",
    creatable: true,
    inputs: [
      {
        port: "hubInput",
        accepts: [
          "character",
          "user",
          "text",
          "image",
          "story",
          "lorebook",
          "trigger",
          "variable",
          "updateRule",
          "choice",
          "statusView",
          "achievement",
          "presetNote",
          "hub",
        ],
        maxConnections: "unlimited",
      },
    ],
    outputs: [],
    limits: { hubChain: 3 },
  },
  choice: {
    id: "choice",
    label: "선택지",
    creatable: true,
    inputs: [],
    outputs: [{ port: "output", accepts: ["choice"], maxConnections: "unlimited" }],
    tokenLimits: { text: 150, direction: 25 },
  },
};

export const NODE_TYPE_LIST: NodeTypeDef[] = Object.values(NODE_TYPES);

// MCP로는 만들 수 없는 타입 (참고용 — JSON 내보내기에서만 다룬다)
export const NON_CREATABLE_TYPES = ["relation", "text", "audio", "externalLink"];
