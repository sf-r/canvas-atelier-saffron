// 캔버스 아틀리에 — 캔버스 핵심 화면.
// 노드 생성/배치/연결/토큰 계산/상세 편집 + 오른쪽 공통 스토리 패널 + 개인 AI 연결. 로컬 전용 (서버 저장 없음).
// NAI 팝업 실구현, JSON 가져오기/내보내기는 아직 안 만든다.

import { useEffect, useMemo, useState } from "react";
import { NODE_TYPES, NODE_TYPE_LIST } from "./lib/nodeTypes";
import { DEFAULT_SETTINGS } from "./lib/settings";
import CanvasBoard from "./components/CanvasBoard";
import type { PendingOutput } from "./components/NodeCard";
import DetailPanel from "./components/DetailPanel";
import CommonPanel from "./components/CommonPanel";
import ApplyCommonDialog from "./components/ApplyCommonDialog";
import AiPanel from "./components/AiPanel";
import { createNode, nodeTotalTokens, outputTypeOf } from "./lib/canvas";
import type { CanvasConnection, CanvasNode } from "./lib/canvas";
import { canConnect, inputAccepts } from "./lib/validation";
import { getTokenizerError, isTokenizerReady } from "./lib/tokenizer";
import {
  applyCommonToNode,
  isCommonOutdated,
  loadCommonTemplate,
  makeCommonTemplate,
  saveCommonTemplate,
  snapshotCommon,
  splitMergedStoryField,
} from "./lib/commonPanel";
import type { CommonTemplate } from "./lib/commonPanel";
import type { NodeTypeId } from "./lib/nodeTypes";

const TYPE_ORDER: NodeTypeId[] = [
  "story",
  "character",
  "user",
  "choice",
  "image",
  "lorebook",
  "presetNote",
  "variable",
  "updateRule",
  "trigger",
  "statusView",
  "achievement",
  "hub",
];

interface Notice {
  text: string;
  kind: "ok" | "error";
}

export default function App() {
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [connections, setConnections] = useState<CanvasConnection[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
  const [pendingOutput, setPendingOutput] = useState<PendingOutput | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [naiOpen, setNaiOpen] = useState(false);
  const [imageSaveFolder, setImageSaveFolder] = useState(DEFAULT_SETTINGS.imageSaveFolder);
  const [commonTemplate, setCommonTemplate] = useState<CommonTemplate>(() =>
    loadCommonTemplate(),
  );
  const [applyOpen, setApplyOpen] = useState(false);

  const selectedNode = nodes.find((n) => n.uid === selectedNodeId) ?? null;
  const storyNodes = useMemo(() => nodes.filter((n) => n.type === "story"), [nodes]);
  const outdatedStoryCount = useMemo(
    () => storyNodes.filter((n) => isCommonOutdated(n, commonTemplate)).length,
    [storyNodes, commonTemplate],
  );

  // 공통 템플릿은 브라우저 로컬에만 저장한다. 노드에는 자동으로 반영되지 않는다.
  useEffect(() => {
    saveCommonTemplate(commonTemplate);
  }, [commonTemplate]);

  const validTargets = useMemo(() => {
    const set = new Set<string>();
    if (!pendingOutput) return set;
    for (const target of nodes) {
      for (const p of NODE_TYPES[target.type].inputs) {
        if (
          inputAccepts(nodes, connections, pendingOutput.nodeId, pendingOutput.port, target.uid, p.port)
        ) {
          set.add(`${target.uid}:${p.port}`);
        }
      }
    }
    return set;
  }, [pendingOutput, nodes, connections]);

  const canvasTotal = useMemo(() => {
    let count = 0;
    let exact = true;
    for (const n of nodes) {
      const t = nodeTotalTokens(n);
      count += t.count;
      if (!t.exact) exact = false;
    }
    return { count, exact };
  }, [nodes]);

  function addNode(type: NodeTypeId, x?: number, y?: number) {
    const hashes = new Set(nodes.map((n) => n.hash));
    const px = x ?? 80 + (nodes.length % 5) * 240;
    const py = y ?? 80 + Math.floor(nodes.length / 5) * 220;
    // 새 스토리 노드는 지금 공통이 맨 앞에 붙은 채로 시작한다.
    const node = createNode(
      type,
      Math.max(0, px - 104),
      Math.max(0, py - 15),
      hashes,
      type === "story" ? snapshotCommon(commonTemplate) : undefined,
    );
    setNodes([...nodes, node]);
    setSelectedNodeId(node.uid);
    setSelectedConnectionId(null);
    setNotice({ text: `${node.title} 노드를 추가했다.`, kind: "ok" });
  }

  /** 바로 교체: 고른 스토리 노드들의 맨 앞 공통 부분만 새 공통으로 바꾼다. */
  function handleApplyDirect(uids: string[]) {
    const targets = new Set(uids);
    setNodes((prev) => prev.map((n) => (targets.has(n.uid) ? applyCommonToNode(n, commonTemplate) : n)));
    setApplyOpen(false);
    setNotice({ text: `${uids.length}개 스토리 노드에 공통을 적용했다.`, kind: "ok" });
  }

  /** 비교화면에서 오른쪽 내용을 한 노드에 적용한다. */
  function handleApplyCompare(uid: string, mergedCoreContext: string, mergedText: string) {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.uid !== uid || n.type !== "story") return n;
        const ownCore = splitMergedStoryField(mergedCoreContext, commonTemplate.coreContext);
        const ownText = splitMergedStoryField(mergedText, commonTemplate.text);
        return applyCommonToNode(
          { ...n, fields: { ...n.fields, coreContext: ownCore, text: ownText } },
          commonTemplate,
        );
      }),
    );
    setNotice({ text: "비교화면 내용을 노드에 적용했다.", kind: "ok" });
  }

  /** AI 결과를 노드의 한 칸에 넣는다 (스토리 노드는 자기만의 부분에 들어간다). */
  function handleApplyAiToNode(uid: string, field: string, text: string) {
    setNodes((prev) =>
      prev.map((n) =>
        n.uid === uid ? { ...n, fields: { ...n.fields, [field]: text } } : n,
      ),
    );
    setNotice({ text: "AI 결과를 노드에 넣었다.", kind: "ok" });
  }

  /** AI 결과를 오른쪽 공통 패널의 한 칸에 넣는다 (해시도 다시 계산한다). */
  function handleApplyAiToCommon(field: "coreContext" | "text", text: string) {
    setCommonTemplate((prev) =>
      makeCommonTemplate(
        field === "coreContext" ? text : prev.coreContext,
        field === "text" ? text : prev.text,
      ),
    );
    setNotice({ text: "AI 결과를 공통 패널에 넣었다.", kind: "ok" });
  }

  function moveNode(uid: string, x: number, y: number) {
    setNodes((prev) => prev.map((n) => (n.uid === uid ? { ...n, x, y } : n)));
  }

  function autoAlign() {
    setNodes((prev) => {
      const sorted = [...prev].sort((a, b) => {
        const ta = TYPE_ORDER.indexOf(a.type);
        const tb = TYPE_ORDER.indexOf(b.type);
        if (ta !== tb) return ta - tb;
        return a.title.localeCompare(b.title, "ko");
      });
      return sorted.map((n, i) => ({
        ...n,
        x: 80 + (i % 4) * 280,
        y: 80 + Math.floor(i / 4) * 220,
      }));
    });
    setNotice({ text: "노드를 격자에 맞춰 자동 정렬했다.", kind: "ok" });
  }

  function tryConnect(sourceNodeId: string, sourcePort: string, targetNodeId: string, targetPort: string) {
    const check = canConnect(nodes, connections, sourceNodeId, sourcePort, targetNodeId, targetPort);
    if (!check.ok) {
      setNotice({ text: `연결할 수 없다: ${check.reason ?? ""}`, kind: "error" });
      return;
    }
    const conn: CanvasConnection = {
      uid: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      sourceNodeId,
      sourcePort,
      targetNodeId,
      targetPort,
    };
    setConnections((prev) => [...prev, conn]);
    setPendingOutput(null);
    setNotice({ text: "연결했다.", kind: "ok" });
  }

  function handleOutputClick(nodeId: string, port: string) {
    const node = nodes.find((n) => n.uid === nodeId);
    if (!node) return;
    const type = outputTypeOf(node, port, nodes, connections);
    if (type === null) return;
    setPendingOutput({ nodeId, port, type });
    setNotice({ text: "연결할 입력 포트(왼쪽 점)를 클릭하세요. Esc로 취소.", kind: "ok" });
  }

  function handleInputClick(nodeId: string, port: string) {
    if (!pendingOutput) {
      setNotice({ text: "먼저 출력 포트(오른쪽 점)를 클릭하세요.", kind: "error" });
      return;
    }
    tryConnect(pendingOutput.nodeId, pendingOutput.port, nodeId, port);
  }

  function deleteNode(uid: string) {
    setNodes((prev) => prev.filter((n) => n.uid !== uid));
    setConnections((prev) => prev.filter((c) => c.sourceNodeId !== uid && c.targetNodeId !== uid));
    setSelectedNodeId(null);
    setNotice({ text: "노드와 그 연결을 삭제했다.", kind: "ok" });
  }

  function deleteConnection(uid: string) {
    setConnections((prev) => prev.filter((c) => c.uid !== uid));
    setSelectedConnectionId(null);
    setNotice({ text: "연결을 삭제했다.", kind: "ok" });
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.key === "Escape") {
        setPendingOutput(null);
        setSelectedNodeId(null);
        setSelectedConnectionId(null);
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedConnectionId) deleteConnection(selectedConnectionId);
        else if (selectedNodeId) deleteNode(selectedNodeId);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeId, selectedConnectionId]);

  const tokenizerError = getTokenizerError();

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", fontFamily: "sans-serif" }}>
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 16px",
          borderBottom: "1px solid #ccc",
          gap: 12,
        }}
      >
        <h1 style={{ fontSize: 18, margin: 0 }}>캔버스 아틀리에 (by saffron) v0.0.1</h1>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
          <span title="전체 노드 토큰 합계 (o200k_base)">
            전체 {canvasTotal.count}tk{canvasTotal.exact ? "" : "~"}
          </span>
          <span title={tokenizerError ? `토큰 계산 오류: ${tokenizerError.message}` : "o200k_base 토큰 계산"}>
            토큰: o200k_base {isTokenizerReady() ? "(준비됨)" : "(첫 계산 시 준비)"}
          </span>
          <button onClick={autoAlign}>자동 정렬</button>
          <button
            onClick={() => {
              if (selectedConnectionId) deleteConnection(selectedConnectionId);
              else if (selectedNodeId) deleteNode(selectedNodeId);
            }}
            disabled={!selectedNodeId && !selectedConnectionId}
          >
            선택 삭제
          </button>
          <button onClick={() => setNaiOpen(true)}>NAI 열기</button>
        </div>
      </header>

      {notice && (
        <div
          style={{
            padding: "6px 16px",
            fontSize: 13,
            background: notice.kind === "error" ? "#fdecea" : "#eaf7ea",
            color: notice.kind === "error" ? "#a00" : "#2a662a",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}
        >
          <span>{notice.text}</span>
          <button onClick={() => setNotice(null)}>닫기</button>
        </div>
      )}
      {pendingOutput && (
        <div style={{ padding: "4px 16px", fontSize: 12, background: "#fff3e0" }}>
          연결 중: 출력 포트를 선택했다. 초록색 입력 포트에 이을 수 있다.{" "}
          <button onClick={() => setPendingOutput(null)}>연결 취소</button>
        </div>
      )}

      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <aside style={{ width: 180, borderRight: "1px solid #ccc", padding: 12, overflowY: "auto", flexShrink: 0 }}>
          <h2 style={{ fontSize: 14, marginTop: 0 }}>노드 팔레트</h2>
          <p style={{ fontSize: 12, color: "#666" }}>클릭하면 추가, 끌어다 놓으면 그 위치에 추가.</p>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {NODE_TYPE_LIST.map((t) => (
              <li
                key={t.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/canvas-node-type", t.id);
                }}
                onClick={() => addNode(t.id)}
                style={{
                  padding: "6px 8px",
                  marginBottom: 4,
                  border: "1px solid #bbb",
                  borderRadius: 4,
                  cursor: "grab",
                  background: "#fff",
                  fontSize: 13,
                }}
              >
                {t.label} ({t.id})
              </li>
            ))}
          </ul>
        </aside>

        <CanvasBoard
          nodes={nodes}
          connections={connections}
          selectedNodeId={selectedNodeId}
          selectedConnectionId={selectedConnectionId}
          pendingOutput={pendingOutput}
          validTargets={validTargets}
          onSelectNode={(uid) => {
            setSelectedNodeId(uid);
            if (uid) setSelectedConnectionId(null);
          }}
          onSelectConnection={(uid) => {
            setSelectedConnectionId(uid);
            if (uid) setSelectedNodeId(null);
          }}
          onMoveNode={moveNode}
          onOutputClick={handleOutputClick}
          onInputClick={handleInputClick}
          onConnect={tryConnect}
          onDropNode={(type, x, y) => addNode(type as NodeTypeId, x, y)}
        />

        <aside style={{ width: 300, borderLeft: "1px solid #ccc", overflowY: "auto", flexShrink: 0 }}>
          <DetailPanel
            node={selectedNode}
            nodes={nodes}
            connections={connections}
            commonTemplate={commonTemplate}
            onChange={(updated) => setNodes((prev) => prev.map((n) => (n.uid === updated.uid ? updated : n)))}
            onDeleteNode={deleteNode}
            onDeleteConnection={deleteConnection}
          />
          <CommonPanel
            template={commonTemplate}
            storyNodeCount={storyNodes.length}
            outdatedCount={outdatedStoryCount}
            onChange={setCommonTemplate}
            onApplyClick={() => setApplyOpen(true)}
          />
          <AiPanel
            selectedNode={selectedNode}
            commonTemplate={commonTemplate}
            onApplyToNode={handleApplyAiToNode}
            onApplyToCommon={handleApplyAiToCommon}
          />
          <div style={{ borderTop: "1px solid #ccc", padding: 12 }}>
            <h3 style={{ fontSize: 14, marginTop: 0 }}>이미지 저장 폴더</h3>
            <p style={{ margin: "4px 0", fontSize: 13 }}>현재: {imageSaveFolder ? imageSaveFolder : "(미지정)"}</p>
            <button
              onClick={() => {
                setImageSaveFolder(imageSaveFolder);
                alert("폴더 선택 (준비 중)");
              }}
            >
              폴더 선택 (준비 중)
            </button>
            <p style={{ color: "#666", fontSize: 12 }}>
              생성된 이미지는 지정한 본인 컴퓨터 폴더에 자동 저장된다. 서버 업로드가 아니다.
            </p>
          </div>
        </aside>
      </div>

      {naiOpen && (
        <div
          style={{
            position: "fixed",
            top: 60,
            right: 16,
            width: 360,
            height: 480,
            border: "1px solid #333",
            background: "#fff",
            padding: 16,
            boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
          }}
        >
          <h2 style={{ fontSize: 16, marginTop: 0 }}>NAI 팝업 (준비 중)</h2>
          <p style={{ color: "#666" }}>이미지 생성 + 디렉터 도구 자리. 나중에 별도 팝업 창으로 연다.</p>
          <button onClick={() => setNaiOpen(false)}>닫기</button>
        </div>
      )}

      {applyOpen && (
        <ApplyCommonDialog
          template={commonTemplate}
          storyNodes={storyNodes}
          onClose={() => setApplyOpen(false)}
          onApplyDirect={handleApplyDirect}
          onApplyCompare={handleApplyCompare}
        />
      )}
    </div>
  );
}
