// 캔버스 위의 노드 카드 한 장.
// 제목 줄을 드래그하면 노드가 이동하고, 포트 점을 드래그하거나 클릭하면 연결한다.

import { useMemo, useRef } from "react";
import { NODE_TYPES } from "../lib/nodeTypes";
import {
  NODE_CARD_WIDTH,
  inputPortsOf,
  nodeDisplayName,
  nodeTotalTokens,
  outputPortsOf,
} from "../lib/canvas";
import type { CanvasConnection, CanvasNode } from "../lib/canvas";

export interface PendingOutput {
  nodeId: string;
  port: string;
  type: string;
}

interface Props {
  node: CanvasNode;
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  selected: boolean;
  pendingOutput: PendingOutput | null;
  /** pending 출력이 이을 수 있는 입력 포트 키 "uid:port" 집합 (하이라이트용). */
  validTargets: Set<string>;
  onSelect: (uid: string) => void;
  onMove: (uid: string, x: number, y: number) => void;
  onOutputPointerDown: (nodeId: string, port: string, e: React.PointerEvent) => void;
  onOutputClick: (nodeId: string, port: string) => void;
  onInputClick: (nodeId: string, port: string) => void;
}

export default function NodeCard(props: Props) {
  const { node, nodes, connections, selected } = props;
  const def = NODE_TYPES[node.type];
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const total = useMemo(
    () => nodeTotalTokens(node),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [node.fields, node.entries, node.tags, node.isStanding, node.appliedCommon],
  );

  const inputs = inputPortsOf(node);
  const outputs = outputPortsOf(node, nodes, connections);
  const rowCount = Math.max(inputs.length, outputs.length, 1);
  const cardHeight = 30 + rowCount * 20 + 8;

  function onHeaderPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    props.onSelect(node.uid);
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: node.x, origY: node.y };
    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      props.onMove(
        node.uid,
        Math.max(0, d.origX + (ev.clientX - d.startX)),
        Math.max(0, d.origY + (ev.clientY - d.startY)),
      );
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function portStyle(active: boolean, valid: boolean): React.CSSProperties {
    return {
      width: 12,
      height: 12,
      borderRadius: "50%",
      border: "2px solid #555",
      background: active ? "#e67e22" : valid ? "#2ecc71" : "#fff",
      cursor: "crosshair",
      flexShrink: 0,
      padding: 0,
    };
  }

  return (
    <div
      data-node-uid={node.uid}
      onPointerDown={(e) => {
        e.stopPropagation();
        props.onSelect(node.uid);
      }}
      style={{
        position: "absolute",
        left: node.x,
        top: node.y,
        width: NODE_CARD_WIDTH,
        height: cardHeight,
        background: selected ? "#fff8e6" : "#fff",
        border: selected ? "2px solid #e67e22" : "1px solid #888",
        borderRadius: 6,
        boxSizing: "border-box",
        fontSize: 12,
        userSelect: "none",
        boxShadow: "0 1px 4px rgba(0,0,0,0.2)",
      }}
    >
      <div
        onPointerDown={onHeaderPointerDown}
        style={{
          height: 30,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 8px",
          background: "#eee",
          borderRadius: "6px 6px 0 0",
          cursor: "grab",
        }}
      >
        <span style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {nodeDisplayName(node)}
        </span>
        <span
          title={total.exact ? "o200k_base 기준 토큰 수" : "추정치 (인코더를 불러오지 못함)"}
          style={{
            background: "#333",
            color: "#fff",
            borderRadius: 10,
            padding: "1px 7px",
            fontSize: 11,
            whiteSpace: "nowrap",
          }}
        >
          {total.count}tk{total.exact ? "" : "~"}
        </span>
      </div>
      <div style={{ fontSize: 11, color: "#666", padding: "1px 8px 0" }}>{def.label}</div>
      <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
        <div>
          {inputs.map((p) => {
            const key = `${node.uid}:${p.port}`;
            const valid = props.validTargets.has(key);
            return (
              <div key={p.port} style={{ display: "flex", alignItems: "center", gap: 4, height: 20, paddingLeft: 2 }}>
                <button
                  type="button"
                  data-port-node={node.uid}
                  data-port-name={p.port}
                  data-port-dir="input"
                  title={`${p.port} (받는 타입: ${p.accepts.join(", ")})`}
                  aria-label={`입력 포트 ${p.port}`}
                  style={portStyle(false, valid)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onInputClick(node.uid, p.port);
                  }}
                />
                <span style={{ fontSize: 11 }}>{p.port}</span>
              </div>
            );
          })}
        </div>
        <div>
          {outputs.map((p) => {
            const isPending =
              props.pendingOutput?.nodeId === node.uid && props.pendingOutput?.port === p.port;
            return (
              <div
                key={p.port}
                style={{ display: "flex", alignItems: "center", gap: 4, height: 20, paddingRight: 2, justifyContent: "flex-end" }}
              >
                <span style={{ fontSize: 11 }}>{p.port}</span>
                <button
                  type="button"
                  data-port-node={node.uid}
                  data-port-name={p.port}
                  data-port-dir="output"
                  title={`${p.port} (보내는 타입: ${p.type}) — 드래그하거나 클릭해서 연결`}
                  aria-label={`출력 포트 ${p.port}`}
                  style={portStyle(isPending, false)}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    props.onOutputPointerDown(node.uid, p.port, e);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onOutputClick(node.uid, p.port);
                  }}
                />
              </div>
            );
          })}
          {outputs.length === 0 && (
            <div style={{ fontSize: 11, color: "#999", paddingRight: 6, height: 20 }}>(출력 없음)</div>
          )}
        </div>
      </div>
    </div>
  );
}
