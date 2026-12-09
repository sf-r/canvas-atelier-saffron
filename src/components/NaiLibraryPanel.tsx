// 라이브러리 탭 — 생성 이미지를 모아두는 로컬 갤러리 (nais3-personal library-mode와 같은 역할).
// nais3는 Electron main + SQLite DB + 이미지 파일을 쓰지만, 이 팝업은 서버·DB가 없어
// IndexedDB(썸네일 + 원본 PNG + 메타데이터)에 저장한다. 폴더 = nais3의 스택.
// 클릭하면 메타데이터를 생성 폼에 불러온다 (기록 패널과 동일). 편집 모드에서 여러 장을 골라
// 폴더 이동·내보내기·삭제를 한다. 생성 완료 시 자동으로 들어간다.

import { useEffect, useRef, useState } from "react";
import {
  NAI_LIBRARY_LIMIT,
  NAI_LIBRARY_PAGE,
  addLibraryItem,
  blobToDataUrl,
  createLibraryFolder,
  deleteLibraryFolder,
  deleteLibraryItems,
  folderStats,
  historyMetadataFromImageMetadata,
  libraryKindFromAction,
  libraryUsage,
  listLibraryFacets,
  listLibraryFolders,
  listLibraryItems,
  moveLibraryItem,
  moveLibraryItems,
  renameLibraryFolder,
  renameLibraryItem,
  type NaiLibraryFolder,
  type NaiLibraryItem,
  type NaiLibrarySort,
} from "../lib/naiLibrary";
import { makeNaiThumbnail, type NaiHistoryRecord } from "../lib/naiHistory";
import {
  cleanSearchFilter,
  hasActiveSearchFilter,
  type NaiImageSearchFilter,
  type NaiSearchFacets,
} from "../lib/naiSearch";
import NaiImageSearchBar from "./NaiImageSearchBar";
import { metadataFromPngBytes, readPngPixelsFromBase64 } from "../lib/naiPngMetadata";
import { downloadBlob, imageDimensions } from "../lib/director";
import type { NaiGeneratedImage } from "../lib/nai";
import {
  stripExtension,
  type NaiRefKind,
  type NaiRefSendSource,
} from "../lib/naiRefs";

// 카드 비율은 해상도와 무관하게 고정 (nais3 library-mode와 동일).
const CARD_ASPECT = { portrait: "832 / 1216", landscape: "1216 / 832", square: "1 / 1" } as const;
type CardOrientation = keyof typeof CARD_ASPECT;

const SORT_LABELS: { value: NaiLibrarySort; label: string }[] = [
  { value: "manual", label: "직접 배치" },
  { value: "newest", label: "최신 순" },
  { value: "oldest", label: "오래된 순" },
  { value: "name", label: "이름 순" },
  { value: "nameDesc", label: "이름 역순" },
];

function loadSort(): NaiLibrarySort {
  const v = localStorage.getItem("library_sort");
  return v === "manual" || v === "newest" || v === "oldest" || v === "name" || v === "nameDesc"
    ? v
    : "manual";
}

function loadColumns(): number {
  const n = Number(localStorage.getItem("library_columns"));
  return n >= 2 && n <= 5 ? n : 4;
}

function loadOrientation(): CardOrientation {
  const v = localStorage.getItem("library_orientation");
  return v === "portrait" || v === "landscape" || v === "square" ? v : "square";
}

function loadFilter(): NaiImageSearchFilter {
  try {
    const raw = localStorage.getItem("nai-search-filter-library");
    if (!raw) return {};
    const parsed = JSON.parse(raw) as NaiImageSearchFilter;
    return cleanSearchFilter(parsed && typeof parsed === "object" ? parsed : {});
  } catch {
    return {};
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("파일을 읽지 못했다."));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function NaiLibraryPanel({
  onLoad,
  onOpenInDirector,
  onSendToRef,
  refreshSignal,
}: {
  /** 이미지 클릭 — 메타데이터를 생성 폼에 불러온다. */
  onLoad: (record: NaiHistoryRecord) => void;
  /** 원본 이미지를 Director에서 연다. */
  onOpenInDirector: (image: NaiGeneratedImage) => void;
  /** 참조로 보내기 — 원본 이미지를 바이브/캐릭터 레퍼런스 저장소로 바로 보낸다. */
  onSendToRef: (kind: NaiRefKind, sources: NaiRefSendSource[]) => void;
  /** 바뀔 때마다 목록을 다시 읽는다 (새 생성 완료 시). */
  refreshSignal: number;
}) {
  const [folders, setFolders] = useState<NaiLibraryFolder[]>([]);
  const [stats, setStats] = useState<Map<string, { count: number; cover: string | null }>>(
    new Map(),
  );
  const [items, setItems] = useState<NaiLibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [sort, setSort] = useState<NaiLibrarySort>(loadSort);
  const [columns, setColumns] = useState<number>(loadColumns);
  const [orientation, setOrientation] = useState<CardOrientation>(loadOrientation);
  const [editMode, setEditMode] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<NaiImageSearchFilter>(loadFilter);
  const [facets, setFacets] = useState<NaiSearchFacets | null>(null);
  const [usage, setUsage] = useState<{ count: number; bytes: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<string | null>(null);
  const itemsRef = useRef<NaiLibraryItem[]>([]);
  itemsRef.current = items;

  const currentFolder = folders.find((f) => f.id === currentFolderId) ?? null;
  const searching = hasActiveSearchFilter(filter);

  function handleFilterChange(next: NaiImageSearchFilter) {
    setFilter(next);
    try {
      localStorage.setItem("nai-search-filter-library", JSON.stringify(next));
    } catch {
      // 저장 실패는 무시 (검색 자체는 동작한다)
    }
  }

  async function reloadFolders() {
    const [f, s] = await Promise.all([listLibraryFolders(), folderStats()]);
    setFolders(f);
    setStats(s);
  }

  async function load(reset: boolean) {
    setLoading(true);
    try {
      const offset = reset ? 0 : itemsRef.current.length;
      const res = await listLibraryItems(currentFolderId, {
        sort,
        offset,
        limit: NAI_LIBRARY_PAGE,
        filter,
      });
      setItems(reset ? res.items : [...itemsRef.current, ...res.items]);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reloadFolders();
    void listLibraryFacets().then(setFacets).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  useEffect(() => {
    setSelection(new Set());
    anchorRef.current = null;
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFolderId, sort, filter, refreshSignal]);

  useEffect(() => {
    void libraryUsage().then(setUsage).catch(() => undefined);
  }, [refreshSignal, items.length]);

  function openFolder(id: string | null) {
    setCurrentFolderId(id);
    setEditMode(false);
  }

  function toggleSelected(id: string) {
    setSelection((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchorRef.current = id;
  }

  function rangeSelect(id: string) {
    const anchor = anchorRef.current;
    const from = items.findIndex((i) => i.id === anchor);
    const to = items.findIndex((i) => i.id === id);
    if (from === -1 || to === -1) {
      toggleSelected(id);
      return;
    }
    const next = new Set(selection);
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) next.add(items[i].id);
    setSelection(next);
  }

  function selectAllLoaded() {
    setSelection(new Set(items.map((i) => i.id)));
  }

  async function handleImport(files: FileList | null) {
    if (!files || files.length === 0 || importing) return;
    setImporting(true);
    setMessage(null);
    let added = 0;
    let failed = 0;
    try {
      for (const file of [...files]) {
        if (!file.type.startsWith("image/")) {
          failed++;
          continue;
        }
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const base64 = dataUrl.replace(/^data:[^,]+,/, "");
          const bytes = new Uint8Array(await file.arrayBuffer());
          const meta = await metadataFromPngBytes(bytes, () =>
            readPngPixelsFromBase64(base64),
          );
          const dims = await imageDimensions(dataUrl);
          const thumbnail = await makeNaiThumbnail(dataUrl, 320);
          await addLibraryItem({
            filename: file.name,
            kind: meta ? libraryKindFromAction(meta.generationAction) : "t2i",
            seed: meta?.seed ?? -1,
            width: dims.width,
            height: dims.height,
            image: file,
            thumbnail,
            metadata: meta ? historyMetadataFromImageMetadata(meta, dims, thumbnail) : null,
            folderId: currentFolderId,
          });
          added++;
        } catch {
          failed++;
        }
      }
      setMessage(
        `${added}장을 가져왔다.${failed > 0 ? ` ${failed}장은 가져오지 못했다.` : ""}`,
      );
      await reloadFolders();
      await load(true);
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleOpenInDirector(item: NaiLibraryItem) {
    try {
      const dataUrl = await blobToDataUrl(item.image);
      onOpenInDirector({ blob: item.image, dataUrl, filename: item.filename, seed: item.seed });
    } catch {
      setMessage("이미지를 열지 못했다.");
    }
  }

  async function handleSendToRef(kind: NaiRefKind, item: NaiLibraryItem) {
    try {
      const dataUrl = await blobToDataUrl(item.image);
      onSendToRef(kind, [{ name: stripExtension(item.filename), dataUrl }]);
    } catch {
      setMessage("이미지를 읽지 못했다.");
    }
  }

  function handleCardClick(item: NaiLibraryItem, e: React.MouseEvent) {
    if (editMode) {
      if (e.shiftKey) rangeSelect(item.id);
      else toggleSelected(item.id);
      return;
    }
    if (item.metadata) {
      onLoad({
        id: item.id,
        createdAt: item.createdAt,
        kind: item.kind,
        seed: item.seed,
        filename: item.filename,
        width: item.width,
        height: item.height,
        thumbnail: item.thumbnail,
        metadata: item.metadata,
      });
      return;
    }
    // 메타데이터가 없는 가져온 이미지 — 원본을 Director에서 연다.
    setMessage("이 이미지에는 생성 정보가 없어 불러올 수 없다. Director에서 연다.");
    void handleOpenInDirector(item);
  }

  async function handleDeleteSelected() {
    const ids = [...selection];
    if (ids.length === 0) return;
    if (!window.confirm(`${ids.length}장을 라이브러리에서 지울까? (파일은 그대로 남는다)`)) return;
    await deleteLibraryItems(ids);
    setSelection(new Set());
    await reloadFolders();
    await load(true);
  }

  async function handleExportSelected() {
    const targets = items.filter((i) => selection.has(i.id));
    for (const item of targets) downloadBlob(item.image, item.filename);
    setMessage(`${targets.length}장을 다운로드로 내보냈다.`);
  }

  async function handleMoveSelected(folderId: string) {
    const ids = [...selection];
    if (ids.length === 0) return;
    await moveLibraryItems(ids, folderId === "__root__" ? null : folderId);
    setSelection(new Set());
    await reloadFolders();
    await load(true);
  }

  async function handleCreateFolderFromSelected() {
    const ids = [...selection];
    if (ids.length === 0) return;
    const name = window.prompt("새 폴더 이름", "");
    if (!name || !name.trim()) return;
    const folder = await createLibraryFolder(name);
    await moveLibraryItems(ids, folder.id);
    setSelection(new Set());
    await reloadFolders();
    await load(true);
  }

  async function handleMoveOne(id: string, direction: -1 | 1) {
    await moveLibraryItem(id, direction);
    await load(true);
  }

  const empty =
    !loading && !searching && items.length === 0 && folders.length === 0 && !currentFolder;
  const noResults = !loading && searching && items.length === 0;

  return (
    <div>
      <div style={{ display: "flex", gap: 4, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
        {currentFolder ? (
          <>
            <button onClick={() => openFolder(null)}>← 라이브러리</button>
            <strong style={{ fontSize: 14 }}>{currentFolder.name}</strong>
            <button
              onClick={async () => {
                const name = window.prompt("폴더 이름", currentFolder.name);
                if (name && name.trim() && name.trim() !== currentFolder.name) {
                  await renameLibraryFolder(currentFolder.id, name);
                  await reloadFolders();
                }
              }}
            >
              이름 바꾸기
            </button>
          </>
        ) : (
          <>
            <h2 style={{ fontSize: 14, margin: 0 }}>라이브러리 ({total}장)</h2>
            {usage && (
              <span style={{ fontSize: 12, color: "var(--nai-muted)" }}>
                · {usage.count}장 · 약 {formatBytes(usage.bytes)} (원본을 IndexedDB에 저장)
              </span>
            )}
          </>
        )}
        <span style={{ flex: 1 }} />
        <NaiImageSearchBar
          scope="library"
          filter={filter}
          onChange={handleFilterChange}
          facets={facets}
          total={total}
          unfilteredTotal={usage?.count ?? total}
        />
        <select
          value={sort}
          onChange={(e) => {
            const v = e.target.value as NaiLibrarySort;
            setSort(v);
            localStorage.setItem("library_sort", v);
          }}
        >
          {SORT_LABELS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <select
          value={orientation}
          onChange={(e) => {
            const v = e.target.value as CardOrientation;
            setOrientation(v);
            localStorage.setItem("library_orientation", v);
          }}
        >
          <option value="portrait">세로 카드</option>
          <option value="landscape">가로 카드</option>
          <option value="square">정사각 카드</option>
        </select>
        <span>
          {[2, 3, 4, 5].map((n) => (
            <button
              key={n}
              onClick={() => {
                setColumns(n);
                localStorage.setItem("library_columns", String(n));
              }}
              style={{
                padding: "2px 8px",
                fontWeight: columns === n ? "bold" : "normal",
              }}
            >
              {n}열
            </button>
          ))}
        </span>
        <button onClick={() => setEditMode((v) => !v)}>
          {editMode ? "편집 끝내기" : "편집 모드"}
        </button>
        <button
          onClick={() => {
            const name = window.prompt("새 폴더 이름", "");
            if (name && name.trim()) {
              void createLibraryFolder(name).then(() => void reloadFolders());
            }
          }}
        >
          새 폴더
        </button>
        <button onClick={() => fileRef.current?.click()} disabled={importing}>
          {importing ? "가져오는 중..." : "가져오기"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => void handleImport(e.target.files)}
        />
      </div>

      {message && (
        <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>{message}</p>
      )}
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        생성한 이미지는 자동으로 들어간다. 클릭하면 프롬프트·파라미터·시드를 생성 폼에 불러온다.
        메타데이터가 없는 이미지는 클릭하면 Director에서 연다.
      </p>

      {noResults ? (
        <p style={{ fontSize: 12, color: "var(--nai-muted)" }}>
          검색 결과가 없다. 필터를 지우면 전체가 보인다.
        </p>
      ) : empty ? (
        <p style={{ fontSize: 12, color: "var(--nai-muted)" }}>
          아직 이미지가 없다. 이미지를 만들면 여기에 자동으로 들어간다. 가져오기 버튼으로 파일을
          넣을 수도 있다.
        </p>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gap: 8,
          }}
        >
          {!currentFolder && !searching &&
            folders.map((folder) => {
              const stat = stats.get(folder.id);
              return (
                <div
                  key={folder.id}
                  style={{
                    border: "1px solid var(--nai-line)",
                    borderRadius: 4,
                    overflow: "hidden",
                    position: "relative",
                  }}
                >
                  <button
                    onClick={() => openFolder(folder.id)}
                    title={`${folder.name} 열기`}
                    style={{
                      display: "block",
                      width: "100%",
                      padding: 0,
                      border: "none",
                      background: "none",
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ aspectRatio: CARD_ASPECT[orientation], background: "var(--nai-surface-muted)" }}>
                      {stat?.cover ? (
                        <img
                          src={stat.cover}
                          alt=""
                          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                        />
                      ) : (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            display: "grid",
                            placeItems: "center",
                            fontSize: 28,
                            color: "var(--nai-muted)",
                          }}
                        >
                          ▤
                        </div>
                      )}
                    </div>
                    <p style={{ fontSize: 13, fontWeight: "bold", margin: "6px 8px 2px", textAlign: "left" }}>
                      {folder.name}
                    </p>
                    <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: "0 8px 6px", textAlign: "left" }}>
                      {stat?.count ?? 0}장
                    </p>
                  </button>
                  <div style={{ display: "flex", gap: 4, padding: "0 8px 6px" }}>
                    <button
                      onClick={async () => {
                        const name = window.prompt("폴더 이름", folder.name);
                        if (name && name.trim() && name.trim() !== folder.name) {
                          await renameLibraryFolder(folder.id, name);
                          await reloadFolders();
                        }
                      }}
                    >
                      이름 바꾸기
                    </button>
                    <button
                      onClick={async () => {
                        if (
                          window.confirm(
                            `"${folder.name}" 폴더를 지울까? 안의 이미지는 미분류로 돌아간다 (지워지지 않는다).`,
                          )
                        ) {
                          await deleteLibraryFolder(folder.id);
                          await reloadFolders();
                        }
                      }}
                    >
                      폴더 지우기
                    </button>
                  </div>
                </div>
              );
            })}
          {items.map((item) => {
            const checked = selection.has(item.id);
            return (
              <div
                key={item.id}
                style={{
                  border:
                    editMode && checked
                      ? "2px solid var(--nai-accent)"
                      : "1px solid var(--nai-line)",
                  borderRadius: 4,
                  overflow: "hidden",
                  position: "relative",
                }}
              >
                <button
                  onClick={(e) => handleCardClick(item, e)}
                  title={item.metadata ? "클릭하면 이 설정으로 생성 폼을 채운다" : "클릭하면 Director에서 연다"}
                  style={{
                    display: "block",
                    width: "100%",
                    padding: 0,
                    border: "none",
                    background: "none",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ aspectRatio: CARD_ASPECT[orientation] }}>
                    <img
                      src={item.thumbnail}
                      alt={item.name}
                      loading="lazy"
                      style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                    />
                  </div>
                </button>
                <p
                  style={{
                    fontSize: 11,
                    color: "var(--nai-muted)",
                    margin: "4px 6px",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                  title={item.name}
                >
                  {item.name}
                  {searching && item.folderId && (
                    <> · {folders.find((f) => f.id === item.folderId)?.name ?? ""}</>
                  )}
                </p>
                <div style={{ display: "flex", gap: 4, padding: "0 6px 6px", flexWrap: "wrap" }}>
                  <button onClick={() => void handleOpenInDirector(item)}>Director</button>
                  <button onClick={() => void handleSendToRef("vibe", item)}>
                    바이브로 보내기
                  </button>
                  <button onClick={() => void handleSendToRef("charref", item)}>
                    레퍼런스로 보내기
                  </button>
                  <button
                    onClick={async () => {
                      const name = window.prompt("이미지 이름", item.name);
                      if (name && name.trim() && name.trim() !== item.name) {
                        await renameLibraryItem(item.id, name);
                        await load(true);
                      }
                    }}
                  >
                    이름 바꾸기
                  </button>
                  {editMode && sort === "manual" && (
                    <>
                      <button
                        onClick={() => void handleMoveOne(item.id, -1)}
                        title="한 칸 위로"
                      >
                        ↑
                      </button>
                      <button
                        onClick={() => void handleMoveOne(item.id, 1)}
                        title="한 칸 아래로"
                      >
                        ↓
                      </button>
                    </>
                  )}
                </div>
                {editMode && (
                  <button
                    onClick={() => toggleSelected(item.id)}
                    aria-label={checked ? "선택 해제" : "선택"}
                    style={{
                      position: "absolute",
                      right: 6,
                      top: 6,
                      width: 22,
                      height: 22,
                      borderRadius: 4,
                      border: "2px solid #fff",
                      background: checked ? "var(--nai-accent)" : "rgba(0,0,0,0.4)",
                      color: "#fff",
                      cursor: "pointer",
                    }}
                  >
                    {checked ? "✓" : ""}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {items.length < total && (
        <div style={{ marginTop: 12, textAlign: "center" }}>
          <button onClick={() => void load(false)} disabled={loading}>
            {loading ? "불러오는 중..." : `더 보기 (${items.length}/${total})`}
          </button>
        </div>
      )}
      {loading && items.length === 0 && (
        <p style={{ fontSize: 12, color: "var(--nai-muted)" }}>불러오는 중...</p>
      )}

      {editMode && (
        <div
          style={{
            display: "flex",
            gap: 6,
            alignItems: "center",
            flexWrap: "wrap",
            marginTop: 12,
            padding: 8,
            borderTop: "1px solid var(--nai-line)",
          }}
        >
          <span style={{ fontSize: 12 }}>{selection.size}장 선택</span>
          <button onClick={selectAllLoaded}>전체 선택</button>
          <button onClick={() => setSelection(new Set())}>선택 해제</button>
          <span style={{ flex: 1 }} />
          <label style={{ fontSize: 12 }}>
            폴더로 이동{" "}
            <select
              value=""
              onChange={(e) => {
                if (e.target.value !== "") void handleMoveSelected(e.target.value);
              }}
            >
              <option value="">선택...</option>
              <option value="__root__">미분류로 빼기</option>
              {folders
                .filter((f) => f.id !== currentFolderId)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
          </label>
          <button onClick={() => void handleCreateFolderFromSelected()} disabled={selection.size === 0}>
            선택으로 새 폴더
          </button>
          <button onClick={() => void handleExportSelected()} disabled={selection.size === 0}>
            선택 내보내기
          </button>
          <button
            onClick={() => void handleDeleteSelected()}
            disabled={selection.size === 0}
            style={{ color: "var(--nai-danger-ink)" }}
          >
            선택 삭제
          </button>
        </div>
      )}
      <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: "8px 0 0" }}>
        라이브러리는 최대 {NAI_LIBRARY_LIMIT}장까지 저장한다 (넘으면 오래된 항목을 지우고 다시
        시도). 삭제해도 저장한 파일은 그대로 남는다.
      </p>
    </div>
  );
}
