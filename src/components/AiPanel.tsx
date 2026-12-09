// 개인 AI 연결 패널.
// 유명 LLM마다 버튼을 눌러 API 키를 입력해서 쓰고, 커스텀 API도 지원한다.
// AI 기능은 하나로 고정하지 않는다: 일반 프롬프트 입력창 + 대상 선택 방식이다.
// 키는 브라우저 로컬에만 두고, 내보내기 JSON에는 절대 들어가지 않는다.

import { useEffect, useMemo, useState } from "react";
import {
  AiError,
  PROVIDERS,
  PROVIDER_LIST,
  buildAiPrompt,
  callAi,
  clearProviderKey,
  getActiveKey,
  loadStoredKey,
  maskKey,
  saveProviderKey,
} from "../lib/aiProviders";
import type { KeyStorageMode, ProviderId } from "../lib/aiProviders";
import { FIELD_DEFS } from "../lib/canvas";
import type { CanvasNode } from "../lib/canvas";
import { effectiveStoryField } from "../lib/commonPanel";
import type { CommonTemplate } from "../lib/commonPanel";

type AiTarget = "node" | "common" | "paste";

interface AiPanelProps {
  selectedNode: CanvasNode | null;
  commonTemplate: CommonTemplate;
  onApplyToNode: (uid: string, field: string, text: string) => void;
  onApplyToCommon: (field: "coreContext" | "text", text: string) => void;
}

/** 노드에서 AI 대상/적용에 쓸 수 있는 텍스트 칸 (여러 줄 칸만). */
function nodeTextFields(node: CanvasNode): { key: string; label: string }[] {
  return FIELD_DEFS[node.type]
    .filter((f) => f.multiline)
    .map((f) => ({ key: f.key, label: f.label }));
}

function nodeTargetText(node: CanvasNode, field: string): string {
  if (node.type === "story" && (field === "coreContext" || field === "text")) {
    return effectiveStoryField(node, field);
  }
  return node.fields[field] ?? "";
}

export default function AiPanel(props: AiPanelProps) {
  const { selectedNode, commonTemplate, onApplyToNode, onApplyToCommon } = props;

  const [providerId, setProviderId] = useState<ProviderId>("claude");
  const def = PROVIDERS[providerId];
  const [model, setModel] = useState(def.defaultModel);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [keyMode, setKeyMode] = useState<KeyStorageMode>("browser");
  const [keySaved, setKeySaved] = useState(false);
  const [target, setTarget] = useState<AiTarget>("node");
  const [nodeField, setNodeField] = useState("coreContext");
  const [commonField, setCommonField] = useState<"coreContext" | "text">("coreContext");
  const [pastedText, setPastedText] = useState("");
  const [instruction, setInstruction] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [copied, setCopied] = useState(false);

  // 제공자를 바꾸면 그 제공자의 모델 기본값과 저장된 키를 불러온다.
  useEffect(() => {
    const d = PROVIDERS[providerId];
    setModel(d.defaultModel);
    const stored = loadStoredKey(providerId);
    setApiKey(stored?.key ?? getActiveKey(providerId));
    setKeyMode(stored?.mode ?? "none");
    setKeySaved(!!stored);
    setMessage(null);
    setResult("");
  }, [providerId]);

  const fields = useMemo(
    () => (selectedNode ? nodeTextFields(selectedNode) : []),
    [selectedNode],
  );

  useEffect(() => {
    if (selectedNode && fields.length > 0 && !fields.some((f) => f.key === nodeField)) {
      setNodeField(fields[0].key);
    }
  }, [selectedNode, fields, nodeField]);

  const targetLabel = useMemo(() => {
    if (target === "node") {
      if (!selectedNode) return "선택한 노드 (없음)";
      return `${selectedNode.title} (${selectedNode.type}) — ${nodeField}`;
    }
    if (target === "common") {
      return `오른쪽 공통 패널 — ${commonField === "coreContext" ? "중요 정보" : "전체 스토리"}`;
    }
    return "직접 붙여넣은 텍스트";
  }, [target, selectedNode, nodeField, commonField]);

  const targetText = useMemo(() => {
    if (target === "node") {
      if (!selectedNode) return "";
      return nodeTargetText(selectedNode, nodeField);
    }
    if (target === "common") return commonTemplate[commonField];
    return pastedText;
  }, [target, selectedNode, nodeField, commonTemplate, commonField, pastedText]);

  function handleSaveKey() {
    if (!apiKey.trim()) {
      setMessage({ text: "저장할 API 키를 입력해 주세요.", kind: "error" });
      return;
    }
    saveProviderKey(providerId, apiKey, keyMode);
    setKeySaved(keyMode !== "none");
    setMessage({
      text:
        keyMode === "none"
          ? "키를 저장하지 않고 이번에만 쓴다 (새로고침하면 사라진다)."
          : keyMode === "browser"
            ? "키를 브라우저에 저장했다. 서버로 보내지 않는다."
            : "키를 이번 세션에만 저장했다 (브라우저를 닫으면 사라진다).",
      kind: "ok",
    });
  }

  function handleClearKey() {
    clearProviderKey(providerId);
    setApiKey("");
    setKeySaved(false);
    setMessage({ text: "저장된 키를 지웠다.", kind: "ok" });
  }

  async function runAi(prompt: string): Promise<string> {
    // 호출 직전 키를 메모리에서 확정한다 ("매번 입력" 방식도 이 호출에서는 쓴다).
    saveProviderKey(providerId, apiKey, keyMode);
    return callAi(providerId, {
      apiKey: getActiveKey(providerId),
      model,
      baseUrl: def.needsBaseUrl ? baseUrl : undefined,
      prompt,
    });
  }

  async function handleSend() {
    if (!instruction.trim()) {
      setMessage({ text: "AI에게 할 일을 적어 주세요 (예: 초안 써줘, 다듬어줘, 압축해줘).", kind: "error" });
      return;
    }
    setBusy(true);
    setMessage(null);
    setResult("");
    try {
      const text = await runAi(buildAiPrompt(targetLabel, targetText, instruction));
      setResult(text);
      setMessage({
        text: targetText.trim()
          ? "AI 결과를 받았다."
          : "AI 결과를 받았다. (대상이 비어 있어서 할 일만 보고 썼다.)",
        kind: "ok",
      });
    } catch (e) {
      if (e instanceof AiError) {
        setMessage({ text: e.message, kind: "error" });
      } else {
        setMessage({ text: "알 수 없는 오류가 났다. 다시 시도해 주세요.", kind: "error" });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleTest() {
    setTestBusy(true);
    setMessage(null);
    try {
      const text = await runAi("Reply with just: OK");
      setMessage({ text: `연결 OK — 응답: ${text.slice(0, 100)}`, kind: "ok" });
    } catch (e) {
      if (e instanceof AiError) {
        setMessage({ text: `연결 실패: ${e.message}`, kind: "error" });
      } else {
        setMessage({ text: "연결 실패: 알 수 없는 오류", kind: "error" });
      }
    } finally {
      setTestBusy(false);
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage({ text: "복사에 실패했다. 결과 칸을 직접 선택해서 복사해 주세요.", kind: "error" });
    }
  }

  function handleApplyToNode() {
    if (!selectedNode || !result.trim()) return;
    onApplyToNode(selectedNode.uid, nodeField, result);
  }

  function handleApplyToCommon() {
    if (!result.trim()) return;
    onApplyToCommon(commonField, result);
  }

  const canSend = !busy && !!instruction.trim();

  return (
    <div style={{ borderTop: "1px solid #ccc", padding: 12 }}>
      <h3 style={{ fontSize: 14, marginTop: 0 }}>개인 AI 연결</h3>
      <p style={{ fontSize: 12, color: "#666", margin: "4px 0" }}>
        브라우저에서 제공자 API로 직접 연결한다. 별도 백엔드 없음, 키는 서버로 안 보낸다.
      </p>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
        {PROVIDER_LIST.map((p) => (
          <button
            key={p.id}
            onClick={() => setProviderId(p.id)}
            style={{
              padding: "6px 10px",
              borderRadius: 4,
              border: providerId === p.id ? "2px solid #333" : "1px solid #bbb",
              background: providerId === p.id ? "#eee" : "#fff",
              cursor: "pointer",
              fontSize: 13,
            }}
          >
            {p.label}
          </button>
        ))}
      </div>

      <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
        모델
        <input
          type="text"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder={def.defaultModel}
          style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
        />
      </label>

      {def.needsBaseUrl && (
        <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
          Base URL (예: https://api.example.com)
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.example.com"
            style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
          />
        </label>
      )}

      <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
        API 키 — {def.keyHint}
        <input
          type="password"
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value);
            setKeySaved(false);
          }}
          placeholder={def.keyHint}
          autoComplete="off"
          style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
        />
      </label>
      <p style={{ fontSize: 12, color: "#666", margin: "2px 0 4px" }}>
        {keySaved ? `저장된 키 있음 (${maskKey(apiKey)})` : "저장된 키 없음"}
      </p>

      <div style={{ fontSize: 12, marginBottom: 4 }}>
        키 저장 방식 (제공자마다 따로):
        {(["browser", "session", "none"] as KeyStorageMode[]).map((m) => (
          <label key={m} style={{ display: "block", marginTop: 2 }}>
            <input
              type="radio"
              name={`ai-key-mode-${providerId}`}
              checked={keyMode === m}
              onChange={() => setKeyMode(m)}
            />{" "}
            {m === "browser" ? "브라우저에 저장" : m === "session" ? "이번 세션만" : "매번 입력 (저장 안 함)"}
          </label>
        ))}
      </div>
      <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
        <button onClick={handleSaveKey}>키 저장</button>
        <button onClick={handleClearKey} disabled={!keySaved && !apiKey}>
          키 지우기
        </button>
        <button onClick={handleTest} disabled={testBusy || !apiKey.trim()}>
          {testBusy ? "연결 중..." : "연결 테스트"}
        </button>
      </div>
      {def.corsNote && (
        <p style={{ fontSize: 12, color: "#666", margin: "4px 0 8px" }}>{def.corsNote}</p>
      )}

      <h4 style={{ fontSize: 13, margin: "8px 0 4px" }}>작업 대상</h4>
      <div style={{ fontSize: 12, marginBottom: 4 }}>
        <label style={{ display: "block", marginTop: 2 }}>
          <input
            type="radio"
            name="ai-target"
            checked={target === "node"}
            onChange={() => setTarget("node")}
            disabled={!selectedNode}
          />{" "}
          선택한 노드 {!selectedNode && "(캔버스에서 노드를 먼저 선택해 주세요)"}
        </label>
        {target === "node" && selectedNode && fields.length > 0 && (
          <select
            value={nodeField}
            onChange={(e) => setNodeField(e.target.value)}
            style={{ marginLeft: 20, marginTop: 2, maxWidth: "100%" }}
          >
            {fields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        )}
        <label style={{ display: "block", marginTop: 2 }}>
          <input type="radio" name="ai-target" checked={target === "common"} onChange={() => setTarget("common")} />{" "}
          오른쪽 공통 패널
        </label>
        {target === "common" && (
          <select
            value={commonField}
            onChange={(e) => setCommonField(e.target.value as "coreContext" | "text")}
            style={{ marginLeft: 20, marginTop: 2 }}
          >
            <option value="coreContext">중요 정보</option>
            <option value="text">전체 스토리</option>
          </select>
        )}
        <label style={{ display: "block", marginTop: 2 }}>
          <input type="radio" name="ai-target" checked={target === "paste"} onChange={() => setTarget("paste")} />{" "}
          직접 붙여넣은 텍스트
        </label>
      </div>
      {target === "paste" && (
        <textarea
          value={pastedText}
          onChange={(e) => setPastedText(e.target.value)}
          rows={4}
          placeholder="AI에게 맡길 텍스트를 붙여넣으세요."
          style={{ width: "100%", boxSizing: "border-box", padding: 4 }}
        />
      )}
      {target !== "paste" && (
        <p style={{ fontSize: 12, color: "#666", margin: "4px 0" }}>
          대상: {targetLabel} ({targetText.length}자)
        </p>
      )}
      <p style={{ fontSize: 12, color: "#666", margin: "4px 0" }}>
        대상이 비어 있어도 할 일만 적으면 보낼 수 있다.
      </p>

      <label style={{ display: "block", fontSize: 12, marginTop: 8 }}>
        AI에게 할 일 (초안 쓰기, 다듬기, 압축 등 무엇이든)
        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          rows={3}
          placeholder="예: 이 내용을 더 간결하게 다듬어줘. / 이 설정으로 시작 스토리 초안을 써줘."
          style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
        />
      </label>
      <button onClick={handleSend} disabled={!canSend} style={{ marginTop: 6 }}>
        {busy ? "AI가 쓰는 중..." : "AI에게 보내기"}
      </button>

      {message && (
        <p
          style={{
            fontSize: 12,
            margin: "8px 0 0",
            padding: 6,
            background: message.kind === "error" ? "#fdecea" : "#eaf7ea",
            color: message.kind === "error" ? "#a00" : "#2a662a",
          }}
        >
          {message.text}
        </p>
      )}

      {result && (
        <div style={{ marginTop: 8 }}>
          <h4 style={{ fontSize: 13, margin: "4px 0" }}>AI 결과 (수정 가능)</h4>
          <textarea
            value={result}
            onChange={(e) => setResult(e.target.value)}
            rows={8}
            style={{ width: "100%", boxSizing: "border-box", padding: 4 }}
          />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
            <button onClick={handleCopy}>{copied ? "복사됨" : "복사"}</button>
            <button onClick={handleApplyToNode} disabled={!selectedNode}>
              선택한 노드에 넣기
            </button>
            <button onClick={handleApplyToCommon}>공통 패널에 넣기</button>
          </div>
          <p style={{ fontSize: 12, color: "#666", margin: "4px 0 0" }}>
            “선택한 노드에 넣기”는 {selectedNode ? `${selectedNode.title}의 ${nodeField} 칸` : "선택한 노드"}에
            넣는다. “공통 패널에 넣기”는 공통 패널의 {commonField === "coreContext" ? "중요 정보" : "전체 스토리"} 칸에
            넣는다.
          </p>
        </div>
      )}
      <p style={{ fontSize: 12, color: "#666", margin: "8px 0 0" }}>
        API 키는 내보내기 JSON에 들어가지 않는다. 호출은 브라우저에서 제공자로 직접 간다.
      </p>
    </div>
  );
}
