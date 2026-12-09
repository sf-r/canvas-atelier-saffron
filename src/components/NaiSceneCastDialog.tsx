// 출연(캐스트) 관리 다이얼로그 — nais3 scene-cast-dialog.tsx와 같은 역할.
// 상단 빌더에서 캐릭터 프롬프트/캐릭레퍼/바이브를 선택한 뒤 "출연 추가"로 확정하고,
// 하단 목록에서 기존 출연을 편집/삭제한다. 출연마다 고유색이 자동 배정되어
// 씬 카드 예약 배지에 그 색으로 표시된다 (사이드바 예약 = 빨강).
// nais3는 Radix Dialog + dnd-kit을 쓰지만, 이 팝업은 인라인 스타일 + ↑↓ 버튼으로 적응했다.

import { useState } from "react";
import type { NaiCharacterPrompt } from "../lib/naiPrompt";
import type { NaiCharRefItem, NaiVibeItem } from "../lib/naiRefs";
import { nextCastColor, type NaiSceneCast } from "../lib/naiScene";

export interface NaiSceneCastDialogProps {
  open: boolean;
  onClose: () => void;
  characters: NaiCharacterPrompt[];
  charRefs: NaiCharRefItem[];
  vibes: NaiVibeItem[];
  casts: NaiSceneCast[];
  onAdd: (data: Omit<NaiSceneCast, "id" | "color">) => void;
  onUpdate: (id: string, patch: Partial<NaiSceneCast>) => void;
  onRemove: (id: string) => void;
  onReorder: (ids: string[]) => void;
}

export default function NaiSceneCastDialog({
  open,
  onClose,
  characters,
  charRefs,
  vibes,
  casts,
  onAdd,
  onUpdate,
  onRemove,
  onReorder,
}: NaiSceneCastDialogProps) {
  // 빌더 — 선택을 모아뒀다가 "출연 추가"(또는 편집 중이면 "변경 저장")로 확정.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [characterIds, setCharacterIds] = useState<string[]>([]);
  const [charRefIds, setCharRefIds] = useState<string[]>([]);
  const [vibeIds, setVibeIds] = useState<string[]>([]);

  if (!open) return null;

  const editing = editingId ? (casts.find((c) => c.id === editingId) ?? null) : null;
  const builderColor = editing ? editing.color : nextCastColor(casts);
  const hasSelection = characterIds.length > 0 || charRefIds.length > 0 || vibeIds.length > 0;

  function toggle(ids: string[], setIds: (v: string[]) => void, id: string): void {
    setIds(ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id]);
  }

  function resetBuilder(): void {
    setEditingId(null);
    setName("");
    setCharacterIds([]);
    setCharRefIds([]);
    setVibeIds([]);
  }

  function startEdit(cast: NaiSceneCast): void {
    setEditingId(cast.id);
    setName(cast.name);
    setCharacterIds(cast.characterIds);
    setCharRefIds(cast.charRefIds);
    setVibeIds(cast.vibeIds);
  }

  function submit(): void {
    const data = {
      name: name.trim() || `출연 ${casts.length + 1}`,
      characterIds,
      charRefIds,
      vibeIds,
    };
    if (editingId) onUpdate(editingId, data);
    else onAdd(data);
    resetBuilder();
  }

  function moveCast(id: string, direction: -1 | 1): void {
    const idx = casts.findIndex((c) => c.id === id);
    const other = casts[idx + direction];
    if (idx < 0 || !other) return;
    const next = [...casts];
    next[idx] = other;
    next[idx + direction] = casts[idx];
    onReorder(next.map((c) => c.id));
  }

  const panelStyle: React.CSSProperties = {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.5)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 60,
  };
  const boxStyle: React.CSSProperties = {
    width: "min(860px, 94vw)",
    maxHeight: "86vh",
    overflowY: "auto",
    background: "var(--nai-surface)",
    color: "var(--nai-text)",
    border: "1px solid var(--nai-line)",
    borderRadius: 8,
    padding: 16,
  };

  return (
    <div style={panelStyle} onClick={onClose}>
      <div style={boxStyle} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 15, flex: 1 }}>출연 관리</h3>
          <button onClick={onClose} style={{ cursor: "pointer" }}>
            ✕
          </button>
        </div>
        <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0 12px" }}>
          출연은 예약에 붙는 캐릭터·레퍼런스 구성이다. 아래에서 고른 뒤 "출연 추가"를 누르면
          씬 예약(+)이 그 구성으로 기록된다. 출연을 고르지 않으면 지금 생성 폼 설정으로 예약한다.
        </p>

        {/* ── 빌더: 선택 → 출연 추가 ── */}
        <div
          style={{
            border: "1px solid var(--nai-line)",
            borderRadius: 6,
            padding: 12,
            marginBottom: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <span
              style={{
                width: 20,
                height: 20,
                borderRadius: 4,
                background: builderColor,
                flexShrink: 0,
              }}
              title="이 출연의 예약 배지 색"
            />
            <input
              value={name}
              placeholder={`출연 이름 (비워두면 출연 ${casts.length + 1})`}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: 1, minWidth: 0, padding: "6px 8px" }}
            />
            {editingId && (
              <button onClick={resetBuilder} style={{ cursor: "pointer" }}>
                편집 취소
              </button>
            )}
            <button
              onClick={submit}
              disabled={!hasSelection && !name.trim()}
              style={{ cursor: "pointer", fontWeight: 600 }}
            >
              {editingId ? "변경 저장" : "출연 추가"}
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
            <section>
              <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 600 }}>
                캐릭터 프롬프트 {characterIds.length > 0 && `(${characterIds.length})`}
              </p>
              <div
                style={{
                  height: 180,
                  overflowY: "auto",
                  border: "1px solid var(--nai-line)",
                  borderRadius: 4,
                  padding: 6,
                }}
              >
                {characters.length === 0 && (
                  <p style={{ fontSize: 12, color: "var(--nai-muted)", textAlign: "center" }}>
                    캐릭터 프롬프트가 없다
                  </p>
                )}
                {characters.map((c) => {
                  const checked = characterIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() => toggle(characterIds, setCharacterIds, c.id)}
                      style={{
                        display: "flex",
                        gap: 6,
                        width: "100%",
                        textAlign: "left",
                        padding: "4px 6px",
                        background: checked ? "var(--nai-accent-soft)" : "transparent",
                        border: "none",
                        cursor: "pointer",
                        color: "var(--nai-text)",
                      }}
                    >
                      <span>{checked ? "✓" : "○"}</span>
                      <span style={{ minWidth: 0 }}>
                        <span
                          style={{
                            display: "block",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          {c.name || "이름 없음"}
                        </span>
                        {c.prompt && (
                          <span
                            style={{
                              display: "block",
                              fontSize: 10,
                              color: "var(--nai-muted)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {c.prompt}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
            <section>
              <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 600 }}>
                캐릭터 레퍼런스 {charRefIds.length > 0 && `(${charRefIds.length})`}
              </p>
              <div
                style={{
                  height: 180,
                  overflowY: "auto",
                  border: "1px solid var(--nai-line)",
                  borderRadius: 4,
                  padding: 6,
                }}
              >
                {charRefs.length === 0 ? (
                  <p style={{ fontSize: 12, color: "var(--nai-muted)", textAlign: "center" }}>
                    캐릭터 레퍼런스가 없다
                  </p>
                ) : (
                  <div
                    style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 6 }}
                  >
                    {charRefs.map((item, i) => {
                      const checked = charRefIds.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          onClick={() => toggle(charRefIds, setCharRefIds, item.id)}
                          title={item.name}
                          style={{
                            position: "relative",
                            aspectRatio: "1 / 1",
                            overflow: "hidden",
                            borderRadius: 4,
                            border: checked
                              ? "2px solid var(--nai-accent)"
                              : "1px solid var(--nai-line)",
                            padding: 0,
                            cursor: "pointer",
                            background: "var(--nai-surface)",
                          }}
                        >
                          {item.thumbnail ? (
                            <img
                              src={item.thumbnail}
                              alt=""
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                                opacity: checked ? 1 : 0.55,
                                filter: checked ? "none" : "grayscale(1)",
                              }}
                            />
                          ) : (
                            <span
                              style={{
                                display: "grid",
                                placeItems: "center",
                                width: "100%",
                                height: "100%",
                                color: "var(--nai-muted)",
                              }}
                            >
                              #{i + 1}
                            </span>
                          )}
                          <span
                            style={{
                              position: "absolute",
                              left: 2,
                              top: 2,
                              background: "rgba(0,0,0,0.55)",
                              color: "#fff",
                              borderRadius: 2,
                              padding: "0 3px",
                              fontSize: 9,
                            }}
                          >
                            #{i + 1}
                          </span>
                          {checked && (
                            <span
                              style={{
                                position: "absolute",
                                right: 2,
                                bottom: 2,
                                background: "var(--nai-accent)",
                                color: "#fff",
                                borderRadius: 2,
                                padding: "0 4px",
                                fontSize: 10,
                              }}
                            >
                              ✓
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
            <section>
              <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 600 }}>
                바이브 {vibeIds.length > 0 && `(${vibeIds.length})`}
              </p>
              <div
                style={{
                  height: 180,
                  overflowY: "auto",
                  border: "1px solid var(--nai-line)",
                  borderRadius: 4,
                  padding: 6,
                }}
              >
                {vibes.length === 0 ? (
                  <p style={{ fontSize: 12, color: "var(--nai-muted)", textAlign: "center" }}>
                    바이브가 없다
                  </p>
                ) : (
                  <div
                    style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 6 }}
                  >
                    {vibes.map((item, i) => {
                      const checked = vibeIds.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          onClick={() => toggle(vibeIds, setVibeIds, item.id)}
                          title={item.name}
                          style={{
                            position: "relative",
                            aspectRatio: "1 / 1",
                            overflow: "hidden",
                            borderRadius: 4,
                            border: checked
                              ? "2px solid var(--nai-accent)"
                              : "1px solid var(--nai-line)",
                            padding: 0,
                            cursor: "pointer",
                            background: "var(--nai-surface)",
                          }}
                        >
                          {item.thumbnail ? (
                            <img
                              src={item.thumbnail}
                              alt=""
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                                opacity: checked ? 1 : 0.55,
                                filter: checked ? "none" : "grayscale(1)",
                              }}
                            />
                          ) : (
                            <span
                              style={{
                                display: "grid",
                                placeItems: "center",
                                width: "100%",
                                height: "100%",
                                color: "var(--nai-muted)",
                              }}
                            >
                              #{i + 1}
                            </span>
                          )}
                          <span
                            style={{
                              position: "absolute",
                              left: 2,
                              top: 2,
                              background: "rgba(0,0,0,0.55)",
                              color: "#fff",
                              borderRadius: 2,
                              padding: "0 3px",
                              fontSize: 9,
                            }}
                          >
                            #{i + 1}
                          </span>
                          {checked && (
                            <span
                              style={{
                                position: "absolute",
                                right: 2,
                                bottom: 2,
                                background: "var(--nai-accent)",
                                color: "#fff",
                                borderRadius: 2,
                                padding: "0 4px",
                                fontSize: 10,
                              }}
                            >
                              ✓
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* 선택 요약 칩 (클릭 = 해제) */}
          <div
            style={{
              marginTop: 8,
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              minHeight: 26,
              alignItems: "center",
            }}
          >
            {!hasSelection && (
              <span style={{ fontSize: 11, color: "var(--nai-muted)" }}>
                고른 캐릭터·레퍼런스가 여기에 나온다
              </span>
            )}
            {characterIds.map((id) => {
              const c = characters.find((x) => x.id === id);
              return (
                <button
                  key={`c${id}`}
                  onClick={() => toggle(characterIds, setCharacterIds, id)}
                  title="클릭하면 해제"
                  style={{
                    maxWidth: 180,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    borderRadius: 4,
                    padding: "3px 8px",
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                >
                  {c ? c.name || c.prompt.split(",")[0] || "캐릭터" : "지워진 캐릭터"}
                </button>
              );
            })}
            {charRefIds.map((id, i) => (
              <button
                key={`r${id}`}
                onClick={() => toggle(charRefIds, setCharRefIds, id)}
                title="클릭하면 해제"
                style={{
                  maxWidth: 180,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  borderRadius: 4,
                  padding: "3px 8px",
                  fontSize: 11,
                  cursor: "pointer",
                }}
              >
                {charRefs.find((x) => x.id === id)?.name || `레퍼런스 ${i + 1}`}
              </button>
            ))}
            {vibeIds.map((id, i) => (
              <button
                key={`v${id}`}
                onClick={() => toggle(vibeIds, setVibeIds, id)}
                title="클릭하면 해제"
                style={{
                  maxWidth: 180,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  borderRadius: 4,
                  padding: "3px 8px",
                  fontSize: 11,
                  cursor: "pointer",
                }}
              >
                {vibes.find((x) => x.id === id)?.name || `바이브 ${i + 1}`}
              </button>
            ))}
          </div>
        </div>

        {/* ── 출연 목록 ── */}
        <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 6px" }}>
          출연 {casts.length}개
        </p>
        {casts.length === 0 ? (
          <div
            style={{
              border: "2px dashed var(--nai-line)",
              borderRadius: 8,
              padding: 24,
              textAlign: "center",
              color: "var(--nai-muted)",
              fontSize: 12,
            }}
          >
            위에서 고르고 "출연 추가"를 눌러 주세요
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {casts.map((cast, idx) => {
              const charNames = cast.characterIds
                .map((id) => {
                  const c = characters.find((x) => x.id === id);
                  return c ? c.name || c.prompt.split(",")[0] : null;
                })
                .filter(Boolean)
                .join(", ");
              return (
                <div
                  key={cast.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    border:
                      cast.id === editingId
                        ? "1px solid var(--nai-accent)"
                        : "1px solid var(--nai-line)",
                    borderRadius: 6,
                    padding: "8px 10px",
                  }}
                >
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: "50%",
                      background: cast.color,
                      flexShrink: 0,
                    }}
                    title="예약 배지 색"
                  />
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      flexShrink: 0,
                      maxWidth: 160,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {cast.name || "이름 없음"}
                  </span>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontSize: 11,
                      color: "var(--nai-muted)",
                    }}
                  >
                    {charNames && <span>👤 {charNames}</span>}
                    {cast.charRefIds.length > 0 && (
                      <span style={{ marginLeft: 8 }}>
                        레퍼런스 {cast.charRefIds.length}개
                      </span>
                    )}
                    {cast.vibeIds.length > 0 && (
                      <span style={{ marginLeft: 8 }}>바이브 {cast.vibeIds.length}개</span>
                    )}
                    {!charNames && cast.charRefIds.length === 0 && cast.vibeIds.length === 0 && (
                      <span>구성 없음</span>
                    )}
                  </span>
                  <button
                    onClick={() => moveCast(cast.id, -1)}
                    disabled={idx === 0}
                    title="위로"
                    style={{ cursor: "pointer" }}
                  >
                    ↑
                  </button>
                  <button
                    onClick={() => moveCast(cast.id, 1)}
                    disabled={idx === casts.length - 1}
                    title="아래로"
                    style={{ cursor: "pointer" }}
                  >
                    ↓
                  </button>
                  <button onClick={() => startEdit(cast)} title="편집" style={{ cursor: "pointer" }}>
                    ✎
                  </button>
                  <button
                    onClick={() => {
                      if (cast.id === editingId) resetBuilder();
                      onRemove(cast.id);
                    }}
                    title="출연 삭제 — 남은 예약은 생성에서 빠진다"
                    style={{ cursor: "pointer", color: "var(--nai-danger-ink)" }}
                  >
                    🗑
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
