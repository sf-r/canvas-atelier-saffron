// 적용하기 대화상자: 공통 부분을 어떤 스토리 노드에 적용할지 고르고,
// 바로 교체하거나 비교화면에서 확인한 뒤 적용한다. (로컬 전용)
//
// 흐름: 1) 노드 선택 (체크박스 목록 / 전체 선택 + 제외 / 이름 검색)
//       2) 바로 교체 버튼 / 비교화면 버튼
//       3) 비교화면: 두 스토리 노드 내용을 나란히 보여주고, 옮길 내용은
//          수정 가능한 칸에서 복사해서 붙여넣을 수 있다.

import { useEffect, useMemo, useState } from "react";
import { mergeCommonText, nodeDisplayName } from "../lib/canvas";
import type { CanvasNode } from "../lib/canvas";
import { effectiveStoryField } from "../lib/commonPanel";
import type { CommonTemplate } from "../lib/commonPanel";

interface Props {
  template: CommonTemplate;
  storyNodes: CanvasNode[];
  onClose: () => void;
  onApplyDirect: (uids: string[]) => void;
  onApplyCompare: (uid: string, mergedCoreContext: string, mergedText: string) => void;
}

export default function ApplyCommonDialog(props: Props) {
  const { template, storyNodes, onClose, onApplyDirect, onApplyCompare } = props;
  const [step, setStep] = useState<"select" | "compare">("select");
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(storyNodes.map((n) => n.uid)),
  );
  const [search, setSearch] = useState("");
  const [compareUid, setCompareUid] = useState<string | null>(null);
  const [appliedUids, setAppliedUids] = useState<Set<string>>(new Set());
  const [leftCore, setLeftCore] = useState("");
  const [leftText, setLeftText] = useState("");
  const [rightCore, setRightCore] = useState("");
  const [rightText, setRightText] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return storyNodes;
    return storyNodes.filter((n) =>
      `${nodeDisplayName(n)} ${n.title}`.toLowerCase().includes(q),
    );
  }, [storyNodes, search]);

  const selectedList = useMemo(
    () => storyNodes.filter((n) => selected.has(n.uid)),
    [storyNodes, selected],
  );

  const compareNode = compareUid
    ? storyNodes.find((n) => n.uid === compareUid) ?? null
    : null;

  // 비교 대상이 바뀌면 왼쪽(기존)과 오른쪽(새 공통 미리보기)을 다시 채운다.
  useEffect(() => {
    if (!compareNode) return;
    setLeftCore(effectiveStoryField(compareNode, "coreContext"));
    setLeftText(effectiveStoryField(compareNode, "text"));
    setRightCore(mergeCommonText(template.coreContext, compareNode.fields.coreContext ?? ""));
    setRightText(mergeCommonText(template.text, compareNode.fields.text ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareUid]);

  function toggle(uid: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }

  function toggleAll() {
    if (selected.size === storyNodes.length) setSelected(new Set());
    else setSelected(new Set(storyNodes.map((n) => n.uid)));
  }

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // 클립보드가 막힌 경우: 사용자가 직접 드래그해서 복사할 수 있다.
    }
    setCopied(key);
    window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
  }

  function openCompare() {
    if (selectedList.length === 0) return;
    setCompareUid(selectedList[0].uid);
    setStep("compare");
  }

  function stepCompare(delta: number) {
    if (selectedList.length === 0) return;
    const idx = selectedList.findIndex((n) => n.uid === compareUid);
    const next = selectedList[(idx + delta + selectedList.length) % selectedList.length];
    setCompareUid(next.uid);
  }

  function applyCompareToCurrent() {
    if (!compareNode) return;
    onApplyCompare(compareNode.uid, rightCore, rightText);
    setAppliedUids((prev) => new Set(prev).add(compareNode.uid));
    // 적용 후에는 오른쪽 내용이 곧 지금 내용이 된다. 왼쪽도 맞춰둔다.
    setLeftCore(rightCore);
    setLeftText(rightText);
  }

  const allSelected = storyNodes.length > 0 && selected.size === storyNodes.length;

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
      onClick={onClose}
    >
      <div
        style={{
          background: "#fff",
          width: 860,
          maxWidth: "94vw",
          maxHeight: "88vh",
          overflowY: "auto",
          padding: 16,
          borderRadius: 8,
          fontSize: 13,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ fontSize: 16, margin: 0 }}>
            공통 적용하기 {step === "compare" ? "— 비교화면" : ""}
          </h2>
          <button onClick={onClose}>닫기</button>
        </div>

        {step === "select" && (
          <div>
            <p style={{ color: "#666" }}>
              적용할 스토리 노드를 고른다. 체크박스 목록, 전체 선택 + 제외, 이름 검색을
              전부 쓸 수 있다. 고른 뒤 바로 교체하거나 비교화면으로 확인할 수 있다.
            </p>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="이름 검색 (스토리 제목)"
              style={{ display: "block", width: "100%", boxSizing: "border-box", padding: 6, marginBottom: 8 }}
            />
            <label style={{ display: "block", marginBottom: 8 }}>
              <input type="checkbox" checked={allSelected} onChange={toggleAll} /> 전체 선택 (
              {storyNodes.length}개)
            </label>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: 300, overflowY: "auto" }}>
              {filtered.map((n) => {
                const outdated = !n.appliedCommon || n.appliedCommon.hash !== template.hash;
                return (
                  <li
                    key={n.uid}
                    style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0", borderBottom: "1px solid #eee" }}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(n.uid)}
                      onChange={() => toggle(n.uid)}
                    />
                    <span style={{ flex: 1 }}>
                      {nodeDisplayName(n)}
                      {n.title !== nodeDisplayName(n) ? ` (${n.title})` : ""}
                    </span>
                    <span style={{ color: outdated ? "#c00" : "#2a662a", fontSize: 12 }}>
                      {outdated ? "공통과 다름" : "최신 공통"}
                    </span>
                    {appliedUids.has(n.uid) && <span style={{ fontSize: 12 }}>적용됨</span>}
                  </li>
                );
              })}
              {filtered.length === 0 && (
                <li style={{ color: "#666", padding: 8 }}>검색 결과가 없다.</li>
              )}
            </ul>
            <p>
              {selected.size}개 선택됨 · 공통 해시 {template.hash}
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={() => onApplyDirect([...selected])}
                disabled={selected.size === 0}
              >
                바로 교체 ({selected.size}개)
              </button>
              <button onClick={openCompare} disabled={selected.size === 0}>
                비교화면
              </button>
            </div>
            <p style={{ color: "#666", fontSize: 12 }}>
              바로 교체: 고른 노드들의 맨 앞 공통 부분만 새 공통으로 바꾸고, 자기만의
              뒷부분은 그대로 둔다.
            </p>
          </div>
        )}

        {step === "compare" && compareNode && (
          <div>
            <p style={{ color: "#666" }}>
              두 노드 내용을 나란히 보여준다. 옮길 내용은 각 칸에서 복사해서 붙여넣을 수
              있다. 왼쪽은 기존 내용(복사용, 고쳐도 노드에는 저장되지 않는다). 오른쪽은
              새 공통이 적용된 미리보기이며, 여기를 고치면 그 내용이 이 노드에 적용된다.
              오른쪽에서 공통 부분을 고치면 그 부분은 이 노드의 자기만의 부분으로
              저장된다.
            </p>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
              <button onClick={() => stepCompare(-1)}>← 이전 노드</button>
              <strong>
                {nodeDisplayName(compareNode)} (
                {selectedList.findIndex((n) => n.uid === compareNode.uid) + 1} /{" "}
                {selectedList.length})
              </strong>
              <button onClick={() => stepCompare(1)}>다음 노드 →</button>
              {appliedUids.has(compareNode.uid) && <span>적용됨</span>}
            </div>

            {(
              [
                { key: "core", label: "중요 정보", left: leftCore, right: rightCore, setLeft: setLeftCore, setRight: setRightCore },
                { key: "text", label: "전체 스토리", left: leftText, right: rightText, setLeft: setLeftText, setRight: setRightText },
              ] as const
            ).map((f) => (
              <div key={f.key} style={{ marginBottom: 12 }}>
                <h3 style={{ fontSize: 13, margin: "8px 0 4px" }}>{f.label}</h3>
                <div style={{ display: "flex", gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12 }}>기존</span>
                      <button onClick={() => copyText(`${f.key}-left`, f.left)}>
                        {copied === `${f.key}-left` ? "복사됨" : "복사"}
                      </button>
                    </div>
                    <textarea
                      value={f.left}
                      rows={6}
                      onChange={(e) => f.setLeft(e.target.value)}
                      style={{ width: "100%", boxSizing: "border-box" }}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12 }}>새 공통 적용 미리보기</span>
                      <button onClick={() => copyText(`${f.key}-right`, f.right)}>
                        {copied === `${f.key}-right` ? "복사됨" : "복사"}
                      </button>
                    </div>
                    <textarea
                      value={f.right}
                      rows={6}
                      onChange={(e) => f.setRight(e.target.value)}
                      style={{ width: "100%", boxSizing: "border-box" }}
                    />
                  </div>
                </div>
              </div>
            ))}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button onClick={applyCompareToCurrent}>이 노드에 오른쪽 내용 적용</button>
              <button
                onClick={() => onApplyDirect([...selected])}
                disabled={selected.size === 0}
              >
                선택한 모든 노드에 바로 교체 적용 ({selected.size}개)
              </button>
              <button onClick={() => setStep("select")}>선택으로 돌아가기</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
