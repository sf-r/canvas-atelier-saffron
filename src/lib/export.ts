// export v2 JSON 내보내기 (전체 구현).
// 기준: RPLAY 캔버스 가이드 「7. JSON 파일 구조 (export v2)」.
// 개인 작품 데이터는 들어 있지 않다. API 키는 어떤 경우에도 내보내지 않는다
// (키는 이 파일이 닿는 곳에 없다 — 개인 AI/NAI 키는 브라우저 저장소에만 있다).
//
// 내보내기 규칙:
// - sourceContentOid / sourceCanvasOid는 신규 캔버스에서 반드시 "" (가이드 「0」 규칙 4).
// - 이미지 노드는 태그 + 연결만 내보내고 images[]는 빈 배열로 유지한다.
//   실제 이미지는 Rplay 스토리 엔진에서 넣는다.
// - 스토리 노드는 합쳐진 전체 내용(적용된 공통 + 자기만의 부분)으로 나간다.
// - 토큰 수는 o200k_base로 계산해 채운다.

import type { CanvasConnection, CanvasNode } from "./canvas";
import { hubCarriedTypes, nodeTotalTokens } from "./canvas";
import { effectiveStoryField } from "./commonPanel";
import { NODE_TYPES } from "./nodeTypes";
import type { NodeTypeId } from "./nodeTypes";
import { countTokens } from "./tokenizer";

/** 캔버스 고급 설정 (ADV_CANVAS, 가이드 「7.1」 — 전부 기본값). */
export const ADV_CANVAS_SETTINGS = {
  disableDynamicMemory: false,
  disableAutoPlotCompression: false,
  disableMacroPromptInjections: false,
  disableDefaultContentPolicy: false,
  disableNarrativeInstructions: false,
  disableEmotionImageCue: false,
  disableSituationImageCue: false,
  liteMode: false,
  promptInputExpansionSteps: 0,
  disableDefaultSystemInstructions: false,
  disableDefaultOutputSpecification: false,
  disableDialogueCue: false,
  disableNarrationCue: false,
};

/** 스토리 고급 설정 (ADV_STORY — ADV_CANVAS에서 liteMode만 뺀 12개 키). */
export const ADV_STORY_SETTINGS = {
  disableDynamicMemory: false,
  disableAutoPlotCompression: false,
  disableMacroPromptInjections: false,
  disableDefaultContentPolicy: false,
  disableNarrativeInstructions: false,
  disableEmotionImageCue: false,
  disableSituationImageCue: false,
  promptInputExpansionSteps: 0,
  disableDefaultSystemInstructions: false,
  disableDefaultOutputSpecification: false,
  disableDialogueCue: false,
  disableNarrationCue: false,
};

/** nodes[]의 기본 name (가이드 「7.3」). */
export const NODE_EXPORT_NAMES: Record<NodeTypeId, string> = {
  story: "story-node",
  character: "character-node",
  user: "user-node",
  image: "image-node",
  lorebook: "macro-prompts-node",
  presetNote: "preset-note-node",
  variable: "variable-node",
  updateRule: "update-rule-node",
  trigger: "trigger-node",
  statusView: "status-view-node",
  achievement: "achievement-node",
  hub: "hub-node",
  choice: "choice-node",
};

// --- 포트 사전 (가이드 「7.5」 — 샘플 그대로 옮김) ---

export interface PortInfo {
  label: string;
  relation: string;
  index: number;
}

/** 출력 포트 정보: 노드 타입 + 출력 포트 이름 → 라벨/설명/인덱스. */
export const OUTPUT_PORT_INFO: Record<string, PortInfo> = {
  "story:trigger": { label: "story-port", relation: "이야기.", index: 0 },
  "character:character": { label: "character-port", relation: "캐릭터의 정보.", index: 0 },
  "user:user": { label: "character-port", relation: "사용자 캐릭터.", index: 0 },
  "image:imageSet": { label: "image-set-port", relation: "이미지 묶음.", index: 0 },
  "variable:variable": { label: "variable-port", relation: "변수 데이터.", index: 0 },
  "updateRule:updateRule": { label: "update-rule-port", relation: "변수 업데이트 규칙.", index: 0 },
  "lorebook:lorebook": { label: "macro-prompts-data", relation: "매크로 프롬프트 항목.", index: 0 },
  "presetNote:presetNote": { label: "preset-note-data", relation: "프리셋 노트 데이터.", index: 0 },
  "trigger:output": { label: "trigger-port", relation: "트리거 출력 포트.", index: 0 },
  "achievement:achievement": { label: "achievement-port", relation: "업적 데이터.", index: 0 },
  "statusView:statusView": { label: "status-view-port", relation: "상태창 뷰.", index: 0 },
  // 선택지 출력 포트도 가이드 「7.5」 표에 없다 (미확인). 입력 포트와 같은 라벨을 쓰고
  // 인덱스는 0으로 내보낸다. 내보내기 안내에 적는다.
  "choice:output": { label: "choice-port", relation: "", index: 0 },
  "externalLink:outputVariables": {
    label: "external-link-output-variables",
    relation: "External-link response variables.",
    index: 0,
  },
  "externalLink:story": {
    label: "external-link-story",
    relation: "The story this link runs for.",
    index: 1,
  },
};

/** 입력 포트 정보: 노드 타입 + 입력 포트 이름 → 라벨/설명/인덱스. */
export const INPUT_PORT_INFO: Record<string, PortInfo> = {
  "story:trigger": { label: "trigger-port", relation: "이야기가 시작되는 조건.", index: 0 },
  "story:characters": { label: "characters", relation: "이야기의 등장 인물.", index: 1 },
  "story:background": { label: "background-image", relation: "이야기의 배경 이미지.", index: 2 },
  "story:lorebook": { label: "macro-prompts", relation: "매크로 프롬프트 항목.", index: 3 },
  "story:updateRule": { label: "update-rule-port", relation: "변수 업데이트 규칙.", index: 4 },
  "story:statusView": { label: "status-view-port", relation: "상태창 뷰.", index: 5 },
  "story:achievement": { label: "achievement-port", relation: "스토리 업적.", index: 6 },
  "story:presetNote": { label: "preset-notes", relation: "프리셋 노트.", index: 7 },
  "story:externalLink": {
    label: "external-links",
    relation: "External links that run for this story.",
    index: 8,
  },
  // 선택지 입력 포트는 가이드 「7.5」 표에 없다 (미확인). MCP 노드 타입에는 있고
  // externalLink(8) 다음 순서이므로 인덱스 9로 내보낸다. 라벨/설명은 추정치라서
  // 내보내기 안내에 적는다.
  "story:choice": { label: "choice-port", relation: "", index: 9 },
  "character:emotionImageSet": {
    label: "emotion-image-port",
    relation: "인물 감정과 관련된 이미지 세트.",
    index: 0,
  },
  "character:situationImageSet": {
    label: "situation-image-port",
    relation: "인물 상황과 관련된 이미지 세트.",
    index: 1,
  },
  "character:standingImageSet": {
    label: "standing-image-port",
    relation: "비주얼 노벨 무대에 쓰는 인물 스탠딩 이미지 세트.",
    index: 2,
  },
  "updateRule:variable": { label: "variable-port", relation: "업데이트 규칙에 사용될 변수.", index: 0 },
  "trigger:story": { label: "story-port", relation: "이야기.", index: 0 },
  "trigger:variable": { label: "variable-port", relation: "트리거 조건에 사용될 변수.", index: 1 },
  "achievement:trigger": { label: "trigger-port", relation: "업적 달성 조건.", index: 0 },
  "hub:hubInput": { label: "hub-input", relation: "Hub grouping input.", index: 0 },
  "externalLink:inputVariables": {
    label: "external-link-input-variables",
    relation: "External-link request variables.",
    index: 0,
  },
  "variable:externalValue": {
    label: "external-link-value",
    relation: "External-link response value.",
    index: 0,
  },
  // 트리거 → 매크로/이미지/프리셋 활성화 입력. 받는 쪽 설명 문구는 가이드 「12」 미확인
  // 사항이라서 빈 문자열로 둔다.
  "lorebook:trigger": { label: "trigger-port", relation: "", index: 0 },
  "image:trigger": { label: "trigger-port", relation: "", index: 0 },
  "presetNote:trigger": { label: "trigger-port", relation: "", index: 0 },
};

/** 허브 출력 포트 정보. 인덱스는 허브가 받은 종류 순서(ORENTECH 샘플과 같은 규칙). */
export function hubOutputPortInfo(
  hubNode: CanvasNode,
  port: string,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): PortInfo {
  const type = port.replace(/^hubOutput_/, "");
  const carried = hubCarriedTypes(hubNode, nodes, connections);
  const index = carried.indexOf(type);
  return {
    label: port,
    relation: `All ${type} nodes in this hub.`,
    index: index >= 0 ? index : 0,
  };
}

function boolField(node: CanvasNode, key: string): boolean {
  return node.fields[key] === "true";
}

function splitLines(value: string): string[] {
  return value
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/** 변수 처음 값을 형식에 맞는 JSON 값으로 바꾼다 (숫자→숫자, 불린→불린, 문자열→문자열). */
export function variableInitValue(node: CanvasNode): string | number | boolean {
  const raw = (node.fields.initValue ?? "").trim();
  const type = node.fields.variableType ?? "number";
  if (type === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  }
  if (type === "boolean") return raw === "true";
  return raw;
}

/** 스토리 노드의 characterImageTagMap을 만든다.
 *  {인물 이름: [그 인물에 연결된 감정 + 상황 태그]}. 스탠딩 태그는 넣지 않는다. */
export function buildCharacterImageTagMap(
  story: CanvasNode,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): Record<string, string[]> {
  const byId = new Map(nodes.map((n) => [n.uid, n]));
  const map: Record<string, string[]> = {};
  // 스토리와 직접 연결된 인물 + 허브를 거쳐 연결된 인물까지 찾는다.
  const characterIds = new Set<string>();
  const visit = (id: string, depth: number) => {
    if (depth > 3) return;
    for (const c of connections) {
      if (c.targetNodeId !== id) continue;
      const src = byId.get(c.sourceNodeId);
      if (!src) continue;
      if (src.type === "character" || src.type === "user") {
        characterIds.add(src.uid);
      } else if (src.type === "hub") {
        visit(src.uid, depth + 1);
      }
    }
  };
  // 스토리의 characters 포트(직접 + 허브 경유)로 들어오는 인물만 본다.
  for (const c of connections) {
    if (c.targetNodeId !== story.uid || c.targetPort !== "characters") continue;
    const src = byId.get(c.sourceNodeId);
    if (!src) continue;
    if (src.type === "character" || src.type === "user") characterIds.add(src.uid);
    else if (src.type === "hub") visit(src.uid, 1);
  }
  for (const charId of characterIds) {
    const char = byId.get(charId);
    if (!char || char.type !== "character") continue;
    const tags = new Set<string>();
    for (const c of connections) {
      if (c.targetNodeId !== charId) continue;
      if (c.targetPort !== "emotionImageSet" && c.targetPort !== "situationImageSet") continue;
      const img = byId.get(c.sourceNodeId);
      if (!img || img.type !== "image") continue;
      for (const t of img.tags) tags.add(t);
    }
    const name = char.fields.name?.trim() || char.title;
    if (tags.size > 0) map[name] = [...tags];
  }
  return map;
}

/** 상황·배경 태그 분류 (tagCategorization).
 *  가이드 「4.12」: 상황·배경 태그만 분류한다. 이 앱에는 분류 정보가 없어서
 *  배경 + 상황 태그를 "공용" 분류 하나로 모은다. 감정·스탠딩 태그는 넣지 않는다. */
export function buildTagCategorization(
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): Record<string, unknown> {
  const byId = new Map(nodes.map((n) => [n.uid, n]));
  const tags = new Set<string>();
  for (const c of connections) {
    const target = byId.get(c.targetNodeId);
    const source = byId.get(c.sourceNodeId);
    if (!target || !source || source.type !== "image") continue;
    // 스토리 배경 포트에 이어진 이미지 = 배경 태그
    if (target.type === "story" && c.targetPort === "background") {
      for (const t of source.tags) tags.add(t);
    }
    // 인물 상황 포트에 이어진 이미지 = 상황 태그
    if (target.type === "character" && c.targetPort === "situationImageSet") {
      for (const t of source.tags) tags.add(t);
    }
  }
  const list = [...tags];
  if (list.length === 0) {
    return { categories: [], unassigned: [], byTag: {}, categoryDescriptions: {} };
  }
  const byTag: Record<string, string[]> = {};
  for (const t of list) byTag[t] = ["공용"];
  return {
    categories: [{ name: "공용", description: "언제든지 사용 가능", tags: list }],
    unassigned: [],
    byTag,
    categoryDescriptions: { 공용: "언제든지 사용 가능" },
  };
}

/** 트리거 조건 블록을 만든다. 이 앱에 저장된 조건이 있으면 그대로 쓰고,
 *  없으면 연결된 변수의 처음 값으로 기본 조건(equal)을 채운다.
 *  기본 조건은 Rplay 편집기에서 채워야 한다는 안내가 내보내기 화면에 뜬다. */
export function buildConditionBlocks(
  trigger: CanvasNode,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): Record<string, unknown>[] {
  const byId = new Map(nodes.map((n) => [n.uid, n]));
  const stored = new Map(
    (trigger.triggerConditions ?? []).map((c) => [c.variableNodeUid, c]),
  );
  const blocks: Record<string, unknown>[] = [];
  for (const c of connections) {
    if (c.targetNodeId !== trigger.uid || c.targetPort !== "variable") continue;
    const variable = byId.get(c.sourceNodeId);
    if (!variable || variable.type !== "variable") continue;
    const saved = stored.get(variable.uid);
    const type = variable.fields.variableType ?? "number";
    const init = variableInitValue(variable);
    if (saved) {
      blocks.push({
        variableOid: "",
        variableName: variable.fields.variableName ?? "",
        variableType: type,
        numberCondition: saved.numberCondition || "equal",
        numberValue: saved.numberValue ?? 0,
        booleanValue: saved.booleanValue ?? false,
        stringValue: saved.stringValue ?? "",
        variableNodeUid: variable.uid,
      });
    } else {
      blocks.push({
        variableOid: "",
        variableName: variable.fields.variableName ?? "",
        variableType: type,
        numberCondition: "equal",
        numberValue: typeof init === "number" ? init : 0,
        booleanValue: typeof init === "boolean" ? init : false,
        stringValue: typeof init === "string" ? init : "",
        variableNodeUid: variable.uid,
      });
    }
  }
  return blocks;
}

/** 노드 하나의 metadataSet 항목을 만든다. */
export function buildNodeMetadata(
  node: CanvasNode,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): Record<string, unknown> {
  const f = node.fields;
  const tokenCount = nodeTotalTokens(node).count;
  const base: Record<string, unknown> = {
    nodeUid: node.uid,
    type: node.type,
    title: node.title,
    text: f.text ?? "",
    tokenCount,
    originalContentOid: "",
    useTokenBlock: true,
  };

  switch (node.type) {
    case "story": {
      const coreContext = effectiveStoryField(node, "coreContext");
      const text = effectiveStoryField(node, "text");
      return {
        ...base,
        isStart: boolField(node, "isStart"),
        sort: 0,
        outputFormat: f.outputFormat === "visualNovel" ? "visualNovel" : "chat",
        coreContext,
        coreContextTokenCount: countTokens(coreContext).count,
        prologue: f.prologue ?? "",
        prologueTokenCount: countTokens(f.prologue ?? "").count,
        prologueGuide: f.prologueGuide ?? "",
        prologueGuideTokenCount: countTokens(f.prologueGuide ?? "").count,
        creatorNotice: f.creatorNotice ?? "",
        plotSummary: "",
        presetNoteNodes: [],
        characterImageTagMap: buildCharacterImageTagMap(node, nodes, connections),
        achievements: [],
        advancedSettings: JSON.stringify(ADV_STORY_SETTINGS),
        text,
      };
    }
    case "character": {
      return {
        ...base,
        image: "",
        imageUpdatedAt: 0,
        name: f.name ?? "",
        aliases: splitLines((f.aliases ?? "").replace(/,/g, "\n")),
        defaultStandingHash: "",
        coreContext: f.coreContext ?? "",
        coreContextTokenCount: countTokens(f.coreContext ?? "").count,
        priority: 0,
        simplifiedIntro: "",
        startingDialogue: f.startingDialogue ?? "",
        hiddenInPreview: false,
        hoverDescription: f.hoverDescription ?? "",
      };
    }
    case "user": {
      return { ...base, name: "{{user}}" };
    }
    case "image": {
      // isProfile: 감정 세트에 이어지면 true, 그 밖(상황·배경·스탠딩)은 false.
      // 여러 포트에 이어지면 감정 연결이 하나라도 있으면 true.
      let isProfile = false;
      for (const c of connections) {
        if (c.sourceNodeId !== node.uid) continue;
        const target = nodes.find((n) => n.uid === c.targetNodeId);
        if (target?.type === "character" && c.targetPort === "emotionImageSet") {
          isProfile = true;
        }
      }
      return {
        ...base,
        images: [],
        isProfile,
        isStanding: node.isStanding,
        standingSize: "normal",
        unlockSettings: {
          enableManualUnlock: false,
          manualUnlockPrice: 50,
          allowAutoUnlock: true,
        },
      };
    }
    case "lorebook": {
      return {
        ...base,
        entries: node.entries.map((e) => {
          const key = e.key ?? "";
          const always = key.trim() === "";
          return {
            key,
            patterns: always ? [] : key.split("|").map((s) => s.trim()).filter((s) => s !== ""),
            text: e.text ?? "",
            tokenCount: countTokens(e.text ?? "").count,
            priority: 1,
            durationTurns: always ? 1 : 5,
            activationMode: always ? "always" : "keyword",
            _id: "",
          };
        }),
      };
    }
    case "presetNote": {
      return {
        ...base,
        entries: node.entries.map((e) => ({
          emoji: e.emoji ?? "",
          title: e.title ?? "",
          description: e.description ?? "",
          prompt: e.prompt ?? "",
          tokenCount: countTokens(e.prompt ?? "").count,
          priority: e.priority ? Number(e.priority) || 3 : 3,
        })),
      };
    }
    case "variable": {
      return {
        ...base,
        variableName: f.variableName ?? "",
        variableType: f.variableType ?? "number",
        initValue: variableInitValue(node),
      };
    }
    case "updateRule": {
      return base;
    }
    case "trigger": {
      return { ...base, conditionBlocks: buildConditionBlocks(node, nodes, connections) };
    }
    case "statusView": {
      const basic = (f.statusMode ?? "basic") !== "advanced";
      const displayStates = basic
        ? splitLines(f.displayStates ?? "").map((line) => {
            const i = line.indexOf(":");
            if (i < 0) return [line, ""];
            return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
          })
        : [];
      return {
        ...base,
        statusMode: basic ? "basic" : "advanced",
        statusTitle: f.statusTitle ?? "",
        htmlContent: basic ? "" : (f.htmlContent ?? ""),
        viewWidth: basic ? 400 : 450,
        viewHeight: 800,
        autoSizeToContent: false,
        displayStates,
      };
    }
    case "achievement": {
      return {
        ...base,
        achievementName: f.achievementName ?? "",
        description: f.description ?? "",
        image: "",
        imageUpdatedAt: 0,
        rewards: [],
        priority: 0,
        isHidden: boolField(node, "isHidden"),
        hint: f.hint ?? "",
        rewardCredits: 0,
      };
    }
    case "hub": {
      return base;
    }
    case "choice": {
      return {
        ...base,
        directions: splitLines(f.directions ?? ""),
        initialChoices: splitLines(f.initialChoices ?? ""),
      };
    }
    default:
      return base;
  }
}

/** 연결 하나의 connections[] 항목을 만든다 (가이드 「7.5」 포트 사전). */
export function buildConnectionEntry(
  conn: CanvasConnection,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): Record<string, unknown> | null {
  const source = nodes.find((n) => n.uid === conn.sourceNodeId);
  const target = nodes.find((n) => n.uid === conn.targetNodeId);
  if (!source || !target) return null;
  const outInfo =
    source.type === "hub"
      ? hubOutputPortInfo(source, conn.sourcePort, nodes, connections)
      : OUTPUT_PORT_INFO[`${source.type}:${conn.sourcePort}`];
  const inInfo = INPUT_PORT_INFO[`${target.type}:${conn.targetPort}`];
  if (!outInfo || !inInfo) return null;
  return {
    uid: conn.uid,
    sourceNodeId: conn.sourceNodeId,
    sourceOutputPortName: conn.sourcePort,
    sourceOutputIndex: outInfo.index,
    sourceOutputLabel: outInfo.label,
    sourceOutputRelation: outInfo.relation,
    targetNodeId: conn.targetNodeId,
    targetInputPortName: conn.targetPort,
    targetInputIndex: inInfo.index,
    targetInputLabel: inInfo.label,
    targetInputRelation: inInfo.relation,
    // connectionType은 기본적으로 출발 노드의 타입이다 (허브 출발도 "hub").
    connectionType: source.type,
  };
}

export interface ExportV2Canvas {
  exportVersion: number;
  exportedAt: string;
  sourceContentOid: string;
  sourceCanvasOid: string;
  bucketRegion: string;
  canvas: Record<string, unknown>;
  storyChat: Record<string, unknown>;
  nodes: unknown[];
  connections: unknown[];
  annotations: unknown[];
  metadataSet: Record<string, unknown>;
}

/** 캔버스 전체를 export v2 문서로 만든다. */
export function buildExportV2(
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): ExportV2Canvas {
  const metadataSet: Record<string, unknown> = {};
  for (const n of nodes) {
    metadataSet[n.uid] = buildNodeMetadata(n, nodes, connections);
  }
  const exportedConnections = connections
    .map((c) => buildConnectionEntry(c, nodes, connections))
    .filter((c): c is Record<string, unknown> => c !== null);
  return {
    exportVersion: 2,
    exportedAt: new Date().toISOString(),
    // 서버 발급 ID는 신규 캔버스에서 반드시 빈 문자열로 둔다.
    sourceContentOid: "",
    sourceCanvasOid: "",
    bucketRegion: "ap-northeast-2",
    canvas: {
      canvasLanguage: "ko",
      compilerVersion: 3,
      imageTaggingMethod: 2,
      embeddingService: "openrouter",
      embeddingModel: "qwen/qwen3-embedding-8b",
      useKRJPGuidelines: false,
      tagCategorization: buildTagCategorization(nodes, connections),
    },
    storyChat: { advancedSettings: JSON.stringify(ADV_CANVAS_SETTINGS) },
    nodes: nodes.map((n) => ({
      uid: n.uid,
      hash: n.hash,
      coordinates: { x: n.x, y: n.y },
      name: NODE_EXPORT_NAMES[n.type],
      type: n.type,
    })),
    connections: exportedConnections,
    annotations: [],
    metadataSet,
  };
}

// 이미지 노드: 이 앱에서는 연결과 이미지 태그만 미리 만든다.
// images[] 항목은 업로드된 이미지 해시를 가리키므로, 새 캔버스에서는 빈 배열로 둔다.
// 실제 이미지는 Rplay 스토리 엔진에서 넣는다.
export const EMPTY_IMAGE_NODE_IMAGES: unknown[] = [];

// 노드 타입별 표시 이름 (검증 메시지용).
export function nodeTypeLabel(type: NodeTypeId): string {
  return NODE_TYPES[type]?.label ?? type;
}
