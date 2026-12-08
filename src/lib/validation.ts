// 연결 검증 (포트 타입 + 한도).
// 기준: MCP describe_node_types (src/lib/nodeTypes.ts) + RPLAY 캔버스 가이드.
// 허브를 거친 연결도 스토리 노드 한도에 포함되므로, 변수 한도는 허브/규칙/트리거를
// 거쳐 도달 가능한 변수까지 세어 확인한다 (허브 체인 최대 3단).

import { NODE_TYPES } from "./nodeTypes";
import {
  hubCarriedTypes,
  inputPortsOf,
  outputTypeOf,
} from "./canvas";
import type { CanvasConnection, CanvasNode } from "./canvas";

export interface ConnectCheck {
  ok: boolean;
  reason?: string;
}

/** 스토리 노드에 도달 가능한 변수 노드 수 (직접 + 규칙/트리거/허브 경유, 최대 3단). */
export function reachableVariableCount(
  storyId: string,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
  extra?: CanvasConnection,
): number {
  const conns = extra ? [...connections, extra] : connections;
  const byId = new Map(nodes.map((n) => [n.uid, n]));
  // story에서 나가는 간선: story -> (trigger/output) 방향이 아니라,
  // 스토리 한도는 "스토리에 연결되는" 노드 기준이다. 연결 그래프를 무방향으로
  // 보고 스토리에서 3단 이내에 있는 변수 노드를 센다.
  const adj = new Map<string, string[]>();
  for (const c of conns) {
    if (!adj.has(c.sourceNodeId)) adj.set(c.sourceNodeId, []);
    if (!adj.has(c.targetNodeId)) adj.set(c.targetNodeId, []);
    adj.get(c.sourceNodeId)!.push(c.targetNodeId);
    adj.get(c.targetNodeId)!.push(c.sourceNodeId);
  }
  const seen = new Set<string>([storyId]);
  const variables = new Set<string>();
  let frontier = [storyId];
  for (let depth = 0; depth < 3; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (seen.has(nb)) continue;
        seen.add(nb);
        next.push(nb);
        const node = byId.get(nb);
        if (node && node.type === "variable") variables.add(nb);
      }
    }
    frontier = next;
  }
  return variables.size;
}

/** 스토리에서 허브 체인 깊이 (허브끼리 잇는 경우 최대 3단). */
function hubChainDepth(
  hubId: string,
  nodes: CanvasNode[],
  connections: CanvasConnection[],
): number {
  const byId = new Map(nodes.map((n) => [n.uid, n]));
  let depth = 1;
  let current = hubId;
  const seen = new Set<string>([hubId]);
  for (let i = 0; i < 4; i++) {
    const into = connections.find(
      (c) => c.targetNodeId === current && byId.get(c.sourceNodeId)?.type === "hub",
    );
    if (!into || seen.has(into.sourceNodeId)) break;
    seen.add(into.sourceNodeId);
    depth += 1;
    current = into.sourceNodeId;
  }
  return depth;
}

export function canConnect(
  nodes: CanvasNode[],
  connections: CanvasConnection[],
  sourceNodeId: string,
  sourcePort: string,
  targetNodeId: string,
  targetPort: string,
): ConnectCheck {
  const source = nodes.find((n) => n.uid === sourceNodeId);
  const target = nodes.find((n) => n.uid === targetNodeId);
  if (!source || !target) return { ok: false, reason: "노드를 찾을 수 없다." };
  if (sourceNodeId === targetNodeId) {
    return { ok: false, reason: "같은 노드끼리는 연결할 수 없다." };
  }
  if (
    connections.some(
      (c) =>
        c.sourceNodeId === sourceNodeId &&
        c.sourcePort === sourcePort &&
        c.targetNodeId === targetNodeId &&
        c.targetPort === targetPort,
    )
  ) {
    return { ok: false, reason: "이미 연결돼 있다." };
  }

  const outType = outputTypeOf(source, sourcePort, nodes, connections);
  if (outType === null) {
    return { ok: false, reason: `출력 포트 ${sourcePort}를 찾을 수 없다.` };
  }
  const inPort = inputPortsOf(target).find((p) => p.port === targetPort);
  if (!inPort) {
    return { ok: false, reason: `입력 포트 ${targetPort}를 찾을 수 없다.` };
  }
  if (!inPort.accepts.includes(outType)) {
    return {
      ok: false,
      reason: `${outType} 타입은 ${targetPort} 포트에 이을 수 없다. (받는 타입: ${inPort.accepts.join(", ")})`,
    };
  }

  // 스탠딩 이미지 규칙: 스탠딩은 standingImageSet에만, 일반은 그 밖의 포트에만 잇는다.
  if (source.type === "image" && target.type === "character") {
    if (targetPort === "standingImageSet" && !source.isStanding) {
      return { ok: false, reason: "스탠딩 포트에는 스탠딩 이미지 노드만 이을 수 있다." };
    }
    if (targetPort !== "standingImageSet" && source.isStanding) {
      return { ok: false, reason: "스탠딩 이미지 노드는 standingImageSet에만 이을 수 있다." };
    }
  }

  // 입력 포트별 최대 연결 수.
  const targetDef = NODE_TYPES[target.type];
  const portDef = targetDef.inputs.find((p) => p.port === targetPort);
  if (portDef && portDef.maxConnections !== "unlimited") {
    const used = connections.filter(
      (c) => c.targetNodeId === targetNodeId && c.targetPort === targetPort,
    ).length;
    if (used >= portDef.maxConnections) {
      return {
        ok: false,
        reason: `${targetPort} 포트는 최대 ${portDef.maxConnections}개까지만 이을 수 있다.`,
      };
    }
  }

  // 허브 체인 최대 3단.
  if (target.type === "hub" && source.type === "hub") {
    if (hubChainDepth(targetNodeId, nodes, connections) >= 3) {
      return { ok: false, reason: "허브 연결은 최대 3단까지만 가능하다." };
    }
  }
  if (source.type === "hub" && target.type === "hub") {
    if (hubChainDepth(sourceNodeId, nodes, connections) >= 3) {
      return { ok: false, reason: "허브 연결은 최대 3단까지만 가능하다." };
    }
  }

  // 스토리 변수 한도 50개 (허브 경유 포함).
  if (target.type === "story" && outType === "variable") {
    const extra: CanvasConnection = {
      uid: "check",
      sourceNodeId,
      sourcePort,
      targetNodeId,
      targetPort,
    };
    if (reachableVariableCount(targetNodeId, nodes, connections, extra) > 50) {
      return { ok: false, reason: "스토리 노드당 변수 노드는 최대 50개까지만 연결할 수 있다." };
    }
  }
  if (source.type === "variable") {
    // 변수가 규칙/트리거/허브를 거쳐 스토리에 닿는 경우에도 한도를 확인한다.
    for (const story of nodes.filter((n) => n.type === "story")) {
      const extra: CanvasConnection = {
        uid: "check",
        sourceNodeId,
        sourcePort,
        targetNodeId,
        targetPort,
      };
      if (reachableVariableCount(story.uid, nodes, connections, extra) > 50) {
        return {
          ok: false,
          reason: `스토리 "${story.title}"의 변수 노드가 50개를 넘는다.`,
        };
      }
    }
  }

  // 허브가 싣고 있는 타입이 아직 없으면, 허브에서 나가는 연결은 만들 수 없다.
  if (source.type === "hub" && hubCarriedTypes(source, nodes, connections).length === 0) {
    return { ok: false, reason: "허브에 먼저 노드를 연결해야 허브에서 나갈 수 있다." };
  }

  return { ok: true };
}

/** 연결을 만들 수 있는 입력 포트인지 (하이라이트용): 타입만 본다. */
export function inputAccepts(
  nodes: CanvasNode[],
  connections: CanvasConnection[],
  sourceNodeId: string,
  sourcePort: string,
  targetNodeId: string,
  targetPort: string,
): boolean {
  const source = nodes.find((n) => n.uid === sourceNodeId);
  const target = nodes.find((n) => n.uid === targetNodeId);
  if (!source || !target) return false;
  const outType = outputTypeOf(source, sourcePort, nodes, connections);
  const inPort = inputPortsOf(target).find((p) => p.port === targetPort);
  if (outType === null || !inPort) return false;
  return inPort.accepts.includes(outType);
}
