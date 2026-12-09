// NAI 프롬프트 오버레이 — 캐릭터 프롬프트, 조각, 슬롯.
// nais3-personal과 동일 (character-overlay.tsx, fragment-overlay.tsx, slot-dialog.tsx).
// 팝업용으로 폴더·썸네일·가져오기/내보내기는 빼고, 핵심(목록·편집·삽입)만 둔다.

import { useState } from "react";
import {
  CHARACTER_GRID,
  newCharacterPrompt,
} from "../lib/naiPrompt";
import type {
  NaiCharacterPrompt,
  NaiFragment,
  NaiSlot,
} from "../lib/naiPrompt";

function ModalShell({
  title,
  onClose,
  children,
  width = 640,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  width?: number;
}) {
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.5)",
        zIndex: 100,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width,
          maxWidth: "92vw",
          maxHeight: "84vh",
          overflowY: "auto",
          background: "var(--nai-surface)",
          borderRadius: 8,
          padding: 16,
          fontSize: 13,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
          <h2 style={{ fontSize: 15, margin: 0, flex: 1 }}>{title}</h2>
          <button onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 캐릭터 프롬프트 — 여러 캐릭터 + 5×5 위치 그리드 (nais3 character-overlay와 동일).
// 위치 지정은 프롬프트가 있는 캐릭터가 2명 이상일 때만 적용된다.
// 전송 형식은 payload.ts와 동일: v4_prompt char_captions + characterPrompts.
// ---------------------------------------------------------------------------

export function CharacterOverlay({
  open,
  onClose,
  characters,
  onChange,
  useCoords,
  onUseCoordsChange,
  maxCharacters,
}: {
  open: boolean;
  onClose: () => void;
  characters: NaiCharacterPrompt[];
  onChange: (items: NaiCharacterPrompt[]) => void;
  useCoords: boolean;
  onUseCoordsChange: (v: boolean) => void;
  maxCharacters: number;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  if (!open) return null;

  const promptedCount = characters.filter((c) => c.enabled && c.prompt.trim()).length;
  const canPosition = promptedCount >= 2;
  const positioningEnabled = useCoords && canPosition;

  const update = (id: string, patch: Partial<NaiCharacterPrompt>) =>
    onChange(characters.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  return (
    <ModalShell title="캐릭터 프롬프트" onClose={onClose}>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        캐릭터마다 프롬프트를 따로 적는다. 켜져 있고 내용이 있는 캐릭터만 전송된다
        (최대 {maxCharacters}명). 위치 지정은 프롬프트가 있는 캐릭터가 2명 이상일 때만
        적용된다.
      </p>
      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, marginBottom: 8 }}>
        <input
          type="checkbox"
          checked={useCoords}
          disabled={!canPosition}
          onChange={(e) => onUseCoordsChange(e.target.checked)}
        />
        위치 지정 (5×5 그리드)
        {!canPosition && (
          <span style={{ color: "var(--nai-faint)" }}>
            — 프롬프트가 있는 캐릭터 {promptedCount}명 (2명 이상 필요)
          </span>
        )}
      </label>
      {characters.map((c, idx) => {
        const expanded = expandedId === c.id;
        return (
          <div key={c.id} style={{ border: "1px solid #ccc", borderRadius: 6, padding: 8, marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input
                type="checkbox"
                checked={c.enabled}
                onChange={(e) => update(c.id, { enabled: e.target.checked })}
                title="이 캐릭터를 전송에 포함"
              />
              <input
                value={c.name}
                onChange={(e) => update(c.id, { name: e.target.value })}
                placeholder={`캐릭터 ${idx + 1}`}
                style={{ flex: 1, minWidth: 0, padding: 4 }}
              />
              <button onClick={() => setExpandedId(expanded ? null : c.id)}>
                {expanded ? "접기" : "펼치기"}
              </button>
              <button
                title="복제"
                onClick={() => {
                  const copy: NaiCharacterPrompt = {
                    ...c,
                    id: `char-${Date.now()}-${idx}`,
                    name: `${c.name} 복사`,
                  };
                  onChange([...characters, copy]);
                }}
              >
                ⧉
              </button>
              <button
                title="삭제"
                onClick={() => {
                  if (window.confirm(`"${c.name}" 캐릭터를 삭제할까?`))
                    onChange(characters.filter((x) => x.id !== c.id));
                }}
                style={{ color: "var(--nai-danger-ink)" }}
              >
                ×
              </button>
            </div>
            {expanded && (
              <div style={{ marginTop: 8 }}>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                  프롬프트
                  <textarea
                    value={c.prompt}
                    onChange={(e) => update(c.id, { prompt: e.target.value })}
                    rows={3}
                    placeholder="예: 1girl, red dress"
                    style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
                  />
                </label>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                  네거티브
                  <textarea
                    value={c.negativePrompt}
                    onChange={(e) => update(c.id, { negativePrompt: e.target.value })}
                    rows={2}
                    placeholder="예: lowres"
                    style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
                  />
                </label>
                {positioningEnabled && (
                  <div style={{ fontSize: 12, marginTop: 4 }}>
                    위치 (5×5)
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 24px)", gap: 2, marginTop: 4 }}>
                      {CHARACTER_GRID.map((y) =>
                        CHARACTER_GRID.map((x) => (
                          <button
                            key={`${x}-${y}`}
                            onClick={() => update(c.id, { center: { x, y } })}
                            title={`(${x}, ${y})`}
                            style={{
                              width: 24,
                              height: 24,
                              borderRadius: 4,
                              border: "1px solid #bbb",
                              background: c.center.x === x && c.center.y === y ? "var(--nai-ink)" : "var(--nai-surface)",
                              cursor: "pointer",
                              padding: 0,
                            }}
                          />
                        )),
                      )}
                    </div>
                    <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: "4px 0 0" }}>
                      현재 위치: ({c.center.x}, {c.center.y})
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      <button
        onClick={() => {
          if (characters.length >= maxCharacters) return;
          const next = newCharacterPrompt(characters.length);
          onChange([...characters, next]);
          setExpandedId(next.id);
        }}
        disabled={characters.length >= maxCharacters}
      >
        + 캐릭터 추가
      </button>
      {characters.length >= maxCharacters && (
        <span style={{ fontSize: 12, color: "var(--nai-faint)", marginLeft: 8 }}>
          최대 {maxCharacters}명이다
        </span>
      )}
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// 조각 — 로컬 저장소 + 프롬프트 삽입 (nais3 fragment-overlay와 동일 취지).
// <이름>: 여러 줄이면 생성마다 한 줄 랜덤. <*이름>: 순차.
// ---------------------------------------------------------------------------

export function FragmentOverlay({
  open,
  onClose,
  fragments,
  onChange,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  fragments: NaiFragment[];
  onChange: (items: NaiFragment[]) => void;
  onInsert: (text: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  if (!open) return null;

  const q = search.trim().toLowerCase();
  const shown = q ? fragments.filter((f) => f.name.toLowerCase().includes(q)) : fragments;
  const lineCount = (content: string) =>
    content
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean).length;

  return (
    <ModalShell title="조각 (Fragments)" onClose={onClose}>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        조각은 이름으로 불러 쓰는 여러 줄짜리 프롬프트 뭉치다.{" "}
        <code>&lt;이름&gt;</code>은 생성마다 한 줄을 랜덤으로 쓰고,{" "}
        <code>&lt;*이름&gt;</code>은 다음 줄을 차례로 쓴다.
      </p>
      <input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="조각 검색"
        style={{ width: "100%", boxSizing: "border-box", padding: 6, marginBottom: 8 }}
      />
      {shown.map((f) => {
        const expanded = expandedId === f.id;
        const lines = lineCount(f.content);
        return (
          <div key={f.id} style={{ border: "1px solid #ccc", borderRadius: 6, padding: 8, marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                onClick={() => setExpandedId(expanded ? null : f.id)}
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
                  fontSize: 13,
                  padding: 0,
                }}
              >
                {f.name}
              </button>
              <span style={{ fontSize: 11, color: lines > 1 ? "var(--nai-ok-ink)" : "var(--nai-faint)" }}>
                {lines}줄
              </span>
              <button title="프롬프트에 <이름> 삽입" onClick={() => onInsert(`<${f.name}>`)}>
                삽입
              </button>
              <button title="프롬프트에 <*이름> 삽입 (순차)" onClick={() => onInsert(`<*${f.name}>`)}>
                순차 삽입
              </button>
              <button
                title="복제"
                onClick={() => {
                  const copy: NaiFragment = {
                    id: `frag-${Date.now()}`,
                    name: `${f.name} 복사`,
                    content: f.content,
                  };
                  onChange([...fragments, copy]);
                }}
              >
                ⧉
              </button>
              <button
                title="삭제"
                onClick={() => {
                  if (window.confirm(`"${f.name}" 조각을 삭제할까?`))
                    onChange(fragments.filter((x) => x.id !== f.id));
                }}
                style={{ color: "var(--nai-danger-ink)" }}
              >
                ×
              </button>
            </div>
            {expanded && (
              <div style={{ marginTop: 8 }}>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                  이름 (폴더/이름 형태도 된다)
                  <input
                    value={f.name}
                    onChange={(e) =>
                      onChange(fragments.map((x) => (x.id === f.id ? { ...x, name: e.target.value } : x)))
                    }
                    style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
                  />
                </label>
                <label style={{ display: "block", fontSize: 12 }}>
                  내용 (한 줄에 하나)
                  <textarea
                    value={f.content}
                    onChange={(e) =>
                      onChange(fragments.map((x) => (x.id === f.id ? { ...x, content: e.target.value } : x)))
                    }
                    rows={5}
                    style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
                  />
                </label>
              </div>
            )}
          </div>
        );
      })}
      {shown.length === 0 && (
        <p style={{ fontSize: 12, color: "var(--nai-faint)", textAlign: "center" }}>조각이 없다</p>
      )}
      <div style={{ display: "flex", gap: 4, marginTop: 8 }}>
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newName.trim()) {
              onChange([...fragments, { id: `frag-${Date.now()}`, name: newName.trim(), content: "" }]);
              setNewName("");
            }
          }}
          placeholder="새 조각 이름"
          style={{ flex: 1, padding: 6 }}
        />
        <button
          onClick={() => {
            if (!newName.trim()) return;
            onChange([...fragments, { id: `frag-${Date.now()}`, name: newName.trim(), content: "" }]);
            setNewName("");
          }}
        >
          + 새 조각
        </button>
      </div>
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// 슬롯 — 로컬 저장소 + 프롬프트 삽입 (nais3 slot-dialog와 동일 취지).
// <@이름>: 체크된 줄 중 하나를 쓴다. <@a|b>: 그 자리에서 하나를 고른다.
// ---------------------------------------------------------------------------

export function SlotDialog({
  open,
  onClose,
  slots,
  onChange,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  slots: NaiSlot[];
  onChange: (items: NaiSlot[]) => void;
  onInsert: (text: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newLine, setNewLine] = useState("");
  if (!open) return null;

  const q = search.trim().toLowerCase();
  const shown = q ? slots.filter((s) => s.name.toLowerCase().includes(q)) : slots;
  const selected = slots.find((s) => s.id === selectedId) ?? null;

  const updateSlot = (id: string, patch: Partial<NaiSlot>) =>
    onChange(slots.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  return (
    <ModalShell title="슬롯 (Slots)" onClose={onClose} width={720}>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        슬롯은 이름으로 불러 쓰는 줄 목록이다. 프롬프트에 <code>&lt;@이름&gt;</code>을
        적으면 체크된 줄 중 하나가 들어간다. (1회 생성에서는 랜덤 한 줄 — 조합을
        펼쳐 여러 장을 만드는 큐는 다음 단계에서.)
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <div style={{ width: 200, flexShrink: 0 }}>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="슬롯 검색"
            style={{ width: "100%", boxSizing: "border-box", padding: 6, marginBottom: 8 }}
          />
          {shown.map((s) => (
            <div
              key={s.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                padding: "6px 8px",
                borderRadius: 4,
                background: s.id === selectedId ? "var(--nai-surface-2)" : undefined,
                marginBottom: 2,
              }}
            >
              <button
                onClick={() => setSelectedId(s.id)}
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
                  fontSize: 13,
                  padding: 0,
                }}
              >
                {s.name} ({s.lines.filter((l) => l.checked).length}/{s.lines.length})
              </button>
              <button title="프롬프트에 <@이름> 삽입" onClick={() => onInsert(`<@${s.name}>`)}>
                삽입
              </button>
              <button
                title="삭제"
                onClick={() => {
                  if (window.confirm(`"${s.name}" 슬롯을 삭제할까?`)) {
                    onChange(slots.filter((x) => x.id !== s.id));
                    if (selectedId === s.id) setSelectedId(null);
                  }
                }}
                style={{ border: "none", background: "none", cursor: "pointer", color: "var(--nai-danger-ink)" }}
              >
                ×
              </button>
            </div>
          ))}
          {shown.length === 0 && (
            <p style={{ fontSize: 12, color: "var(--nai-faint)", textAlign: "center" }}>슬롯이 없다</p>
          )}
          <div style={{ display: "flex", gap: 4, marginTop: 8 }}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newName.trim()) {
                  const item: NaiSlot = { id: `slot-${Date.now()}`, name: newName.trim(), lines: [] };
                  onChange([...slots, item]);
                  setSelectedId(item.id);
                  setNewName("");
                }
              }}
              placeholder="새 슬롯 이름"
              style={{ flex: 1, minWidth: 0, padding: 6 }}
            />
            <button
              onClick={() => {
                if (!newName.trim()) return;
                const item: NaiSlot = { id: `slot-${Date.now()}`, name: newName.trim(), lines: [] };
                onChange([...slots, item]);
                setSelectedId(item.id);
                setNewName("");
              }}
            >
              +
            </button>
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          {selected ? (
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 8 }}>
                이름
                <input
                  value={selected.name}
                  onChange={(e) => updateSlot(selected.id, { name: e.target.value })}
                  style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
                />
              </label>
              <div style={{ fontSize: 12, marginBottom: 4 }}>줄 목록 (체크한 줄만 쓴다)</div>
              {selected.lines.map((line, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 4 }}>
                  <input
                    type="checkbox"
                    checked={line.checked}
                    onChange={(e) =>
                      updateSlot(selected.id, {
                        lines: selected.lines.map((l, j) =>
                          j === i ? { ...l, checked: e.target.checked } : l,
                        ),
                      })
                    }
                  />
                  <input
                    value={line.text}
                    onChange={(e) =>
                      updateSlot(selected.id, {
                        lines: selected.lines.map((l, j) =>
                          j === i ? { ...l, text: e.target.value } : l,
                        ),
                      })
                    }
                    style={{ flex: 1, minWidth: 0, padding: 4 }}
                  />
                  <button
                    onClick={() =>
                      updateSlot(selected.id, { lines: selected.lines.filter((_, j) => j !== i) })
                    }
                    style={{ border: "none", background: "none", cursor: "pointer", color: "var(--nai-danger-ink)" }}
                  >
                    ×
                  </button>
                </div>
              ))}
              <div style={{ display: "flex", gap: 4, marginTop: 8 }}>
                <input
                  value={newLine}
                  onChange={(e) => setNewLine(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newLine.trim()) {
                      updateSlot(selected.id, {
                        lines: [...selected.lines, { text: newLine.trim(), checked: true }],
                      });
                      setNewLine("");
                    }
                  }}
                  placeholder="새 줄 추가"
                  style={{ flex: 1, minWidth: 0, padding: 6 }}
                />
                <button
                  onClick={() => {
                    if (!newLine.trim()) return;
                    updateSlot(selected.id, {
                      lines: [...selected.lines, { text: newLine.trim(), checked: true }],
                    });
                    setNewLine("");
                  }}
                >
                  추가
                </button>
              </div>
            </div>
          ) : (
            <p style={{ fontSize: 12, color: "var(--nai-faint)" }}>왼쪽에서 슬롯을 고르거나 새로 만들어 주세요.</p>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
