// 노드 상세 패널: 선택한 노드의 필드를 편집하고 칸별 토큰을 보여준다.
// 토큰은 o200k_base로 실시간 계산한다.

import { NODE_TYPES } from "../lib/nodeTypes";
import {
  ENTRY_DEFS,
  FIELD_DEFS,
  nodeDisplayName,
  nodeTokenFields,
  nodeTotalTokens,
} from "../lib/canvas";
import { reachableVariableCount } from "../lib/validation";
import { countTokens } from "../lib/tokenizer";
import { effectiveStoryField } from "../lib/commonPanel";
import type { CommonTemplate } from "../lib/commonPanel";
import type { CanvasConnection, CanvasNode, CanvasNodeEntry } from "../lib/canvas";

interface Props {
  node: CanvasNode | null;
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  /** 오른쪽 공통 패널의 지금 공통 (스토리 노드의 적용 상태와 비교하는 용도). */
  commonTemplate?: CommonTemplate | null;
  /** 프롬프트 입력 확장 단계를 적용한 스토리 중요 정보 유효 한도.
   *  없으면 기본값 2000을 쓴다. */
  storyCoreContextLimit?: number;
  onChange: (node: CanvasNode) => void;
  onDeleteNode: (uid: string) => void;
  onDeleteConnection: (uid: string) => void;
}

export default function DetailPanel(props: Props) {
  const { node, nodes, connections } = props;
  if (!node) {
    return (
      <div style={{ padding: 12 }}>
        <h2 style={{ fontSize: 14, marginTop: 0 }}>노드 상세</h2>
        <p style={{ color: "#666", fontSize: 13 }}>노드를 클릭하면 여기서 편집할 수 있다.</p>
      </div>
    );
  }

  const def = NODE_TYPES[node.type];
  const total = nodeTotalTokens(node);
  const tokenFields = nodeTokenFields(node, props.storyCoreContextLimit);
  const nodeConnections = connections.filter(
    (c) => c.sourceNodeId === node.uid || c.targetNodeId === node.uid,
  );

  // 아래 헬퍼들은 클로저 안에서 쓰이므로, 좁혀진 노드를 별칭으로 받아 쓴다.
  const current: CanvasNode = node;

  function setField(key: string, value: string) {
    props.onChange({ ...current, fields: { ...current.fields, [key]: value } });
  }

  function setEntry(index: number, key: string, value: string) {
    const entries = current.entries.map((e, i) => (i === index ? { ...e, [key]: value } : e));
    props.onChange({ ...current, entries });
  }

  function addEntry() {
    const blank: CanvasNodeEntry =
      current.type === "lorebook"
        ? { key: "", text: "" }
        : { title: "", description: "", prompt: "" };
    props.onChange({ ...current, entries: [...current.entries, blank] });
  }

  function removeEntry(index: number) {
    if (current.entries.length <= 1) return;
    props.onChange({ ...current, entries: current.entries.filter((_, i) => i !== index) });
  }

  const connectedVariables =
    node.type === "trigger"
      ? connections
          .filter((c) => c.targetNodeId === node.uid)
          .map((c) => nodes.find((n) => n.uid === c.sourceNodeId))
          .filter((n): n is CanvasNode => !!n && n.type === "variable")
      : [];
  const connectedStories =
    node.type === "trigger"
      ? connections
          .filter((c) => c.targetNodeId === node.uid)
          .map((c) => nodes.find((n) => n.uid === c.sourceNodeId))
          .filter((n): n is CanvasNode => !!n && n.type === "story")
      : [];

  return (
    <div style={{ padding: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2 style={{ fontSize: 14, margin: 0 }}>
          {def.label} — {nodeDisplayName(node)}
        </h2>
        <button onClick={() => props.onDeleteNode(node.uid)} style={{ color: "#c00" }}>
          노드 삭제
        </button>
      </div>
      <p style={{ fontSize: 12, color: "#666", margin: "4px 0" }}>
        전체 {total.count}토큰{total.exact ? " (o200k_base)" : " (추정치) "} · hash {node.hash}
      </p>

      {node.type === "story" && (
        <div
          style={{
            fontSize: 12,
            border: "1px solid #ddd",
            background: "#fafafa",
            padding: 8,
            margin: "8px 0",
          }}
        >
          <strong>적용된 공통 부분</strong>
          <p style={{ margin: "4px 0", color: "#666" }}>
            이 노드의 중요 정보 / 전체 스토리는 [적용된 공통 부분] + [자기만의 부분]으로
            나뉜다. 아래에서 고치는 건 자기만의 부분만이며, 오른쪽 공통 패널은 바뀌지
            않는다. 오른쪽 패널을 고쳐도 이 노드는 적용하기를 눌러야 바뀐다.
          </p>
          <p style={{ margin: "4px 0" }}>
            공통 해시: {node.appliedCommon ? node.appliedCommon.hash : "(없음)"}
            {props.commonTemplate &&
              (!node.appliedCommon || node.appliedCommon.hash !== props.commonTemplate.hash) && (
                <span style={{ color: "#c00" }}> — 오른쪽 공통과 다르다 (적용하기 필요)</span>
              )}
          </p>
          <div style={{ marginTop: 8 }}>
            <strong>합쳐진 중요 정보 (실제 적용 결과 — 내보내기에 나가는 내용)</strong>
            <pre style={{ whiteSpace: "pre-wrap", margin: "4px 0", background: "#fff", border: "1px solid #eee", padding: 6 }}>
              {effectiveStoryField(node, "coreContext") || "(비어 있음)"}
            </pre>
          </div>
          <div style={{ marginTop: 8 }}>
            <strong>합쳐진 전체 스토리 (실제 적용 결과 — 내보내기에 나가는 내용)</strong>
            <pre style={{ whiteSpace: "pre-wrap", margin: "4px 0", background: "#fff", border: "1px solid #eee", padding: 6 }}>
              {effectiveStoryField(node, "text") || "(비어 있음)"}
            </pre>
          </div>
        </div>
      )}

      <label style={{ display: "block", fontSize: 12, marginBottom: 8 }}>
        표시 제목
        <input
          value={node.title}
          onChange={(e) => props.onChange({ ...node, title: e.target.value })}
          style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2 }}
        />
      </label>

      <h3 style={{ fontSize: 13, margin: "12px 0 4px" }}>칸별 토큰</h3>
      {tokenFields.length === 0 && <p style={{ fontSize: 12, color: "#666" }}>토큰 계산 대상 칸이 없다.</p>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, fontSize: 12 }}>
        {tokenFields.map((f) => {
          const r = countTokens(f.text);
          const over = f.limit !== undefined && r.count > f.limit;
          return (
            <li key={f.key} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
              <span>{f.label}</span>
              <span style={{ color: over ? "#c00" : "inherit", fontWeight: over ? 700 : 400 }}>
                {r.count}
                {f.limit !== undefined ? ` / ${f.limit}` : ""}tk
                {over ? (f.softLimit ? " (권장 상한 초과)" : " (한도 초과!)") : ""}
              </span>
            </li>
          );
        })}
      </ul>

      {FIELD_DEFS[node.type].map((fd) => {
        const value = node.fields[fd.key] ?? "";
        // 스토리 중요 정보는 프롬프트 입력 확장 단계를 적용한 유효 한도를 쓴다.
        const limit =
          node.type === "story" && fd.key === "coreContext" && props.storyCoreContextLimit !== undefined
            ? props.storyCoreContextLimit
            : fd.tokenLimit;
        // 스토리 노드의 중요 정보/전체 스토리는 합쳐진 내용으로 토큰을 센다.
        const countedText =
          node.type === "story" && (fd.key === "coreContext" || fd.key === "text")
            ? effectiveStoryField(node, fd.key as "coreContext" | "text")
            : value;
        const count = fd.options || fd.key === "name" || fd.key === "aliases" ? null : countTokens(countedText);
        const over = limit !== undefined && count !== null && count.count > limit;
        return (
          <label key={fd.key} style={{ display: "block", fontSize: 12, margin: "10px 0" }}>
            {fd.label}
            {node.type === "story" && (fd.key === "coreContext" || fd.key === "text")
              ? " (자기만의 부분)"
              : ""}
            {limit !== undefined && count !== null && (
              <span style={{ color: over ? "#c00" : "#666" }}>
                {" "}
                ({count.count} / {limit}tk{over ? " — 초과" : ""})
              </span>
            )}
            {fd.options ? (
              <select
                value={value}
                onChange={(e) => setField(fd.key, e.target.value)}
                style={{ display: "block", width: "100%", marginTop: 2 }}
              >
                {fd.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : fd.multiline ? (
              <textarea
                value={value}
                rows={4}
                onChange={(e) => setField(fd.key, e.target.value)}
                style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2 }}
              />
            ) : (
              <input
                value={value}
                onChange={(e) => setField(fd.key, e.target.value)}
                style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2 }}
              />
            )}
          </label>
        );
      })}

      {node.type === "image" && (
        <div style={{ fontSize: 12, margin: "10px 0" }}>
          <label style={{ display: "block" }}>
            이미지 태그 (쉼표로 구분)
            <input
              value={node.tags.join(", ")}
              onChange={(e) =>
                props.onChange({
                  ...node,
                  tags: e.target.value.split(",").map((t) => t.trim()).filter((t) => t !== ""),
                })
              }
              style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2 }}
            />
          </label>
          <p style={{ color: "#666" }}>
            images[]는 빈 배열로 유지한다. 실제 이미지는 Rplay 스토리 엔진에서 넣는다.
          </p>
        </div>
      )}

      {(node.type === "lorebook" || node.type === "presetNote") && (
        <div>
          <h3 style={{ fontSize: 13, margin: "12px 0 4px" }}>항목 ({node.entries.length}개, 최대 10개)</h3>
          {node.entries.map((entry, i) => (
            <div key={i} style={{ border: "1px solid #ddd", padding: 8, marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <strong style={{ fontSize: 12 }}>항목 {i + 1}</strong>
                <button onClick={() => removeEntry(i)} disabled={node.entries.length <= 1}>
                  삭제
                </button>
              </div>
              {ENTRY_DEFS[node.type as "lorebook" | "presetNote"].map((fd) => {
                const value = entry[fd.key] ?? "";
                const count = fd.tokenLimit !== undefined ? countTokens(value) : null;
                const over = fd.tokenLimit !== undefined && count !== null && count.count > fd.tokenLimit;
                return (
                  <label key={fd.key} style={{ display: "block", fontSize: 12, margin: "6px 0" }}>
                    {fd.label}
                    {count !== null && (
                      <span style={{ color: over ? "#c00" : "#666" }}>
                        {" "}
                        ({count.count} / {fd.tokenLimit}tk{over ? " — 초과" : ""})
                      </span>
                    )}
                    {fd.multiline ? (
                      <textarea
                        value={value}
                        rows={3}
                        onChange={(e) => setEntry(i, fd.key, e.target.value)}
                        style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2 }}
                      />
                    ) : (
                      <input
                        value={value}
                        onChange={(e) => setEntry(i, fd.key, e.target.value)}
                        style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2 }}
                      />
                    )}
                  </label>
                );
              })}
            </div>
          ))}
          <button onClick={addEntry} disabled={node.entries.length >= 10}>
            항목 추가
          </button>
        </div>
      )}

      {node.type === "trigger" && (
        <div style={{ fontSize: 12, marginTop: 12 }}>
          <p>연결된 스토리: {connectedStories.map((n) => nodeDisplayName(n)).join(", ") || "(없음)"}</p>
          <p>연결된 변수: {connectedVariables.map((n) => n.fields.variableName || n.title).join(", ") || "(없음)"}</p>
          <p style={{ color: "#666" }}>조건 블록은 연결된 변수마다 자동으로 생긴다.</p>
          {node.triggerConditions && node.triggerConditions.length > 0 && (
            <div>
              <p style={{ margin: "6px 0 2px" }}>가져온 조건 (읽기 전용 — 이 앱에서는 고칠 수 없다):</p>
              <ul style={{ margin: 0, paddingLeft: 16 }}>
                {node.triggerConditions.map((c, i) => (
                  <li key={i}>
                    {c.variableName} ({c.variableType}) {c.numberCondition}{" "}
                    {c.variableType === "number"
                      ? c.numberValue
                      : c.variableType === "boolean"
                        ? String(c.booleanValue)
                        : `"${c.stringValue}"`}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {node.type === "story" && (
        <p style={{ fontSize: 12, marginTop: 12 }}>
          연결된 변수: {reachableVariableCount(node.uid, nodes, connections)} / 50개
        </p>
      )}

      {nodeConnections.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <h3 style={{ fontSize: 13, margin: "0 0 4px" }}>연결 ({nodeConnections.length}개)</h3>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, fontSize: 12 }}>
            {nodeConnections.map((c) => {
              const otherId = c.sourceNodeId === node.uid ? c.targetNodeId : c.sourceNodeId;
              const other = nodes.find((n) => n.uid === otherId);
              const dir = c.sourceNodeId === node.uid ? "→" : "←";
              return (
                <li key={c.uid} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                  <span>
                    {dir} {other ? nodeDisplayName(other) : "?"} ({c.sourcePort} → {c.targetPort})
                  </span>
                  <button onClick={() => props.onDeleteConnection(c.uid)}>삭제</button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
