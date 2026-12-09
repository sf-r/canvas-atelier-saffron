// NAI 프롬프트 바 — 토큰 배지, 문법 도움말, 프롬프트 프리셋, 3분할 입력.
// nais3-personal과 동일 (prompt-panel.tsx, prompt-preset-bar.tsx, prompt-weights.ts).

import { useEffect, useRef, useState } from "react";
import {
  loadSplitCollapsed,
  loadSplitSizes,
  saveSplitCollapsed,
  saveSplitSizes,
} from "../lib/naiPrompt";
import type {
  NaiPromptPreset,
  PromptParts,
  SplitPartKey,
} from "../lib/naiPrompt";

// ---------------------------------------------------------------------------
// 토큰 배지 — "약 N/한도". 한도를 넘기면 붉게 표시 (초과분은 잘려서 안 들어간다).
// ---------------------------------------------------------------------------

export function TokenBadge({ tokens, limit }: { tokens: number | null; limit: number }) {
  if (tokens === null) return null;
  const over = tokens > limit;
  return (
    <span
      title={
        over
          ? `한도를 넘었다 (${tokens}/${limit} 토큰) — 초과분은 잘려서 적용되지 않는다.`
          : `최종 프롬프트 약 ${tokens}/${limit} 토큰`
      }
      style={{
        fontSize: 11,
        fontFamily: "monospace",
        color: over ? "var(--nai-danger-ink)" : "var(--nai-muted)",
        border: `1px solid ${over ? "var(--nai-danger-ink)" : "var(--nai-line)"}`,
        borderRadius: 4,
        padding: "1px 5px",
        background: over ? "var(--nai-err-bg)" : "var(--nai-surface)",
        whiteSpace: "nowrap",
      }}
    >
      약 {tokens}/{limit}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 프롬프트 문법 도움말 — ⓘ 팝오버 (nais3 SyntaxHelp와 동일한 5줄).
// ---------------------------------------------------------------------------

const SYNTAX_ROWS: { syntax: string; desc: string }[] = [
  { syntax: "# note", desc: "#으로 시작하는 줄은 주석이라 전송되지 않는다" },
  { syntax: "<이름>", desc: "조각 삽입 — 여러 줄이면 생성마다 한 줄을 랜덤으로 쓴다" },
  { syntax: "<*이름>", desc: "순차 — 생성마다 다음 줄을 쓴다 (↺ 버튼으로 처음부터)" },
  { syntax: "<a|b|c>", desc: "인라인 랜덤 — 셋 중 하나" },
  { syntax: "1.3::태그::", desc: "가중치 — 1보다 크면 강하게, 작으면 약하게, 음수도 가능" },
];

export function SyntaxHelp() {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <button
        onClick={() => setOpen((v) => !v)}
        title="프롬프트 문법 도움말"
        style={{
          border: "none",
          background: "none",
          cursor: "pointer",
          fontSize: 13,
          color: "var(--nai-muted)",
          padding: "0 2px",
        }}
      >
        ⓘ
      </button>
      {open && (
        <span
          style={{
            position: "absolute",
            right: 0,
            top: 22,
            zIndex: 50,
            width: 280,
            background: "var(--nai-surface)",
            border: "1px solid #bbb",
            borderRadius: 6,
            padding: 10,
            boxShadow: "0 4px 16px rgba(0,0,0,0.2)",
            textAlign: "left",
          }}
        >
          <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <b style={{ fontSize: 12 }}>프롬프트 문법</b>
            <button
              onClick={() => setOpen(false)}
              style={{ border: "none", background: "none", cursor: "pointer" }}
            >
              ×
            </button>
          </span>
          {SYNTAX_ROWS.map((r) => (
            <span key={r.syntax} style={{ display: "block", marginTop: 8 }}>
              <code
                style={{
                  background: "var(--nai-surface)",
                  borderRadius: 4,
                  padding: "1px 6px",
                  fontSize: 11,
                  color: "var(--nai-danger-ink)",
                }}
              >
                {r.syntax}
              </code>
              <span style={{ display: "block", fontSize: 11, color: "var(--nai-muted)", marginTop: 2 }}>
                {r.desc}
              </span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 프롬프트 프리셋 바 — 드롭다운 (nais3 PromptPresetBar와 동일 UX).
// - 새 프리셋: 빈 프롬프트로 시작
// - 활성 프리셋: 편집 내용이 자동 저장된다 (부모에서 디바운스로 처리)
// - 적용: 프롬프트·네거티브·파라미터·3분할 조각을 함께 복원
// ---------------------------------------------------------------------------

export function PromptPresetBar({
  presets,
  activeId,
  onApply,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
  onMove,
}: {
  presets: NaiPromptPreset[];
  activeId: string | null;
  onApply: (p: NaiPromptPreset) => void;
  onCreate: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = presets.find((p) => p.id === activeId) ?? null;

  return (
    <span style={{ position: "relative", display: "block", marginBottom: 4 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 10px",
          borderRadius: 4,
          border: "1px solid #bbb",
          background: "var(--nai-surface)",
          cursor: "pointer",
          fontSize: 13,
          textAlign: "left",
        }}
      >
        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {active?.name ?? "프롬프트 프리셋"}
        </span>
        <span>▾</span>
      </button>
      {open && (
        <span
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 34,
            zIndex: 50,
            background: "var(--nai-surface)",
            border: "1px solid #bbb",
            borderRadius: 6,
            padding: 4,
            boxShadow: "0 4px 16px rgba(0,0,0,0.2)",
            maxHeight: 288,
            overflowY: "auto",
          }}
        >
          {presets.length === 0 && (
            <span style={{ display: "block", padding: "10px 8px", fontSize: 12, color: "var(--nai-faint)", textAlign: "center" }}>
              저장된 프리셋이 없다
            </span>
          )}
          {presets.map((p, i) => (
            <span
              key={p.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 2,
                borderRadius: 4,
                background: p.id === activeId ? "var(--nai-surface-2)" : undefined,
              }}
            >
              <button
                onClick={() => {
                  onApply(p);
                  setOpen(false);
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  textAlign: "left",
                  border: "none",
                  background: "none",
                  cursor: "pointer",
                  padding: "6px 8px",
                  fontSize: 13,
                  fontWeight: p.id === activeId ? 600 : undefined,
                }}
              >
                {p.name}
              </button>
              <button
                title="위로"
                disabled={i === 0}
                onClick={() => onMove(p.id, -1)}
                style={{ border: "none", background: "none", cursor: "pointer", color: "var(--nai-faint)", padding: "2px 4px" }}
              >
                ↑
              </button>
              <button
                title="아래로"
                disabled={i === presets.length - 1}
                onClick={() => onMove(p.id, 1)}
                style={{ border: "none", background: "none", cursor: "pointer", color: "var(--nai-faint)", padding: "2px 4px" }}
              >
                ↓
              </button>
              <button
                title="이름 바꾸기"
                onClick={() => {
                  const name = window.prompt("프리셋 이름", p.name);
                  if (name?.trim()) onRename(p.id, name.trim());
                }}
                style={{ border: "none", background: "none", cursor: "pointer", color: "var(--nai-faint)", padding: "2px 4px" }}
              >
                ✎
              </button>
              <button
                title="복제"
                onClick={() => onDuplicate(p.id)}
                style={{ border: "none", background: "none", cursor: "pointer", color: "var(--nai-faint)", padding: "2px 4px" }}
              >
                ⧉
              </button>
              <button
                title="삭제"
                onClick={() => {
                  if (window.confirm(`"${p.name}" 프리셋을 삭제할까?`)) onDelete(p.id);
                }}
                style={{ border: "none", background: "none", cursor: "pointer", color: "var(--nai-danger-ink)", padding: "2px 4px" }}
              >
                ×
              </button>
            </span>
          ))}
          <span style={{ display: "block", height: 1, background: "var(--nai-line)", margin: "4px 0" }} />
          <button
            onClick={() => {
              const name = window.prompt("새 프리셋 이름", "새 프리셋");
              if (name?.trim()) {
                onCreate(name.trim());
                setOpen(false);
              }
            }}
            style={{
              width: "100%",
              textAlign: "left",
              border: "none",
              background: "none",
              cursor: "pointer",
              padding: "6px 8px",
              fontSize: 13,
              color: "var(--nai-ok-ink)",
            }}
          >
            + 새 프리셋
          </button>
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 프롬프트 3분할 입력 — 고정/가변/상세 (nais3 SplitPromptFields와 동일).
// 각 칸 접기 + 칸 사이 드래그로 비율 조절 (localStorage에 저장).
// ---------------------------------------------------------------------------

const SPLIT_PARTS: { key: SplitPartKey; label: string; placeholder: string }[] = [
  { key: "base", label: "고정", placeholder: "항상 유지할 기본 프롬프트" },
  { key: "additional", label: "가변", placeholder: "매번 지우고 다시 쓰는 프롬프트" },
  { key: "detail", label: "상세", placeholder: "품질·구도·세부 묘사" },
];

export function SplitPromptFields({
  parts,
  onChange,
  additionalRef,
}: {
  parts: PromptParts;
  onChange: (patch: Partial<PromptParts>) => void;
  /** 가변 칸 textarea ref — 조각/슬롯 삽입 시 커서 위치를 쓴다. */
  additionalRef?: React.RefObject<HTMLTextAreaElement>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(loadSplitCollapsed);
  const [sizes, setSizes] = useState(loadSplitSizes);
  const sizesRef = useRef(sizes);
  useEffect(() => {
    sizesRef.current = sizes;
  }, [sizes]);

  const openKeys = SPLIT_PARTS.filter((part) => !collapsed[part.key]).map((part) => part.key);

  const togglePart = (key: SplitPartKey): void => {
    setCollapsed((current) => {
      const next = { ...current, [key]: !current[key] };
      saveSplitCollapsed(next);
      return next;
    });
  };

  const startSplitResize = (before: SplitPartKey, after: SplitPartKey, e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const area = containerRef.current;
    if (!area) return;
    const startY = e.clientY;
    const start = sizesRef.current;
    const beforeStart = start[before];
    const afterStart = start[after];
    const pairTotal = beforeStart + afterStart;
    const min = Math.min(0.16, pairTotal / 2);

    const onMove = (ev: MouseEvent): void => {
      const height = Math.max(1, area.getBoundingClientRect().height);
      const delta = (ev.clientY - startY) / height;
      const nextBefore = Math.min(pairTotal - min, Math.max(min, beforeStart + delta));
      const nextAfter = pairTotal - nextBefore;
      setSizes((current) => {
        const next = { ...current, [before]: nextBefore, [after]: nextAfter };
        sizesRef.current = next;
        return next;
      });
    };
    const onUp = (): void => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      saveSplitSizes(sizesRef.current);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: 0 }}>
      {SPLIT_PARTS.map((part, idx) => {
        const isCollapsed = collapsed[part.key];
        const prevOpen = idx > 0 && openKeys.includes(SPLIT_PARTS[idx - 1].key);
        return (
          <div key={part.key}>
            {idx > 0 && !isCollapsed && prevOpen && (
              <div
                onMouseDown={(e) => startSplitResize(SPLIT_PARTS[idx - 1].key, part.key, e)}
                title="드래그해서 비율 조절"
                style={{
                  height: 8,
                  cursor: "row-resize",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <span style={{ width: 32, height: 3, borderRadius: 2, background: "var(--nai-line)" }} />
              </div>
            )}
            <div style={{ display: "flex", alignItems: "center", gap: 4, margin: "2px 0" }}>
              <button
                onClick={() => togglePart(part.key)}
                title={isCollapsed ? "펼치기" : "접기"}
                style={{ border: "none", background: "none", cursor: "pointer", fontSize: 12, padding: "0 2px" }}
              >
                {isCollapsed ? "▸" : "▾"}
              </button>
              <span style={{ fontSize: 12, fontWeight: 600 }}>{part.label}</span>
            </div>
            {!isCollapsed && (
              <textarea
                ref={part.key === "additional" ? additionalRef : undefined}
                value={parts[part.key]}
                onChange={(e) => onChange({ [part.key]: e.target.value })}
                rows={3}
                placeholder={part.placeholder}
                style={{
                  display: "block",
                  width: "100%",
                  boxSizing: "border-box",
                  padding: 4,
                  resize: "vertical",
                  minHeight: openKeys.length > 1 ? undefined : 64,
                  height: openKeys.length > 1 ? `${Math.round(sizes[part.key] * 240)}px` : undefined,
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
