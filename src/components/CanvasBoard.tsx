// 캔버스 보드: 노드 배치, 연결선, 드래그 연결, 팔레트 드롭.
// 연결선은 SVG 베지어 곡선으로 그린다.

import { useRef, useState } from "react";
import NodeCard from "./NodeCard";
import type { PendingOutput } from "./NodeCard";
import {
  inputPortsOf,
  outputPortsOf,
  portAnchor,
} from "../lib/canvas";
import type { CanvasConnection, CanvasNode } from "../lib/canvas";

interface DragLine {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  sourceNodeId: string;
  sourcePort: string;
}

interface Props {
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  selectedNodeId: string | null;
  selectedConnectionId: string | null;
  pendingOutput: PendingOutput | null;
  validTargets: Set<string>;
  onSelectNode: (uid: string | null) => void;
  onSelectConnection: (uid: string | null) => void;
  onMoveNode: (uid: string, x: number, y: number) => void;
  onOutputClick: (nodeId: string, port: string) => void;
  onInputClick: (nodeId: string, port: string) => void;
  onConnect: (sourceNodeId: string, sourcePort: string, targetNodeId: string, targetPort: string) => void;
  onDropNode: (type: string, x: number, y: number) => void;
}

const BOARD_WIDTH = 3200;
const BOARD_HEIGHT = 2000;

export default function CanvasBoard(props: Props) {
  const { nodes, connections } = props;
  const innerRef = useRef<HTMLDivElement>(null);
  const [dragLine, setDragLine] = useState<DragLine | null>(null);

  function anchorOf(node: CanvasNode, dir: "input" | "output", port: string): { x: number; y: number } {
    const list = dir === "input" ? inputPortsOf(node) : outputPortsOf(node, nodes, connections);
    const idx = list.findIndex((p) => p.port === port);
    if (idx < 0) return { x: node.x, y: node.y };
    const a = portAnchor(node, dir, idx);
    return { x: node.x + a.x, y: node.y + a.y };
  }

  function curvePath(x1: number, y1: number, x2: number, y2: number): string {
    const dx = Math.max(40, Math.abs(x2 - x1) / 2);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }

  function handleOutputPointerDown(nodeId: string, port: string, e: React.PointerEvent) {
    const node = nodes.find((n) => n.uid === nodeId);
    if (!node) return;
    const a = anchorOf(node, "output", port);
    const start: DragLine = { fromX: a.x, fromY: a.y, toX: a.x, toY: a.y, sourceNodeId: nodeId, sourcePort: port };
    setDragLine(start);
    const onMove = (ev: PointerEvent) => {
      const rect = innerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setDragLine((prev) =>
        prev ? { ...prev, toX: ev.clientX - rect.left, toY: ev.clientY - rect.top } : prev,
      );
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDragLine(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-port-dir='input']") as HTMLElement | null;
      if (el) {
        const targetNodeId = el.dataset.portNode;
        const targetPort = el.dataset.portName;
        if (targetNodeId && targetPort) {
          props.onConnect(nodeId, port, targetNodeId, targetPort);
        }
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    e.preventDefault();
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    const type = e.dataTransfer.getData("text/canvas-node-type");
    if (!type) return;
    const rect = innerRef.current?.getBoundingClientRect();
    if (!rect) return;
    props.onDropNode(type, e.clientX - rect.left, e.clientY - rect.top);
  }

  return (
    <div
      style={{ flex: 1, overflow: "auto", background: "#f5f5f0", position: "relative" }}
      onPointerDown={() => {
        props.onSelectNode(null);
        props.onSelectConnection(null);
      }}
    >
      <div
        ref={innerRef}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        style={{ position: "relative", width: BOARD_WIDTH, height: BOARD_HEIGHT }}
      >
        <svg
          width={BOARD_WIDTH}
          height={BOARD_HEIGHT}
          style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}
        >
          {connections.map((c) => {
            const s = nodes.find((n) => n.uid === c.sourceNodeId);
            const t = nodes.find((n) => n.uid === c.targetNodeId);
            if (!s || !t) return null;
            const a = anchorOf(s, "output", c.sourcePort);
            const b = anchorOf(t, "input", c.targetPort);
            const selected = props.selectedConnectionId === c.uid;
            return (
              <g key={c.uid}>
                <path
                  d={curvePath(a.x, a.y, b.x, b.y)}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  style={{ pointerEvents: "stroke", cursor: "pointer" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onSelectConnection(c.uid);
                  }}
                />
                <path
                  d={curvePath(a.x, a.y, b.x, b.y)}
                  fill="none"
                  stroke={selected ? "#e67e22" : "#555"}
                  strokeWidth={selected ? 3 : 2}
                  style={{ pointerEvents: "none" }}
                />
              </g>
            );
          })}
          {dragLine && (
            <path
              d={curvePath(dragLine.fromX, dragLine.fromY, dragLine.toX, dragLine.toY)}
              fill="none"
              stroke="#e67e22"
              strokeWidth={2}
              strokeDasharray="6 4"
            />
          )}
        </svg>
        {nodes.map((node) => (
          <NodeCard
            key={node.uid}
            node={node}
            nodes={nodes}
            connections={connections}
            selected={props.selectedNodeId === node.uid}
            pendingOutput={props.pendingOutput}
            validTargets={props.validTargets}
            onSelect={props.onSelectNode}
            onMove={props.onMoveNode}
            onOutputPointerDown={handleOutputPointerDown}
            onOutputClick={props.onOutputClick}
            onInputClick={props.onInputClick}
          />
        ))}
        {nodes.length === 0 && (
          <p style={{ position: "absolute", left: 24, top: 16, color: "#888", margin: 0 }}>
            왼쪽 팔레트에서 노드를 클릭하거나 여기로 끌어다 놓으세요.
          </p>
        )}
      </div>
      <div style={{ position: "absolute", left: 8, bottom: 8, color: "#888", fontSize: 11, background: "rgba(255,255,255,0.8)", padding: "2px 6px" }}>
        캔버스 {BOARD_WIDTH} × {BOARD_HEIGHT} · 노드 {nodes.length}개 · 연결 {connections.length}개
      </div>
    </div>
  );
}
