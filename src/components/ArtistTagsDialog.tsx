// 작가 태그 분석 팝업 — 좌: 이미지 / 우: artist: 태그 칩 목록(클릭 = 제외/포함).
// nais3-personal의 artist-tags-dialog.tsx와 동일.
// 선택된 태그만 하단 텍스트로 모아 복사하거나 생성 프롬프트에 추가한다.
// 분석은 Hugging Face Space(Kaloscope 스타일 분류기)를 직접 부른다 — 인터넷 필요, 무료.

import { useEffect, useState } from "react";
import { analyzeArtists, formatScore, type ArtistTag } from "../lib/artistAnalysis";

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/^data:[^,]+,/, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function ArtistTagsDialog({
  open,
  imageBase64,
  onClose,
  onAppendToPrompt,
}: {
  open: boolean;
  /** 분석할 이미지 (base64, data: 접두어 있어도 된다) */
  imageBase64: string | null;
  onClose: () => void;
  onAppendToPrompt: (text: string) => void;
}): React.JSX.Element | null {
  const [loading, setLoading] = useState(false);
  const [tags, setTags] = useState<ArtistTag[]>([]);
  const [error, setError] = useState<string | null>(null);
  // 기본: 유사도 10% 초과만 선택 (NAIS2와 동일 컷) — 나머지는 칩 클릭으로 추가
  const [excluded, setExcluded] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open || !imageBase64) return;
    let alive = true;
    setLoading(true);
    setTags([]);
    setError(null);
    setExcluded(new Set());
    void (async () => {
      try {
        const result = await analyzeArtists(base64ToBytes(imageBase64));
        if (!alive) return;
        setTags(result);
        setExcluded(new Set(result.filter((t) => t.score <= 0.1).map((t) => t.label)));
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, imageBase64]);

  if (!open) return null;

  const toggle = (label: string): void =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });

  const selectedText = tags
    .filter((t) => !excluded.has(t.label))
    .map((t) => t.label)
    .join(", ");

  return (
    <div
      role="dialog"
      aria-label="작가 태그 분석"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0,0,0,0.5)",
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          maxHeight: "85vh",
          width: 680,
          maxWidth: "100%",
          borderRadius: 8,
          background: "var(--nai-surface)",
          overflow: "hidden",
        }}
      >
        <div style={{ borderBottom: "1px solid #ddd", padding: "14px 20px", fontSize: 15, fontWeight: 600 }}>
          작가 태그 분석{" "}
          <span style={{ fontSize: 12, fontWeight: 400, color: "var(--nai-faint)" }}>
            — 그림체가 닮은 작가 추정 (Kaloscope)
          </span>
        </div>

        {loading ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, padding: "64px 0", color: "var(--nai-muted)" }}>
            <span style={{ fontSize: 18 }}>…</span>
            <p style={{ margin: 0, fontSize: 13 }}>그림체를 분석하고 있다 — 몇 초 걸릴 수 있다.</p>
          </div>
        ) : error ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: "56px 16px", color: "var(--nai-danger-ink)" }}>
            <p style={{ maxWidth: "80%", margin: 0, textAlign: "center", fontSize: 13 }}>{error}</p>
            <p style={{ margin: 0, fontSize: 12, color: "var(--nai-muted)" }}>
              Hugging Face Space를 직접 부른다 — 인터넷 연결이 필요하다.
            </p>
          </div>
        ) : (
          <div style={{ display: "flex", flex: 1, minHeight: 0, gap: 16, overflowY: "auto", padding: 20 }}>
            {/* 좌: 이미지 */}
            <div style={{ display: "flex", width: "42%", flexShrink: 0, flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                  borderRadius: 8,
                  border: "1px solid #ddd",
                  background: "var(--nai-paper)",
                }}
              >
                {imageBase64 ? (
                  <img
                    src={imageBase64.startsWith("data:") ? imageBase64 : `data:image/png;base64,${imageBase64}`}
                    style={{ maxHeight: 300, width: "100%", objectFit: "contain" }}
                    alt=""
                  />
                ) : (
                  <div style={{ display: "flex", height: 160, alignItems: "center", justifyContent: "center", color: "var(--nai-faint)" }}>
                    이미지 없음
                  </div>
                )}
              </div>
            </div>

            {/* 우: 태그 칩 + 선택 결과 */}
            <div style={{ display: "flex", flex: 1, minWidth: 0, flexDirection: "column", gap: 12 }}>
              {/* 한 줄에 하나씩 — 이름 길이와 무관하게 정렬이 흐트러지지 않게 */}
              <div style={{ display: "flex", flex: 1, minHeight: 0, flexDirection: "column", gap: 4, overflowY: "auto" }}>
                {tags.length === 0 && <span style={{ fontSize: 12, color: "var(--nai-muted)" }}>닮은 작가를 찾지 못했다.</span>}
                {tags.map((tag) => {
                  const off = excluded.has(tag.label);
                  return (
                    <button
                      key={tag.label}
                      onClick={() => toggle(tag.label)}
                      title={off ? "클릭하면 포함" : "클릭하면 제외"}
                      style={{
                        display: "flex",
                        width: "100%",
                        flexShrink: 0,
                        alignItems: "center",
                        gap: 6,
                        borderRadius: 6,
                        border: off ? "1px solid #ddd" : "1px solid #9db8e8",
                        background: off ? "transparent" : "var(--nai-accent-soft)",
                        padding: "4px 8px",
                        fontSize: 11.5,
                        color: off ? "var(--nai-faint)" : "var(--nai-ink)",
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ minWidth: 0, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>
                        {tag.label}
                      </span>
                      <span style={{ flexShrink: 0, fontFamily: "monospace", fontSize: 10, color: "var(--nai-faint)" }}>
                        {formatScore(tag.score)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div style={{ display: "flex", flex: "none", minHeight: 0, flexDirection: "column" }}>
                <p style={{ margin: "0 0 4px", fontSize: 12, fontWeight: 600, color: "var(--nai-muted)" }}>선택한 태그</p>
                <textarea
                  readOnly
                  value={selectedText}
                  placeholder="선택한 태그가 없다"
                  style={{
                    display: "block",
                    height: 96,
                    width: "100%",
                    resize: "none",
                    overflowY: "auto",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    borderRadius: 6,
                    border: "1px solid #ddd",
                    background: "var(--nai-paper)",
                    padding: 8,
                    fontFamily: "monospace",
                    fontSize: 12,
                    lineHeight: 1.6,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
              </div>
            </div>
          </div>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            borderTop: "1px solid #ddd",
            padding: "12px 20px",
          }}
        >
          <button onClick={onClose} style={{ padding: "6px 12px", cursor: "pointer" }}>
            닫기
          </button>
          <button
            disabled={!selectedText}
            onClick={() => {
              onAppendToPrompt(selectedText);
              onClose();
            }}
            style={{ padding: "6px 12px", cursor: selectedText ? "pointer" : "default" }}
          >
            프롬프트에 추가
          </button>
          <button
            disabled={!selectedText}
            onClick={() => {
              void navigator.clipboard.writeText(selectedText);
            }}
            style={{ padding: "6px 12px", fontWeight: 600, cursor: selectedText ? "pointer" : "default" }}
          >
            복사
          </button>
        </div>
      </div>
    </div>
  );
}
