// 캔버스 아틀리에 — 캔버스 핵심 화면.
// 노드 생성/배치/연결/토큰 계산/상세 편집 + 오른쪽 공통 스토리 패널 + 개인 AI 연결 + NAI 팝업
// + JSON 가져오기/내보내기 (export v2, 검증 차단 포함).

import { useEffect, useMemo, useRef, useState } from "react";
import { NODE_TYPES, NODE_TYPE_LIST } from "./lib/nodeTypes";
import { loadSettings, saveSettings } from "./lib/settings";
import { isTauri, pickImageFolder } from "./lib/naiSave";
import { NAI_TAGS_MESSAGE } from "./lib/nai";
import CanvasBoard from "./components/CanvasBoard";
import type { PendingOutput } from "./components/NodeCard";
import NodeEditorModal from "./components/NodeEditorModal";
import CommonPanel from "./components/CommonPanel";
import AiPanel from "./components/AiPanel";
import ApplyCommonDialog from "./components/ApplyCommonDialog";
import { createNode, nodeTotalTokens, outputTypeOf } from "./lib/canvas";
import type { CanvasConnection, CanvasNode } from "./lib/canvas";
import { buildExportV2 } from "./lib/export";
import { storyCoreContextLimit } from "./lib/advancedSettings";
import type { AdvancedSettings } from "./lib/advancedSettings";
import AdvancedSettingsDialog from "./components/AdvancedSettingsDialog";
import {
  exportFilename,
  jsonSaveMethodLabel,
  parseImportJson,
  saveExportJson,
  validateCanvas,
} from "./lib/jsonIo";
import type { ImportResult, ValidationResult } from "./lib/jsonIo";
import JsonIoDialog from "./components/JsonIoDialog";
import { canConnect, inputAccepts } from "./lib/validation";
import { getTokenizerError, isTokenizerReady } from "./lib/tokenizer";
import {
  applyCommonToNode,
  computeCommonHash,
  isCommonOutdated,
  loadCommonTemplate,
  makeCommonTemplate,
  saveCommonTemplate,
  snapshotCommon,
  splitMergedFieldForApply,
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
  const [imageSaveFolder, setImageSaveFolder] = useState(() => loadSettings().imageSaveFolder);
  const [advancedSettings, setAdvancedSettings] = useState<AdvancedSettings>(
    () => loadSettings().advancedSettings,
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [commonTemplate, setCommonTemplate] = useState<CommonTemplate>(() =>
    loadCommonTemplate(),
  );
  const [applyOpen, setApplyOpen] = useState(false);
  const [exportValidation, setExportValidation] = useState<ValidationResult | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);
  /** Tauri에서 만든 NAI 창 핸들 (중복 생성 방지 + 포커스용). */
  const naiWindowRef = useRef<import("@tauri-apps/api/webviewWindow").WebviewWindow | null>(null);

  const selectedNode = nodes.find((n) => n.uid === selectedNodeId) ?? null;
  const storyNodes = useMemo(() => nodes.filter((n) => n.type === "story"), [nodes]);
  const outdatedStoryCount = useMemo(
    () => storyNodes.filter((n) => isCommonOutdated(n, commonTemplate)).length,
    [storyNodes, commonTemplate],
  );

  // 공통 템플릿은 세션 동안만 저장한다 (sessionStorage). 앱을 껐다 켜면 비워진다.
  // 노드에는 자동으로 반영되지 않는다.
  useEffect(() => {
    saveCommonTemplate(commonTemplate);
  }, [commonTemplate]);

  // 이미지 저장 폴더 설정 + 고급 설정은 브라우저 로컬에만 저장한다.
  // (둘을 합쳐서 저장해야 한쪽이 다른 쪽을 지우지 않는다.)
  useEffect(() => {
    saveSettings({ imageSaveFolder, advancedSettings });
  }, [imageSaveFolder, advancedSettings]);

  // NAI 창에서 보낸 태그를 이미지 노드에 넣는다: 선택한 이미지 노드의 태그로 넣고,
  // 선택한 노드가 이미지 노드가 아니면 새 이미지 노드를 만든다.
  // 실제 이미지는 Rplay에서 넣는다 (images[]는 빈 배열 유지).
  function applyNaiTags(tags: string[]) {
    const clean = tags.filter((t): t is string => typeof t === "string" && t.trim() !== "");
    if (clean.length === 0) return;
    setNodes((prev) => {
      const target = prev.find((n) => n.uid === selectedNodeId && n.type === "image");
      if (target) {
        const merged = Array.from(new Set([...target.tags, ...clean]));
        return prev.map((n) => (n.uid === target.uid ? { ...n, tags: merged } : n));
      }
      const hashes = new Set(prev.map((n) => n.hash));
      const node = createNode("image", 80 + (prev.length % 5) * 240, 80 + Math.floor(prev.length / 5) * 220, hashes);
      node.tags = clean;
      return [...prev, node];
    });
    setNotice({ text: `NAI 태그 ${clean.length}개를 이미지 노드에 넣었다.`, kind: "ok" });
  }

  // 웹에서는 NAI 팝업이 postMessage로 태그를 보낸다.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return;
      const data = e.data as { type?: string; tags?: string[] } | null;
      if (!data || data.type !== NAI_TAGS_MESSAGE || !Array.isArray(data.tags)) return;
      applyNaiTags(data.tags);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeId]);

  // Tauri에서는 NAI 창이 window.opener가 없어서 Tauri 이벤트로 태그를 받는다.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<{ tags?: string[] }>(NAI_TAGS_MESSAGE, (e) => {
        if (Array.isArray(e.payload?.tags)) applyNaiTags(e.payload.tags);
      }).then((fn) => {
        unlisten = fn;
      }),
    );
    return () => {
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeId]);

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
      Math.max(100, px - 104),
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
        const core = splitMergedFieldForApply(mergedCoreContext, commonTemplate.coreContext);
        const text = splitMergedFieldForApply(mergedText, commonTemplate.text);
        const appliedCommon = {
          coreContext: core.snapshotPart,
          text: text.snapshotPart,
          hash: computeCommonHash(core.snapshotPart, text.snapshotPart),
        };
        return {
          ...n,
          appliedCommon,
          fields: { ...n.fields, coreContext: core.own, text: text.own },
        };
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

  /** NAI 팝업을 별도 창으로 연다 (nais3처럼 캔버스 작업 중에 옆에 띄워 둔다). */
  async function openNaiPopup() {
    if (isTauri()) {
      // Tauri 웹뷰에서는 window.open()이 기본적으로 막힌다 (null 반환).
      // 그래서 Tauri 전용 창 API(WebviewWindow)로 nai.html을 연다.
      try {
        const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
        if (naiWindowRef.current) {
          await naiWindowRef.current.setFocus();
          return;
        }
        const win = new WebviewWindow("nai", {
          url: "nai.html",
          title: "NAI — 캔버스 아틀리에",
          width: 1120,
          height: 820,
        });
        naiWindowRef.current = win;
        win.once("tauri://destroyed", () => {
          naiWindowRef.current = null;
        });
        win.once("tauri://error", (e) => {
          naiWindowRef.current = null;
          const msg = typeof e.payload === "string" ? e.payload : "";
          setNotice({
            text: msg.includes("already exists")
              ? "NAI 창이 이미 열려 있다. 작업 표시줄에서 찾아 주세요."
              : "NAI 창을 열지 못했다. 다시 시도해 주세요.",
            kind: "error",
          });
        });
      } catch {
        setNotice({ text: "NAI 창을 열지 못했다. 다시 시도해 주세요.", kind: "error" });
      }
      return;
    }
    const popup = window.open(
      "nai.html",
      "canvas-atelier-nai",
      "width=1120,height=820,menubar=no,toolbar=no,location=no",
    );
    if (!popup) {
      setNotice({ text: "팝업이 막혔다. 브라우저의 팝업 차단을 해제해 주세요.", kind: "error" });
    }
  }

  /** 이미지 저장 폴더를 고른다. Tauri면 폴더 선택 창, 웹이면 직접 입력이다. */
  async function chooseImageFolder() {
    const picked = await pickImageFolder();
    if (picked) {
      setImageSaveFolder(picked);
      setNotice({ text: `이미지 저장 폴더를 ${picked}(으)로 정했다.`, kind: "ok" });
    } else if (!picked) {
      setNotice({ text: "웹에서는 폴더를 직접 고를 수 없다. 아래 칸에 폴더 경로를 적어 주세요 (데스크톱 앱에서 저장할 때 쓴다).", kind: "ok" });
    }
  }

  /** 내보내기 버튼: 검증부터 하고, 결과를 대화상자로 보여준다. 오류가 있으면 막힌다. */
  function handleExportClick() {
    setExportValidation(
      validateCanvas(nodes, connections, storyCoreContextLimit(advancedSettings.promptInputExpansionSteps, advancedSettings.disableDynamicMemory, advancedSettings.disableAutoPlotCompression, advancedSettings.disableMacroPromptInjections, advancedSettings.disableDefaultContentPolicy, advancedSettings.disableNarrativeInstructions, advancedSettings.disableEmotionImageCue, advancedSettings.disableSituationImageCue)),
    );
  }

  /** 검증 대화상자에서 "JSON으로 저장"을 눌렀을 때. */
  async function handleDoExport() {
    if (!exportValidation || exportValidation.errors.length > 0) return;
    const doc = buildExportV2(nodes, connections, advancedSettings);
    const text = JSON.stringify(doc, null, 2);
    const filename = exportFilename();
    try {
      const result = await saveExportJson(text, filename, imageSaveFolder);
      setExportValidation(null);
      setNotice({ text: `${jsonSaveMethodLabel(result)} (${filename})`, kind: "ok" });
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") {
        setNotice({ text: "저장을 취소했다.", kind: "ok" });
        return;
      }
      setNotice({ text: "저장에 실패했다. 다시 시도해 주세요.", kind: "error" });
    }
  }

  /** 가져오기: 파일 선택 창을 연다. */
  function handleImportClick() {
    importFileRef.current?.click();
  }

  /** 가져올 JSON 파일을 골랐을 때: 파싱하고 결과를 대화상자로 보여준다. */
  async function handleImportFile(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      setImportResult(parseImportJson(text));
    } catch (e) {
      setNotice({
        text: `가져오기에 실패했다: ${e instanceof Error ? e.message : "알 수 없는 오류"}`,
        kind: "error",
      });
    }
  }

  /** 가져오기 결과 대화상자에서 "지금 캔버스로 바꾸기"를 눌렀을 때. */
  function handleApplyImport() {
    if (!importResult) return;
    setNodes(importResult.nodes);
    setConnections(importResult.connections);
    setSelectedNodeId(null);
    setSelectedConnectionId(null);
    setPendingOutput(null);
    setImportResult(null);
    const extra =
      importResult.skipped.length > 0 || importResult.warnings.length > 0
        ? ` (건너뛴 것 ${importResult.skipped.length}개, 주의 ${importResult.warnings.length}개는 대화상자 내용을 참고)`
        : "";
    setNotice({
      text: `노드 ${importResult.nodes.length}개 · 연결 ${importResult.connections.length}개를 가져왔다.${extra}`,
      kind: "ok",
    });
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
        x: 120 + (i % 4) * 280,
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
          <button onClick={openNaiPopup}>NAI 열기</button>
          <button onClick={() => setAdvancedOpen(true)}>고급 설정</button>
          <button onClick={handleImportClick}>JSON 가져오기</button>
          <button onClick={handleExportClick}>JSON 내보내기</button>
          <input
            ref={importFileRef}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              void handleImportFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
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
          <div style={{ borderTop: "1px solid #ccc", marginTop: 12, paddingTop: 12 }}>
            <h3 style={{ fontSize: 14, marginTop: 0 }}>이미지 저장 폴더</h3>
            <p style={{ margin: "4px 0", fontSize: 13 }}>현재: {imageSaveFolder ? imageSaveFolder : "(미지정)"}</p>
            <button onClick={() => void chooseImageFolder()}>폴더 선택</button>
            <input
              type="text"
              value={imageSaveFolder}
              onChange={(e) => setImageSaveFolder(e.target.value)}
              placeholder="폴더 경로 (예: C:\Users\이름\Pictures\CanvasAtelier)"
              style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 6, padding: 4 }}
            />
            <p style={{ color: "#666", fontSize: 12 }}>
              생성된 이미지는 지정한 본인 컴퓨터 폴더에 자동 저장된다 (데스크톱 앱). 웹에서는
              다운로드로 저장된다. 서버 업로드가 아니다.
            </p>
          </div>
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
          <CommonPanel
            template={commonTemplate}
            storyNodeCount={storyNodes.length}
            outdatedCount={outdatedStoryCount}
            storyCoreContextLimit={storyCoreContextLimit(advancedSettings.promptInputExpansionSteps, advancedSettings.disableDynamicMemory, advancedSettings.disableAutoPlotCompression, advancedSettings.disableMacroPromptInjections, advancedSettings.disableDefaultContentPolicy, advancedSettings.disableNarrativeInstructions, advancedSettings.disableEmotionImageCue, advancedSettings.disableSituationImageCue)}
            onChange={setCommonTemplate}
            onApplyClick={() => setApplyOpen(true)}
          />
          <AiPanel
            selectedNode={selectedNode}
            commonTemplate={commonTemplate}
            onApplyToNode={handleApplyAiToNode}
            onApplyToCommon={handleApplyAiToCommon}
          />
        </aside>
      </div>

      {selectedNode && (
        <NodeEditorModal
          node={selectedNode}
          nodes={nodes}
          connections={connections}
          commonTemplate={commonTemplate}
          storyCoreContextLimit={storyCoreContextLimit(advancedSettings.promptInputExpansionSteps, advancedSettings.disableDynamicMemory, advancedSettings.disableAutoPlotCompression, advancedSettings.disableMacroPromptInjections, advancedSettings.disableDefaultContentPolicy, advancedSettings.disableNarrativeInstructions, advancedSettings.disableEmotionImageCue, advancedSettings.disableSituationImageCue)}
          onChangeNode={(updated) => setNodes((prev) => prev.map((n) => (n.uid === updated.uid ? updated : n)))}
          onDeleteNode={deleteNode}
          onDeleteConnection={deleteConnection}
          onSelectNode={setSelectedNodeId}
          onClose={() => setSelectedNodeId(null)}
        />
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

      {advancedOpen && (
        <AdvancedSettingsDialog
          settings={advancedSettings}
          onChange={setAdvancedSettings}
          onClose={() => setAdvancedOpen(false)}
        />
      )}

      {exportValidation && (
        <JsonIoDialog
          mode="export"
          validation={exportValidation}
          nodeCount={nodes.length}
          connectionCount={connections.length}
          onExport={() => void handleDoExport()}
          onClose={() => setExportValidation(null)}
        />
      )}

      {importResult && (
        <JsonIoDialog
          mode="import"
          result={importResult}
          hasCurrentCanvas={nodes.length > 0}
          onApply={handleApplyImport}
          onClose={() => setImportResult(null)}
        />
      )}
    </div>
  );
}
