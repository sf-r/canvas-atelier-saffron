// 노드 편집 모달: 노드를 클릭하면 화면 가운데 뜨는 새 창.
// 오른쪽 사이드바에는 공통 스토리 패널만 남기고, 노드 편집은 이 모달에서 한다.
// DetailPanel을 그대로 재사용한다 (편집 로직 중복 없음).

import { useEffect } from "react";
import DetailPanel from "./DetailPanel";
import AiPanel from "./AiPanel";
import { nodeDisplayName } from "../lib/canvas";
import type { CanvasConnection, CanvasNode } from "../lib/canvas";
import type { CommonTemplate } from "../lib/commonPanel";

interface Props {
  node: CanvasNode;
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  commonTemplate: CommonTemplate;
  /** 프롬프트 입력 확장 단계를 적용한 스토리 중요 정보 유효 한도 (없으면 기본값 2000). */
  storyCoreContextLimit?: number;
  onChangeNode: (node: CanvasNode) => void;
  onDeleteNode: (uid: string) => void;
  onDeleteConnection: (uid: string) => void;
  onApplyAiToNode: (uid: string, field: string, text: string) => void;
  onApplyAiToCommon: (field: "coreContext" | "text", text: string) => void;
  onSelectNode: (uid: string) => void;
  onClose: () => void;
}

export default function NodeEditorModal(props: Props) {
  const { node } = props;

  // Esc 키로 모달을 닫는다 (입력 칸에 포커스가 있어도 닫힌다).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        props.onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 모달이 열린 채로 다른 노드로 이동한다 (오버레이가 캔버스 클릭을 막으므로 버튼으로 바꾼다).
  const nodeIndex = props.nodes.findIndex((n) => n.uid === node.uid);
  const prevNode = nodeIndex > 0 ? props.nodes[nodeIndex - 1] : null;
  const nextNode = nodeIndex >= 0 && nodeIndex < props.nodes.length - 1 ? props.nodes[nodeIndex + 1] : null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.4)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 50,
      }}
      onClick={props.onClose}
    >
      <div
        style={{
          background: "#fff",
          width: 640,
          maxWidth: "92vw",
          maxHeight: "84vh",
          overflowY: "auto",
          borderRadius: 8,
          padding: 20,
          boxSizing: "border-box",
          fontFamily: "sans-serif",
        }}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "1px solid #eee",
            paddingBottom: 8,
          }}
        >
          <h2 style={{ fontSize: 17, margin: 0 }}>노드 편집 — {nodeDisplayName(node)}</h2>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, color: "#666" }}>입력 즉시 저장됨</span>
            <button onClick={() => prevNode && props.onSelectNode(prevNode.uid)} disabled={!prevNode}>
              ◀ 이전
            </button>
            <button onClick={() => nextNode && props.onSelectNode(nextNode.uid)} disabled={!nextNode}>
              다음 ▶
            </button>
            <button onClick={props.onClose}>닫기 ✕</button>
          </span>
        </div>
        <DetailPanel
          node={node}
          nodes={props.nodes}
          connections={props.connections}
          commonTemplate={props.commonTemplate}
          storyCoreContextLimit={props.storyCoreContextLimit}
          onChange={props.onChangeNode}
          onDeleteNode={props.onDeleteNode}
          onDeleteConnection={props.onDeleteConnection}
        />
        <div style={{ borderTop: "1px solid #eee", marginTop: 8 }}>
          <AiPanel
            selectedNode={node}
            commonTemplate={props.commonTemplate}
            onApplyToNode={props.onApplyAiToNode}
            onApplyToCommon={props.onApplyAiToCommon}
          />
        </div>
      </div>
    </div>
  );
}
