// 씬 탭 — nais3-personal scene-mode.tsx와 같은 역할.
// 프리셋 드롭다운 + 출연 셀렉터 + 씬 카드 그리드 + 씬 상세(프롬프트·해상도·예약·생성 이미지).
// nais3는 Electron main + SQLite + dnd-kit + Radix UI를 쓰지만, 이 팝업은
// IndexedDB(localStorage 출연) + ↑↓ 버튼 정렬 + 인라인 스타일로 적응했다.
// 생성(예약 실행)은 NaiPopup의 큐를 쓴다 — 패널은 onGenerateReserved/onGenerateOne으로만 부른다.

import { useEffect, useRef, useState } from "react";
import type { NaiGeneratedImage } from "../lib/nai";
import { NAI_SIZES } from "../lib/nai";
import { blobToDataUrl } from "../lib/naiLibrary";
import { snap64 } from "../lib/naiPngMetadata";
import type { NaiCharacterPrompt } from "../lib/naiPrompt";
import type { NaiCharRefItem, NaiVibeItem } from "../lib/naiRefs";
import {
  stripExtension,
  type NaiRefKind,
  type NaiRefSendSource,
} from "../lib/naiRefs";
import {
  adjustSceneReserve,
  adjustSceneReserveAll,
  bulkAdjustSceneReserve,
  bulkClearSceneFavorites,
  bulkClearSceneImages,
  bulkDeleteScenes,
  bulkMoveScenes,
  bulkSetSceneResolution,
  clearSceneReserveAll,
  createScene,
  createScenePreset,
  deleteNonFavoriteSceneImages,
  deleteScene,
  deleteSceneImage,
  deleteScenePreset,
  downloadBlob,
  duplicateScene,
  exportScenesZip,
  importScenesToPreset,
  listSceneImages,
  listScenePresets,
  listScenes,
  loadActiveSceneCastId,
  loadSceneCardOrientation,
  loadSceneCasts,
  loadSceneColumns,
  NAI_SCENE_CARD_ASPECT,
  NAI_SCENE_PAGE,
  nextCastColor,
  parseSceneImport,
  reorderScenePresets,
  reorderScenes,
  renameScenePreset,
  reserveBadges,
  reservedTotal,
  saveActiveSceneCastId,
  saveSceneCardOrientation,
  saveSceneCasts,
  saveSceneColumns,
  scenesJsonForPreset,
  setPresetDefaultResolution,
  setSceneReserve,
  toggleSceneImageFavorite,
  updateScene,
  type NaiScene,
  type NaiSceneCardOrientation,
  type NaiSceneCast,
  type NaiSceneImage,
  type NaiScenePreset,
} from "../lib/naiScene";
import NaiSceneCastDialog from "./NaiSceneCastDialog";

export interface NaiScenePanelProps {
  characters: NaiCharacterPrompt[];
  vibes: NaiVibeItem[];
  charRefs: NaiCharRefItem[];
  /** 예약 +/- 단위 (생성 탭의 장수 — nais3 batchCount와 동일). */
  batchCount: number;
  busy: boolean;
  refreshSignal: number;
  /** 모든 프리셋의 예약을 프리셋 순서대로 전부 큐에 넣는다 (nais3 generateReserved와 동일). */
  onGenerateReserved: () => void;
  /** 이 씬 1장 바로 생성 (예약 없이 — NAIS2식, 현재 선택된 출연으로). */
  onGenerateOne: (sceneId: string, castId: string) => void;
  onOpenInDirector: (image: NaiGeneratedImage) => void;
  /** 참조로 보내기 — 원본 이미지를 바이브/캐릭터 레퍼런스 저장소로 바로 보낸다. */
  onSendToRef: (kind: NaiRefKind, sources: NaiRefSendSource[]) => void;
}

const BTN: React.CSSProperties = {
  padding: "5px 10px",
  borderRadius: 4,
  border: "1px solid var(--nai-line)",
  background: "var(--nai-surface)",
  color: "var(--nai-text)",
  cursor: "pointer",
  fontSize: 12,
  whiteSpace: "nowrap",
};

export default function NaiScenePanel({
  characters,
  vibes,
  charRefs,
  batchCount,
  busy,
  refreshSignal,
  onGenerateReserved,
  onGenerateOne,
  onOpenInDirector,
  onSendToRef,
}: NaiScenePanelProps) {
  const [presets, setPresets] = useState<NaiScenePreset[]>([]);
  const [activePresetId, setActivePresetId] = useState("");
  const [scenes, setScenes] = useState<NaiScene[]>([]);
  const [casts, setCasts] = useState<NaiSceneCast[]>(() => loadSceneCasts());
  const [activeCastId, setActiveCastId] = useState(() => loadActiveSceneCastId());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [columns, setColumns] = useState(() => loadSceneColumns());
  const [cardOrientation, setCardOrientation] = useState<NaiSceneCardOrientation>(() =>
    loadSceneCardOrientation(),
  );
  const [message, setMessage] = useState<string | null>(null);
  const [castDialogOpen, setCastDialogOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [castMenuOpen, setCastMenuOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");
  const [jsonDrag, setJsonDrag] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);
  // 씬 상세 상태.
  const [detailImages, setDetailImages] = useState<NaiSceneImage[]>([]);
  const [detailTotal, setDetailTotal] = useState(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [detailCols, setDetailCols] = useState(3);
  const selectionAnchor = useRef<string | null>(null);

  const activePreset = presets.find((p) => p.id === activePresetId) ?? null;
  const selected = scenes.find((s) => s.id === selectedId) ?? null;
  const activeCast = casts.find((c) => c.id === activeCastId) ?? null;
  const totalReserved = reservedTotal(scenes);

  async function reloadPresets(): Promise<NaiScenePreset[]> {
    const list = await listScenePresets();
    setPresets(list);
    return list;
  }

  async function reloadScenes(presetId: string): Promise<void> {
    setScenes(await listScenes(presetId));
  }

  useEffect(() => {
    void (async () => {
      const list = await reloadPresets();
      const first = list[0];
      if (first) {
        setActivePresetId((prev) => (list.some((p) => p.id === prev) ? prev : first.id));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  useEffect(() => {
    if (!activePresetId) return;
    void reloadScenes(activePresetId);
  }, [activePresetId, refreshSignal]);

  useEffect(() => {
    if (!selectedId) return;
    setDetailImages([]);
    setDetailTotal(0);
    setFavoritesOnly(false);
    void loadDetailImages(selectedId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, refreshSignal]);

  // ESC로 씬 목록으로 돌아간다.
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (e.key === "Escape" && selectedId) setSelectedId(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

  async function loadDetailImages(sceneId: string, reset: boolean): Promise<void> {
    if (detailLoading && !reset) return;
    setDetailLoading(true);
    try {
      const { items, total } = await listSceneImages(sceneId, {
        offset: reset ? 0 : detailImages.length,
        limit: NAI_SCENE_PAGE,
        favoritesOnly,
      });
      setDetailImages((prev) => (reset ? items : [...prev, ...items]));
      setDetailTotal(total);
    } finally {
      setDetailLoading(false);
    }
  }

  async function refreshAfterSceneChange(): Promise<void> {
    if (activePresetId) await reloadScenes(activePresetId);
  }

  async function handleImportJson(files: { name: string; text: string }[]): Promise<void> {
    const parsed = files.map((f) => {
      try {
        return parseSceneImport(f.text);
      } catch {
        return null;
      }
    });
    if (parsed.every((list) => list === null)) {
      setMessage("씬 JSON 형식을 알 수 없다.");
      return;
    }
    const imported = parsed.flatMap((list) => list ?? []);
    if (imported.length === 0) {
      setMessage("가져올 씬이 없다.");
      return;
    }
    const count = await importScenesToPreset(activePresetId, imported);
    setMessage(`${count}개 씬을 가져왔다.`);
    await refreshAfterSceneChange();
  }

  async function handleExportJson(): Promise<void> {
    downloadBlob(
      new Blob([scenesJsonForPreset(scenes)], { type: "application/json" }),
      "nais3-scenes.json",
    );
  }

  async function handleExportZip(): Promise<void> {
    try {
      const result = await exportScenesZip(
        scenes.map((s) => s.id),
        (done, total) => setMessage(`ZIP 만드는 중… ${done}/${total}장`),
      );
      if (result === null) {
        setMessage("내보낼 이미지가 없다.");
        return;
      }
      if (result === "cancelled") return;
      setMessage(
        `ZIP으로 ${result.count}장 내보냈다.${result.path ? ` (${result.path})` : ""}`,
      );
    } catch {
      setMessage("ZIP으로 내보내지 못했다.");
    }
  }

  async function handleBulkExportZip(): Promise<void> {
    const ids = [...selection];
    if (ids.length === 0) return;
    try {
      const result = await exportScenesZip(ids, (done, total) =>
        setMessage(`ZIP 만드는 중… ${done}/${total}장`),
      );
      if (result === null) {
        setMessage("내보낼 이미지가 없다.");
        return;
      }
      if (result === "cancelled") return;
      setMessage(
        `선택한 씬 ${result.count}장을 ZIP으로 내보냈다.${result.path ? ` (${result.path})` : ""}`,
      );
    } catch {
      setMessage("ZIP으로 내보내지 못했다.");
    }
  }

  function toggleSelected(id: string): void {
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    selectionAnchor.current = id;
  }

  function rangeSelect(id: string): void {
    const from = scenes.findIndex((s) => s.id === selectionAnchor.current);
    const to = scenes.findIndex((s) => s.id === id);
    if (from === -1 || to === -1) {
      toggleSelected(id);
      return;
    }
    const next = new Set(selection);
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) next.add(scenes[i].id);
    setSelection(next);
  }

  async function moveScene(id: string, direction: -1 | 1): Promise<void> {
    const idx = scenes.findIndex((s) => s.id === id);
    const other = scenes[idx + direction];
    if (idx < 0 || !other) return;
    const next = [...scenes];
    next[idx] = other;
    next[idx + direction] = scenes[idx];
    setScenes(next);
    await reorderScenes(next.map((s) => s.id));
  }

  async function movePreset(id: string, direction: -1 | 1): Promise<void> {
    const idx = presets.findIndex((p) => p.id === id);
    const other = presets[idx + direction];
    if (idx < 0 || !other) return;
    const next = [...presets];
    next[idx] = other;
    next[idx + direction] = presets[idx];
    setPresets(next);
    await reorderScenePresets(next.map((p) => p.id));
  }

  function setActiveCast(id: string): void {
    setActiveCastId(id);
    saveActiveSceneCastId(id);
    setCastMenuOpen(false);
  }

  async function addCast(data: Omit<NaiSceneCast, "id" | "color">): Promise<void> {
    const cast: NaiSceneCast = {
      id: `cast-${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
      color: nextCastColor(casts),
      ...data,
    };
    const next = [...casts, cast];
    setCasts(next);
    saveSceneCasts(next);
  }

  async function updateCast(id: string, patch: Partial<NaiSceneCast>): Promise<void> {
    const next = casts.map((c) => (c.id === id ? { ...c, ...patch } : c));
    setCasts(next);
    saveSceneCasts(next);
  }

  async function removeCast(id: string): Promise<void> {
    const next = casts.filter((c) => c.id !== id);
    setCasts(next);
    saveSceneCasts(next);
    if (activeCastId === id) setActiveCast("");
  }

  async function reorderCasts(ids: string[]): Promise<void> {
    const byId = new Map(casts.map((c) => [c.id, c]));
    const next = ids.map((id) => byId.get(id)).filter((c): c is NaiSceneCast => !!c);
    if (next.length !== casts.length) return;
    setCasts(next);
    saveSceneCasts(next);
  }

  // ── 씬 상세 ──
  if (selected) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {message && <p style={{ fontSize: 12, margin: 0 }}>{message}</p>}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <button style={BTN} onClick={() => setSelectedId(null)}>
            ← 씬 목록
          </button>
          <input
            value={selected.name}
            onChange={(e) => {
              const name = e.target.value;
              setScenes((prev) => prev.map((s) => (s.id === selected.id ? { ...s, name } : s)));
              void updateScene(selected.id, { name });
            }}
            style={{ flex: 1, minWidth: 120, padding: "6px 8px", fontSize: 15, fontWeight: 600 }}
            aria-label="씬 이름"
          />
          <select
            value={`${selected.width}x${selected.height}`}
            onChange={(e) => {
              const [w, h] = e.target.value.split("x").map(Number);
              if (w && h) {
                setScenes((prev) =>
                  prev.map((s) =>
                    s.id === selected.id ? { ...s, width: w, height: h } : s,
                  ),
                );
                void updateScene(selected.id, { width: w, height: h });
              }
            }}
            style={{ padding: "6px 8px" }}
            aria-label="해상도"
          >
            {NAI_SIZES.map((r) => (
              <option key={r.label} value={`${r.width}x${r.height}`}>
                {r.label} ({r.width}×{r.height})
              </option>
            ))}
            {!NAI_SIZES.some((r) => r.width === selected.width && r.height === selected.height) && (
              <option value={`${selected.width}x${selected.height}`}>
                직접 입력 ({selected.width}×{selected.height})
              </option>
            )}
          </select>
          <label style={{ fontSize: 12, display: "flex", gap: 4, alignItems: "center" }}>
            W
            <input
              type="number"
              value={selected.width}
              step={64}
              min={64}
              max={4096}
              style={{ width: 76, padding: "6px 8px" }}
              onChange={(e) => {
                const w = Number(e.target.value);
                if (Number.isFinite(w)) {
                  setScenes((prev) =>
                    prev.map((s) => (s.id === selected.id ? { ...s, width: w } : s)),
                  );
                }
              }}
              onBlur={(e) => {
                const w = snap64(Number(e.target.value) || selected.width);
                setScenes((prev) =>
                  prev.map((s) => (s.id === selected.id ? { ...s, width: w } : s)),
                );
                void updateScene(selected.id, { width: w });
              }}
            />
          </label>
          <label style={{ fontSize: 12, display: "flex", gap: 4, alignItems: "center" }}>
            H
            <input
              type="number"
              value={selected.height}
              step={64}
              min={64}
              max={4096}
              style={{ width: 76, padding: "6px 8px" }}
              onChange={(e) => {
                const h = Number(e.target.value);
                if (Number.isFinite(h)) {
                  setScenes((prev) =>
                    prev.map((s) => (s.id === selected.id ? { ...s, height: h } : s)),
                  );
                }
              }}
              onBlur={(e) => {
                const h = snap64(Number(e.target.value) || selected.height);
                setScenes((prev) =>
                  prev.map((s) => (s.id === selected.id ? { ...s, height: h } : s)),
                );
                void updateScene(selected.id, { height: h });
              }}
            />
          </label>
          <button
            style={{ ...BTN, fontWeight: 700 }}
            disabled={busy}
            onClick={() => onGenerateOne(selected.id, activeCastId)}
            title="예약 없이 이 씬 1장 바로 생성"
          >
            ▶ 생성
          </button>
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: 2,
              border: "1px solid var(--nai-line)",
              borderRadius: 999,
              padding: 2,
            }}
          >
            <button
              style={{ ...BTN, border: "none", padding: "2px 8px" }}
              disabled={(selected.reserves[activeCastId] ?? 0) === 0}
              onClick={async () => {
                await adjustSceneReserve(selected.id, activeCastId, -1, batchCount);
                await refreshAfterSceneChange();
              }}
              aria-label="예약 줄이기"
            >
              −
            </button>
            <ReserveCountInput
              value={selected.reserves[activeCastId] ?? 0}
              color={activeCast ? activeCast.color : null}
              title={
                activeCast ? `${activeCast.name || "이름 없음"} 출연으로 예약됨` : "사이드바 설정으로 예약됨"
              }
              onCommit={async (n) => {
                await setSceneReserve(selected.id, activeCastId, n);
                await refreshAfterSceneChange();
              }}
            />
            <button
              style={{ ...BTN, border: "none", padding: "2px 8px" }}
              onClick={async () => {
                await adjustSceneReserve(selected.id, activeCastId, 1, batchCount);
                await refreshAfterSceneChange();
              }}
              aria-label="예약 늘리기"
            >
              +
            </button>
          </span>
        </div>

        <div style={{ display: "grid", gap: 8 }}>
          <textarea
            value={selected.prompt}
            placeholder="씬 프롬프트 — 생성 프롬프트 뒤에 붙는다"
            rows={5}
            style={{ width: "100%", resize: "vertical", padding: 8, boxSizing: "border-box" }}
            onChange={(e) => {
              const prompt = e.target.value;
              setScenes((prev) =>
                prev.map((s) => (s.id === selected.id ? { ...s, prompt } : s)),
              );
              void updateScene(selected.id, { prompt });
            }}
          />
          <textarea
            value={selected.negativePrompt}
            placeholder="씬 네거티브 프롬프트"
            rows={3}
            style={{ width: "100%", resize: "vertical", padding: 8, boxSizing: "border-box" }}
            onChange={(e) => {
              const negativePrompt = e.target.value;
              setScenes((prev) =>
                prev.map((s) => (s.id === selected.id ? { ...s, negativePrompt } : s)),
              );
              void updateScene(selected.id, { negativePrompt });
            }}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
          <span style={{ fontWeight: 600 }}>생성 이미지</span>
          <span style={{ color: "var(--nai-muted)" }}>{detailTotal.toLocaleString()}장</span>
          <span style={{ flex: 1 }} />
          <button
            style={{
              ...BTN,
              background: favoritesOnly ? "var(--nai-accent-soft)" : "var(--nai-surface)",
            }}
            onClick={async () => {
              const next = !favoritesOnly;
              setFavoritesOnly(next);
              setDetailImages([]);
              const { items, total } = await listSceneImages(selected.id, {
                limit: NAI_SCENE_PAGE,
                favoritesOnly: next,
              });
              setDetailImages(items);
              setDetailTotal(total);
            }}
            title="즐겨찾기만 보기"
          >
            ★ 즐겨찾기
          </button>
          <button
            style={BTN}
            onClick={async () => {
              if (!window.confirm("즐겨찾기 외의 이미지를 전부 지울까요? (파일은 지정 폴더에 그대로 남습니다)"))
                return;
              const n = await deleteNonFavoriteSceneImages(selected.id);
              setMessage(n > 0 ? `${n}장을 지웠다.` : "지울 이미지가 없다.");
              await refreshAfterSceneChange();
              setDetailImages([]);
              const { items, total } = await listSceneImages(selected.id, {
                limit: NAI_SCENE_PAGE,
                favoritesOnly,
              });
              setDetailImages(items);
              setDetailTotal(total);
            }}
            title="즐겨찾기 제외 전부 삭제"
          >
            🗑 정리
          </button>
          <span style={{ display: "flex", gap: 2 }}>
            {[2, 3, 4, 5].map((n) => (
              <button
                key={n}
                style={{
                  ...BTN,
                  padding: "2px 8px",
                  background:
                    detailCols === n ? "var(--nai-accent-soft)" : "var(--nai-surface)",
                }}
                onClick={() => setDetailCols(n)}
              >
                {n}
              </button>
            ))}
          </span>
        </div>

        {detailImages.length === 0 && !detailLoading ? (
          <p style={{ textAlign: "center", fontSize: 13, color: "var(--nai-muted)", padding: "32px 0" }}>
            {favoritesOnly
              ? "즐겨찾기한 이미지가 없다."
              : "아직 만든 이미지가 없다. 위에서 예약(+)하고 '씬 생성'을 눌러 주세요."}
          </p>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${detailCols}, minmax(0, 1fr))`,
              gap: 8,
            }}
          >
            {detailImages.map((img) => (
              <div
                key={img.id}
                style={{
                  position: "relative",
                  overflow: "hidden",
                  borderRadius: 6,
                  background: "var(--nai-surface)",
                  aspectRatio: `${selected.width} / ${selected.height}`,
                }}
              >
                <img
                  src={img.thumbnail}
                  alt=""
                  loading="lazy"
                  style={{ width: "100%", height: "100%", objectFit: "cover", cursor: "pointer" }}
                  onClick={async () => {
                    const dataUrl = await blobToDataUrl(img.image);
                    onOpenInDirector({
                      blob: img.image,
                      dataUrl,
                      filename: img.filename,
                      seed: img.seed,
                    });
                  }}
                />
                <button
                  onClick={async () => {
                    await toggleSceneImageFavorite(img.id);
                    setDetailImages((prev) =>
                      prev.map((i) => (i.id === img.id ? { ...i, favorite: !i.favorite } : i)),
                    );
                    await refreshAfterSceneChange();
                  }}
                  title="즐겨찾기"
                  style={{
                    position: "absolute",
                    left: 4,
                    top: 4,
                    width: 24,
                    height: 24,
                    borderRadius: "50%",
                    border: "none",
                    background: img.favorite ? "#f5c542" : "rgba(0,0,0,0.4)",
                    color: img.favorite ? "#000" : "#fff",
                    cursor: "pointer",
                  }}
                >
                  ★
                </button>
                <button
                  onClick={async () => {
                    await deleteSceneImage(img.id);
                    setDetailImages((prev) => prev.filter((i) => i.id !== img.id));
                    setDetailTotal((n) => Math.max(0, n - 1));
                    await refreshAfterSceneChange();
                  }}
                  title="삭제"
                  style={{
                    position: "absolute",
                    right: 4,
                    top: 4,
                    width: 24,
                    height: 24,
                    borderRadius: "50%",
                    border: "none",
                    background: "rgba(0,0,0,0.4)",
                    color: "#fff",
                    cursor: "pointer",
                  }}
                >
                  🗑
                </button>
                <button
                  onClick={async () => {
                    try {
                      const dataUrl = await blobToDataUrl(img.image);
                      onSendToRef("vibe", [
                        { name: stripExtension(img.filename), dataUrl },
                      ]);
                    } catch {
                      setMessage("이미지를 읽지 못했다.");
                    }
                  }}
                  title="바이브로 보내기"
                  style={{
                    position: "absolute",
                    left: 4,
                    bottom: 4,
                    padding: "2px 6px",
                    borderRadius: 4,
                    border: "none",
                    background: "rgba(0,0,0,0.55)",
                    color: "#fff",
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                >
                  바이브
                </button>
                <button
                  onClick={async () => {
                    try {
                      const dataUrl = await blobToDataUrl(img.image);
                      onSendToRef("charref", [
                        { name: stripExtension(img.filename), dataUrl },
                      ]);
                    } catch {
                      setMessage("이미지를 읽지 못했다.");
                    }
                  }}
                  title="캐릭터 레퍼런스로 보내기"
                  style={{
                    position: "absolute",
                    right: 4,
                    bottom: 4,
                    padding: "2px 6px",
                    borderRadius: 4,
                    border: "none",
                    background: "rgba(0,0,0,0.55)",
                    color: "#fff",
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                >
                  레퍼런스
                </button>
              </div>
            ))}
          </div>
        )}
        {detailImages.length < detailTotal && (
          <button
            style={BTN}
            disabled={detailLoading}
            onClick={() => void loadDetailImages(selected.id, false)}
          >
            {detailLoading ? "불러오는 중…" : `더 보기 (${detailTotal - detailImages.length}장 남음)`}
          </button>
        )}
        {detailLoading && detailImages.length === 0 && (
          <p style={{ textAlign: "center", fontSize: 12, color: "var(--nai-muted)" }}>불러오는 중…</p>
        )}
      </div>
    );
  }

  // ── 씬 그리드 ──
  return (
    <div
      style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 0 }}
      onDragOver={(e) => {
        if ([...e.dataTransfer.types].includes("Files")) {
          e.preventDefault();
          setJsonDrag(true);
        }
      }}
      onDragLeave={() => setJsonDrag(false)}
      onDrop={async (e) => {
        setJsonDrag(false);
        const files = [...e.dataTransfer.files].filter(
          (f) => /\.json$/i.test(f.name) || f.type === "application/json",
        );
        if (files.length === 0) return;
        e.preventDefault();
        await handleImportJson(
          await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))),
        );
      }}
    >
      {message && <p style={{ fontSize: 12, margin: 0 }}>{message}</p>}
      {jsonDrag && (
        <p
          style={{
            margin: 0,
            padding: 16,
            textAlign: "center",
            border: "2px dashed var(--nai-accent)",
            borderRadius: 6,
            fontSize: 12,
          }}
        >
          JSON 파일을 놓으면 이 프리셋으로 씬을 가져온다
        </p>
      )}

      {/* 툴바 */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <div style={{ position: "relative" }}>
          <button style={BTN} onClick={() => setPresetMenuOpen((v) => !v)}>
            {activePreset?.name ?? "프리셋"} ▾
          </button>
          {presetMenuOpen && (
            <div
              style={{
                position: "absolute",
                left: 0,
                top: "calc(100% + 4px)",
                zIndex: 20,
                minWidth: 220,
                background: "var(--nai-surface)",
                border: "1px solid var(--nai-line)",
                borderRadius: 6,
                padding: 6,
              }}
            >
              {presets.map((p, idx) => (
                <div
                  key={p.id}
                  style={{ display: "flex", alignItems: "center", gap: 4, padding: "2px 0" }}
                >
                  <button
                    style={{
                      flex: 1,
                      textAlign: "left",
                      background: "transparent",
                      border: "none",
                      cursor: "pointer",
                      color: "var(--nai-text)",
                      fontWeight: p.id === activePresetId ? 700 : 400,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    onClick={() => {
                      setActivePresetId(p.id);
                      setSelectedId(null);
                      setSelection(new Set());
                      setPresetMenuOpen(false);
                    }}
                  >
                    {p.name}
                  </button>
                  <button
                    title="위로"
                    disabled={idx === 0}
                    style={{ cursor: "pointer", border: "none", background: "transparent" }}
                    onClick={() => void movePreset(p.id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    title="아래로"
                    disabled={idx === presets.length - 1}
                    style={{ cursor: "pointer", border: "none", background: "transparent" }}
                    onClick={() => void movePreset(p.id, 1)}
                  >
                    ↓
                  </button>
                  <button
                    title="이름 변경"
                    style={{ cursor: "pointer", border: "none", background: "transparent" }}
                    onClick={async () => {
                      const name = window.prompt("프리셋 이름", p.name);
                      if (name) {
                        await renameScenePreset(p.id, name);
                        await reloadPresets();
                      }
                    }}
                  >
                    ✎
                  </button>
                  {presets.length > 1 && (
                    <button
                      title="프리셋 삭제 — 안의 씬도 함께 지워진다"
                      style={{
                        cursor: "pointer",
                        border: "none",
                        background: "transparent",
                        color: "var(--nai-danger-ink)",
                      }}
                      onClick={async () => {
                        if (!window.confirm(`프리셋 "${p.name}"과 안의 씬을 전부 지울까요?`)) return;
                        await deleteScenePreset(p.id);
                        const list = await reloadPresets();
                        if (list[0]) setActivePresetId(list[0].id);
                        setPresetMenuOpen(false);
                      }}
                    >
                      🗑
                    </button>
                  )}
                </div>
              ))}
              <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
                <input
                  value={newPresetName}
                  placeholder="새 프리셋 이름"
                  onChange={(e) => setNewPresetName(e.target.value)}
                  style={{ flex: 1, minWidth: 0, padding: "4px 6px" }}
                />
                <button
                  style={BTN}
                  onClick={async () => {
                    if (!newPresetName.trim()) return;
                    const preset = await createScenePreset(newPresetName);
                    setNewPresetName("");
                    await reloadPresets();
                    setActivePresetId(preset.id);
                    setSelectedId(null);
                    setSelection(new Set());
                    setPresetMenuOpen(false);
                  }}
                >
                  추가
                </button>
              </div>
            </div>
          )}
        </div>

        <div style={{ position: "relative" }}>
          <button
            style={{
              ...BTN,
              borderColor: activeCast ? `${activeCast.color}80` : undefined,
              background: activeCast ? `${activeCast.color}1f` : undefined,
              color: activeCast ? activeCast.color : undefined,
            }}
            onClick={() => setCastMenuOpen((v) => !v)}
            title="예약(+)이 어느 출연으로 기록될지 선택"
          >
            👥 {activeCast ? activeCast.name || "이름 없음" : "사이드바 설정"} ▾
          </button>
          {castMenuOpen && (
            <div
              style={{
                position: "absolute",
                left: 0,
                top: "calc(100% + 4px)",
                zIndex: 20,
                minWidth: 200,
                background: "var(--nai-surface)",
                border: "1px solid var(--nai-line)",
                borderRadius: 6,
                padding: 6,
              }}
            >
              <button
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  color: "var(--nai-text)",
                  padding: "6px 8px",
                  fontWeight: !activeCast ? 700 : 400,
                }}
                onClick={() => setActiveCast("")}
              >
                🔴 사이드바 설정
              </button>
              {casts.map((c) => (
                <button
                  key={c.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    width: "100%",
                    textAlign: "left",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    color: "var(--nai-text)",
                    padding: "6px 8px",
                    fontWeight: c.id === activeCastId ? 700 : 400,
                  }}
                  onClick={() => setActiveCast(c.id)}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      background: c.color,
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {c.name || "이름 없음"}
                  </span>
                </button>
              ))}
              <button
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  color: "var(--nai-accent)",
                  padding: "6px 8px",
                }}
                onClick={() => {
                  setCastMenuOpen(false);
                  setCastDialogOpen(true);
                }}
              >
                ⚙ 출연 관리
              </button>
            </div>
          )}
        </div>

        <button style={BTN} onClick={() => void handleExportJson()} title="씬을 JSON 파일로 내보내기">
          JSON 내보내기
        </button>
        <button style={BTN} onClick={() => importFileRef.current?.click()} title="씬 JSON 파일 가져오기">
          JSON 가져오기
        </button>
        <input
          ref={importFileRef}
          type="file"
          accept=".json,application/json"
          multiple
          hidden
          onChange={async (e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            if (files.length === 0) return;
            await handleImportJson(
              await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))),
            );
          }}
        />
        <button style={BTN} onClick={() => void handleExportZip()} title="이 프리셋 씬들의 이미지를 ZIP으로">
          ZIP 내보내기
        </button>
        <button
          style={{ ...BTN, background: editMode ? "var(--nai-accent-soft)" : "var(--nai-surface)" }}
          onClick={() => {
            setEditMode((v) => !v);
            setSelection(new Set());
          }}
          title="편집 모드 (일괄 작업)"
        >
          ✎ 편집
        </button>
        <span style={{ flex: 1 }} />
        <button
          style={{ ...BTN, fontWeight: 700 }}
          disabled={busy || totalReserved === 0}
          onClick={onGenerateReserved}
          title={
            totalReserved === 0
              ? "예약된 장이 없다 — 카드의 +를 눌러 예약해 주세요"
              : "모든 프리셋의 예약을 프리셋 순서대로 전부 생성한다"
          }
        >
          ▶ 씬 생성 {totalReserved > 0 && `(${totalReserved}장)`}
        </button>
        <button
          style={BTN}
          onClick={async () => {
            await adjustSceneReserveAll(activePresetId, activeCastId, 1, batchCount);
            await refreshAfterSceneChange();
          }}
          title="이 프리셋의 모든 씬에 1장씩 예약"
        >
          전체 +1
        </button>
        <button
          style={BTN}
          onClick={async () => {
            await clearSceneReserveAll(activePresetId);
            await refreshAfterSceneChange();
          }}
          title="이 프리셋의 모든 예약 취소"
        >
          전체 취소
        </button>
        <button
          style={BTN}
          onClick={() => {
            const next: NaiSceneCardOrientation =
              cardOrientation === "portrait"
                ? "landscape"
                : cardOrientation === "landscape"
                  ? "square"
                  : "portrait";
            setCardOrientation(next);
            saveSceneCardOrientation(next);
          }}
          title={`카드 비율: ${cardOrientation === "portrait" ? "세로 (클릭: 가로)" : cardOrientation === "landscape" ? "가로 (클릭: 정사각)" : "정사각 (클릭: 세로)"}`}
        >
          {cardOrientation === "portrait" ? "▯ 세로" : cardOrientation === "landscape" ? "▭ 가로" : "▢ 정사각"}
        </button>
        <span style={{ display: "flex", gap: 2 }}>
          {[2, 3, 4, 5].map((n) => (
            <button
              key={n}
              style={{
                ...BTN,
                padding: "5px 8px",
                background: columns === n ? "var(--nai-accent-soft)" : "var(--nai-surface)",
              }}
              onClick={() => {
                setColumns(n);
                saveSceneColumns(n);
              }}
              aria-label={`${n}열`}
            >
              {n}
            </button>
          ))}
        </span>
      </div>

      {editMode && (
        <BulkBar
          selection={selection}
          presets={presets}
          activePresetId={activePresetId}
          casts={casts}
          activeCastId={activeCastId}
          batchCount={batchCount}
          onSelectAll={() => setSelection(new Set(scenes.map((s) => s.id)))}
          onClearSelection={() => setSelection(new Set())}
          onBulkAdjustReserve={async (delta) => {
            await bulkAdjustSceneReserve([...selection], activeCastId, delta, batchCount);
            await refreshAfterSceneChange();
          }}
          onBulkMove={async (presetId) => {
            await bulkMoveScenes([...selection], presetId);
            setSelection(new Set());
            await refreshAfterSceneChange();
          }}
          onBulkSetResolution={async (w, h) => {
            await bulkSetSceneResolution([...selection], w, h);
            await refreshAfterSceneChange();
          }}
          onBulkExportZip={handleBulkExportZip}
          onBulkClearFavorites={async () => {
            await bulkClearSceneFavorites([...selection]);
            await refreshAfterSceneChange();
          }}
          onBulkClearImages={async () => {
            if (!window.confirm(`선택한 ${selection.size}개 씬의 생성 이미지를 전부 지울까요?`)) return;
            await bulkClearSceneImages([...selection]);
            setSelection(new Set());
            await refreshAfterSceneChange();
          }}
          onBulkDelete={async () => {
            if (!window.confirm(`선택한 ${selection.size}개 씬을 지울까요?`)) return;
            await bulkDeleteScenes([...selection]);
            setSelection(new Set());
            await refreshAfterSceneChange();
          }}
        />
      )}

      {/* 카드 그리드 */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          gap: 12,
        }}
      >
        {scenes.map((scene) => (
          <SceneCard
            key={scene.id}
            scene={scene}
            casts={casts}
            activeCastId={activeCastId}
            activeCast={activeCast}
            cardOrientation={cardOrientation}
            editMode={editMode}
            checked={selection.has(scene.id)}
            batchCount={batchCount}
            onClick={(e) => {
              if (editMode) {
                if (e.shiftKey) rangeSelect(scene.id);
                else toggleSelected(scene.id);
              } else {
                setSelectedId(scene.id);
              }
            }}
            onToggleSelect={() => toggleSelected(scene.id)}
            onAdjustReserve={async (delta) => {
              await adjustSceneReserve(scene.id, activeCastId, delta, batchCount);
              await refreshAfterSceneChange();
            }}
            onSetReserve={async (n) => {
              await setSceneReserve(scene.id, activeCastId, n);
              await refreshAfterSceneChange();
            }}
            onRename={async (name) => {
              await updateScene(scene.id, { name });
              await refreshAfterSceneChange();
            }}
            onDuplicate={async () => {
              await duplicateScene(scene.id);
              await refreshAfterSceneChange();
            }}
            onDelete={async () => {
              await deleteScene(scene.id);
              await refreshAfterSceneChange();
            }}
            onMove={async (direction) => {
              await moveScene(scene.id, direction);
            }}
            onSetDefaultResolution={async () => {
              if (!activePreset) return;
              await setPresetDefaultResolution(activePreset.id, scene.width, scene.height);
              await reloadPresets();
              setMessage(
                `프리셋 "${activePreset.name}"의 새 씬 기본 해상도를 ${scene.width}×${scene.height}로 바꿨다.`,
              );
            }}
          />
        ))}
        <button
          onClick={async () => {
            const created = await createScene(activePresetId, "새 씬", {
              width: activePreset?.defaultWidth ?? undefined,
              height: activePreset?.defaultHeight ?? undefined,
            });
            await refreshAfterSceneChange();
            setSelectedId(created.id);
          }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            border: "1px dashed var(--nai-line)",
            borderRadius: 8,
            background: "transparent",
            color: "var(--nai-muted)",
            cursor: "pointer",
            aspectRatio: NAI_SCENE_CARD_ASPECT[cardOrientation],
            fontSize: 12,
          }}
        >
          <span style={{ fontSize: 22 }}>+</span>
          <span>씬 추가</span>
        </button>
      </div>
      {scenes.length === 0 && (
        <p style={{ textAlign: "center", fontSize: 13, color: "var(--nai-muted)" }}>
          씬을 추가해 프롬프트와 해상도를 저장하고, +로 예약한 뒤 "씬 생성"을 눌러 주세요.
        </p>
      )}

      <NaiSceneCastDialog
        open={castDialogOpen}
        onClose={() => setCastDialogOpen(false)}
        characters={characters}
        charRefs={charRefs}
        vibes={vibes}
        casts={casts}
        onAdd={(data) => void addCast(data)}
        onUpdate={(id, patch) => void updateCast(id, patch)}
        onRemove={(id) => void removeCast(id)}
        onReorder={(ids) => void reorderCasts(ids)}
      />
    </div>
  );
}

/** 예약 수 뱃지 — 클릭하면 숫자 입력으로 바뀐다 (nais3 ReserveCount와 같은 역할). */
function ReserveCountInput({
  value,
  color,
  title,
  onCommit,
}: {
  value: number;
  color: string | null;
  title: string;
  onCommit: (n: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  if (!editing) {
    return (
      <button
        onClick={() => {
          setText(String(value));
          setEditing(true);
        }}
        title={`${title} — 클릭하면 직접 입력`}
        style={{
          minWidth: 20,
          borderRadius: 999,
          padding: "1px 6px",
          textAlign: "center",
          fontSize: 12,
          fontWeight: 600,
          border: "none",
          cursor: "pointer",
          background: color ?? (value > 0 ? "#dc2626" : "transparent"),
          color: "#fff",
        }}
      >
        {value}
      </button>
    );
  }
  return (
    <input
      autoFocus
      type="number"
      value={text}
      min={0}
      max={9999}
      style={{ width: 56, padding: "1px 4px", fontSize: 12, textAlign: "center" }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const n = Math.max(0, Math.min(9999, Math.floor(Number(text) || 0)));
        if (n !== value) onCommit(n);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setEditing(false);
      }}
    />
  );
}

/** 편집 모드 일괄 작업 바 — nais3 BulkBar와 같은 역할. */
function BulkBar({
  selection,
  presets,
  activePresetId,
  casts,
  activeCastId,
  batchCount,
  onSelectAll,
  onClearSelection,
  onBulkAdjustReserve,
  onBulkMove,
  onBulkSetResolution,
  onBulkExportZip,
  onBulkClearFavorites,
  onBulkClearImages,
  onBulkDelete,
}: {
  selection: Set<string>;
  presets: NaiScenePreset[];
  activePresetId: string;
  casts: NaiSceneCast[];
  activeCastId: string;
  batchCount: number;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onBulkAdjustReserve: (delta: number) => void;
  onBulkMove: (presetId: string) => void;
  onBulkSetResolution: (w: number, h: number) => void;
  onBulkExportZip: () => void;
  onBulkClearFavorites: () => void;
  onBulkClearImages: () => void;
  onBulkDelete: () => void;
}) {
  const n = selection.size;
  const disabled = n === 0;
  const activeCast = casts.find((c) => c.id === activeCastId) ?? null;
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 6,
        border: "1px solid var(--nai-line)",
        borderRadius: 6,
        padding: "8px 10px",
        fontSize: 12,
      }}
    >
      <span style={{ fontWeight: 600 }}>{n}개 선택</span>
      <button style={BTN} onClick={onSelectAll}>
        전체 선택
      </button>
      <button style={BTN} disabled={disabled} onClick={onClearSelection}>
        해제
      </button>
      <span style={{ display: "flex", alignItems: "center", gap: 2 }}>
        예약
        <button
          style={BTN}
          disabled={disabled}
          title={`선택한 씬만 예약 ${batchCount}장씩 줄이기 (${activeCast ? activeCast.name || "이름 없음" : "사이드바 설정"})`}
          onClick={() => onBulkAdjustReserve(-1)}
        >
          −
        </button>
        <button
          style={BTN}
          disabled={disabled}
          title={`선택한 씬만 예약 ${batchCount}장씩 늘리기 (${activeCast ? activeCast.name || "이름 없음" : "사이드바 설정"})`}
          onClick={() => onBulkAdjustReserve(1)}
        >
          +
        </button>
      </span>
      <select
        disabled={disabled}
        value=""
        onChange={(e) => {
          if (e.target.value) void onBulkMove(e.target.value);
        }}
        style={{ padding: "5px 8px" }}
        aria-label="프리셋 이동"
      >
        <option value="">프리셋 이동…</option>
        {presets
          .filter((p) => p.id !== activePresetId)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </select>
      <select
        disabled={disabled}
        value=""
        onChange={(e) => {
          const [w, h] = e.target.value.split("x").map(Number);
          if (w && h) void onBulkSetResolution(w, h);
        }}
        style={{ padding: "5px 8px" }}
        aria-label="해상도 일괄 변경"
      >
        <option value="">해상도 변경…</option>
        {NAI_SIZES.map((r) => (
          <option key={r.label} value={`${r.width}x${r.height}`}>
            {r.label} ({r.width}×{r.height})
          </option>
        ))}
      </select>
      <button style={BTN} disabled={disabled} onClick={() => void onBulkExportZip()}>
        ZIP
      </button>
      <button style={BTN} disabled={disabled} onClick={() => void onBulkClearFavorites()}>
        즐겨찾기 해제
      </button>
      <button style={BTN} disabled={disabled} onClick={() => void onBulkClearImages()}>
        이미지 지우기
      </button>
      <button
        style={{ ...BTN, color: "var(--nai-danger-ink)" }}
        disabled={disabled}
        onClick={() => void onBulkDelete()}
      >
        🗑 삭제
      </button>
    </div>
  );
}

/** 씬 카드 1장 — nais3 SceneCard와 같은 역할 (dnd-kit 대신 ↑↓ 버튼). */
function SceneCard({
  scene,
  casts,
  activeCastId,
  activeCast,
  cardOrientation,
  editMode,
  checked,
  onClick,
  onToggleSelect,
  onAdjustReserve,
  onSetReserve,
  onRename,
  onDuplicate,
  onDelete,
  onMove,
  onSetDefaultResolution,
}: {
  scene: NaiScene;
  casts: NaiSceneCast[];
  activeCastId: string;
  activeCast: NaiSceneCast | null;
  cardOrientation: NaiSceneCardOrientation;
  editMode: boolean;
  checked: boolean;
  batchCount: number;
  onClick: (e: React.MouseEvent) => void;
  onToggleSelect: () => void;
  onAdjustReserve: (delta: number) => void;
  onSetReserve: (n: number) => void;
  onRename: (name: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
  onSetDefaultResolution: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  // +/- 는 현재 선택된 출연의 예약을 조작하므로 그 출연의 수만 표시 (배지가 전체 내역 담당).
  const ctxCount = scene.reserves[activeCastId] ?? 0;
  const badges = reserveBadges(scene, casts);
  const shown = badges.slice(0, 4);
  const rest = badges.slice(4);
  return (
    <div
      onClick={onClick}
      style={{
        position: "relative",
        overflow: "hidden",
        borderRadius: 8,
        border:
          editMode && checked
            ? "2px solid var(--nai-accent)"
            : "1px solid var(--nai-line)",
        background: "var(--nai-surface)",
        aspectRatio: NAI_SCENE_CARD_ASPECT[cardOrientation],
        cursor: "pointer",
      }}
    >
      {scene.thumbnail ? (
        <img
          src={scene.thumbnail}
          alt=""
          draggable={false}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "grid",
            placeItems: "center",
            color: "var(--nai-muted)",
            fontSize: 26,
          }}
        >
          🖼
        </div>
      )}

      {/* 예약 배지 — 좌측 상단 세로 스택: 사이드바 예약(빨강) + 출연별 고유색. 4개까지만 보이고 나머지는 +n 요약 */}
      {scene.reserveCount > 0 && (
        <div
          style={{
            position: "absolute",
            left: 6,
            top: 6,
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: 4,
          }}
        >
          {shown.map((b) => (
            <span
              key={b.key}
              title={`${b.key === "" ? "사이드바 설정" : b.deleted ? "지워진 출연" : b.name || "이름 없음"}: ${b.count}장`}
              style={{
                display: "grid",
                placeItems: "center",
                minWidth: 24,
                height: 24,
                padding: "0 6px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                color: "#fff",
                background: b.deleted
                  ? "rgba(0,0,0,0.6)"
                  : b.color === null
                    ? "#dc2626"
                    : b.color,
                boxShadow: "0 1px 4px rgba(0,0,0,0.4)",
              }}
            >
              {b.count}
            </span>
          ))}
          {rest.length > 0 && (
            <span
              title={rest
                .map(
                  (b) =>
                    `${b.key === "" ? "사이드바 설정" : b.deleted ? "지워진 출연" : b.name || "이름 없음"}: ${b.count}장`,
                )
                .join("\n")}
              style={{
                display: "grid",
                placeItems: "center",
                minWidth: 24,
                height: 24,
                padding: "0 6px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                color: "#fff",
                background: "rgba(0,0,0,0.6)",
              }}
            >
              +{rest.length}
            </span>
          )}
        </div>
      )}

      {/* 우측 상단 — 편집 모드 체크박스 / 일반 3점 메뉴 */}
      {editMode ? (
        <span
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect();
          }}
          style={{
            position: "absolute",
            right: 6,
            top: 6,
            display: "grid",
            placeItems: "center",
            width: 20,
            height: 20,
            borderRadius: 4,
            border: "2px solid rgba(255,255,255,0.8)",
            background: checked ? "var(--nai-accent)" : "rgba(0,0,0,0.3)",
            color: "#fff",
            fontSize: 11,
            cursor: "pointer",
          }}
        >
          {checked ? "✓" : ""}
        </span>
      ) : (
        <div style={{ position: "absolute", right: 6, top: 6 }}>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
            aria-label={`${scene.name} 메뉴`}
            style={{
              display: "grid",
              placeItems: "center",
              width: 24,
              height: 24,
              borderRadius: "50%",
              border: "none",
              background: "rgba(0,0,0,0.55)",
              color: "#fff",
              cursor: "pointer",
              fontSize: 14,
            }}
          >
            ⋯
          </button>
          {menuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                position: "absolute",
                right: 0,
                top: 28,
                zIndex: 10,
                minWidth: 170,
                background: "var(--nai-surface)",
                border: "1px solid var(--nai-line)",
                borderRadius: 6,
                padding: 4,
              }}
            >
              <button
                style={{ ...BTN, display: "block", width: "100%", textAlign: "left", border: "none" }}
                onClick={async () => {
                  setMenuOpen(false);
                  const name = window.prompt("씬 이름", scene.name);
                  if (name) await onRename(name);
                }}
              >
                ✎ 이름 변경
              </button>
              <button
                style={{ ...BTN, display: "block", width: "100%", textAlign: "left", border: "none" }}
                onClick={async () => {
                  setMenuOpen(false);
                  await onDuplicate();
                }}
              >
                ⧉ 복제
              </button>
              <button
                style={{ ...BTN, display: "block", width: "100%", textAlign: "left", border: "none" }}
                onClick={async () => {
                  setMenuOpen(false);
                  await onMove(-1);
                }}
              >
                ↑ 위로
              </button>
              <button
                style={{ ...BTN, display: "block", width: "100%", textAlign: "left", border: "none" }}
                onClick={async () => {
                  setMenuOpen(false);
                  await onMove(1);
                }}
              >
                ↓ 아래로
              </button>
              <button
                style={{ ...BTN, display: "block", width: "100%", textAlign: "left", border: "none" }}
                onClick={async () => {
                  setMenuOpen(false);
                  await onSetDefaultResolution();
                }}
              >
                이 해상도를 프리셋 기본값으로
              </button>
              <button
                style={{
                  ...BTN,
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  border: "none",
                  color: "var(--nai-danger-ink)",
                }}
                onClick={async () => {
                  setMenuOpen(false);
                  if (window.confirm(`씬 "${scene.name}"을(를) 지울까요?`)) await onDelete();
                }}
              >
                🗑 삭제
              </button>
            </div>
          )}
        </div>
      )}

      {/* 하단 그라디언트 + 이름 + 예약 +/- */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          background: "linear-gradient(to top, rgba(0,0,0,0.8), rgba(0,0,0,0.4), transparent)",
          padding: "24px 8px 6px",
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: 4,
            pointerEvents: "auto",
          }}
        >
          {editMode ? (
            <input
              value={scene.name}
              aria-label="씬 이름"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => void onRename(e.target.value)}
              style={{
                flex: 1,
                minWidth: 0,
                background: "rgba(255,255,255,0.15)",
                color: "#fff",
                border: "none",
                borderRadius: 4,
                padding: "2px 6px",
                fontSize: 13,
                fontWeight: 600,
              }}
            />
          ) : (
            <div
              style={{
                flex: 1,
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontSize: 13,
                fontWeight: 600,
                color: "#fff",
              }}
            >
              {scene.name}
            </div>
          )}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 2,
              background: "rgba(0,0,0,0.55)",
              borderRadius: 999,
              padding: 2,
              flexShrink: 0,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              disabled={ctxCount === 0}
              aria-label={`${scene.name} 예약 줄이기`}
              onClick={() => void onAdjustReserve(-1)}
              style={{
                display: "grid",
                placeItems: "center",
                width: 20,
                height: 20,
                borderRadius: "50%",
                border: "none",
                background: "transparent",
                color: "#fff",
                cursor: "pointer",
                opacity: ctxCount === 0 ? 0.3 : 1,
              }}
            >
              −
            </button>
            <ReserveCountInput
              value={ctxCount}
              color={activeCast && ctxCount > 0 ? activeCast.color : null}
              title={
                activeCast
                  ? `${activeCast.name || "이름 없음"} 출연으로 예약됨`
                  : "사이드바 설정으로 예약됨"
              }
              onCommit={(n) => void onSetReserve(n)}
            />
            <button
              aria-label={`${scene.name} 예약 늘리기`}
              onClick={() => void onAdjustReserve(1)}
              style={{
                display: "grid",
                placeItems: "center",
                width: 20,
                height: 20,
                borderRadius: "50%",
                border: "none",
                background: "transparent",
                color: "#fff",
                cursor: "pointer",
              }}
            >
              +
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
