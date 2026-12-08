// Director 도구 탭 — 브라우저 로컬 무료 도구만.
// nais3-personal의 디렉터 모드(src/renderer/src/components/director-mode.tsx) 로컬 그룹을 참고했다:
// 자동 검열, 모자이크, 픽셀화, 메타데이터 제거, 알파 깨기, 아티스트 태그.
// AI 디렉터 툴(Anlas 사용)은 넣지 않는다. 파일은 내 컴퓨터에서만 불러온다.

import { useEffect, useRef, useState } from "react";
import {
  breakAlpha,
  detectSkinRegions,
  loadImageFile,
  mosaicRegions,
  pixelateImage,
  stripMetadata,
} from "../lib/director";
import type { LoadedImage, Rect } from "../lib/director";
import { loadArtistTags, mergeTags, parseTags, saveArtistTags, tagsForPrompt } from "../lib/artistTags";
import { saveImageBlob, saveMethodLabel } from "../lib/naiSave";

type DirectorTool = "auto-censor" | "mosaic" | "pixelate" | "strip-meta" | "alpha-break" | "artist-tags";

const TOOL_LABELS: { id: DirectorTool; label: string; desc: string }[] = [
  { id: "auto-censor", label: "자동 검열", desc: "피부색 영역을 찾아 모자이크 (휴리스틱 — 완벽하지 않음)" },
  { id: "mosaic", label: "모자이크", desc: "붓으로 칠한 곳만 모자이크" },
  { id: "pixelate", label: "픽셀화", desc: "이미지 전체를 픽셀화" },
  { id: "strip-meta", label: "메타데이터 제거", desc: "EXIF·NAI 프롬프트 정보를 지운 PNG로 다시 저장" },
  { id: "alpha-break", label: "알파 깨기", desc: "투명을 배경색으로 합쳐 숨긴 메타데이터를 지운 PNG로 저장" },
  { id: "artist-tags", label: "아티스트 태그", desc: "태그 목록을 두고 생성 프롬프트에 붙이기" },
];

interface DirectorToolsProps {
  image: LoadedImage | null;
  saveFolder: string;
  onImageChange: (img: LoadedImage) => void;
  onAppendToPrompt: (text: string) => void;
}

function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return fetch(dataUrl).then((r) => r.blob());
}

function toLoadedImage(dataUrl: string, name: string): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve({
        dataUrl,
        base64: dataUrl.replace(/^data:[^,]+,/, ""),
        width: img.naturalWidth,
        height: img.naturalHeight,
        name,
      });
    img.onerror = () => reject(new Error("이미지를 읽지 못했다."));
    img.src = dataUrl;
  });
}

export default function DirectorTools(props: DirectorToolsProps) {
  const { image, saveFolder, onImageChange, onAppendToPrompt } = props;
  const [tool, setTool] = useState<DirectorTool>("auto-censor");
  const [history, setHistory] = useState<LoadedImage[]>(image ? [image] : []);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [block, setBlock] = useState(16);
  const [brush, setBrush] = useState(64);
  const [alphaBg, setAlphaBg] = useState<"white" | "black">("white");
  const [detected, setDetected] = useState<Rect[] | null>(null);
  const [painted, setPainted] = useState<Set<string>>(new Set());
  const [tagInput, setTagInput] = useState("");
  const [tags, setTags] = useState<string[]>(() => loadArtistTags());
  const [dragOver, setDragOver] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const paintingRef = useRef(false);
  const lastSeenRef = useRef<string | null>(image ? image.dataUrl : null);

  const current = history[historyIdx] ?? null;

  // 바깥에서 새 이미지가 오면(생성 결과 등) 기록을 새로 시작한다.
  useEffect(() => {
    if (!image) return;
    if (lastSeenRef.current === image.dataUrl) return;
    lastSeenRef.current = image.dataUrl;
    setHistory([image]);
    setHistoryIdx(0);
    setDetected(null);
    setPainted(new Set());
  }, [image]);

  // 미리보기: 현재 이미지 + 칠한 칸/검출 사각형을 그린다.
  useEffect(() => {
    const view = viewRef.current;
    const overlay = overlayRef.current;
    if (!view || !overlay || !current) return;
    const img = new Image();
    img.onload = () => {
      const maxW = 640;
      const scale = Math.min(1, maxW / img.naturalWidth);
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      view.width = w;
      view.height = h;
      overlay.width = w;
      overlay.height = h;
      const ctx = view.getContext("2d")!;
      ctx.drawImage(img, 0, 0, w, h);
      const octx = overlay.getContext("2d")!;
      octx.clearRect(0, 0, w, h);
      octx.fillStyle = "rgba(255, 0, 0, 0.35)";
      octx.strokeStyle = "rgba(255, 0, 0, 0.8)";
      for (const key of painted) {
        const [col, row] = key.split(",").map(Number);
        octx.fillRect(col * block * scale, row * block * scale, block * scale, block * scale);
      }
      if (detected) {
        for (const r of detected) {
          octx.strokeRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
          octx.fillRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
        }
      }
    };
    img.src = current.dataUrl;
  }, [current, painted, detected, block]);

  function pushVersion(img: LoadedImage) {
    const next = [...history.slice(0, historyIdx + 1), img];
    setHistory(next);
    setHistoryIdx(next.length - 1);
    lastSeenRef.current = img.dataUrl;
    onImageChange(img);
  }

  function handleUndo() {
    if (historyIdx === 0) return;
    const idx = historyIdx - 1;
    setHistoryIdx(idx);
    lastSeenRef.current = history[idx].dataUrl;
    onImageChange(history[idx]);
    setDetected(null);
    setPainted(new Set());
  }

  async function loadFile(file: File) {
    try {
      const img = await loadImageFile(file);
      lastSeenRef.current = img.dataUrl;
      setHistory([img]);
      setHistoryIdx(0);
      setDetected(null);
      setPainted(new Set());
      onImageChange(img);
      setMessage({ text: `${file.name}을 불러왔다.`, kind: "ok" });
    } catch {
      setMessage({ text: "파일을 불러오지 못했다.", kind: "error" });
    }
  }

  async function applyResult(dataUrl: string, nameSuffix: string, doneText: string) {
    const img = await toLoadedImage(dataUrl, current ? `${current.name.replace(/\.[^.]+$/, "")}${nameSuffix}` : `director${nameSuffix}`);
    pushVersion(img);
    setDetected(null);
    setPainted(new Set());
    setMessage({ text: doneText, kind: "ok" });
  }

  async function runAutoCensor() {
    if (!current) return;
    setBusy(true);
    setMessage(null);
    try {
      const rects = await detectSkinRegions(current.dataUrl);
      setDetected(rects);
      setMessage({
        text:
          rects.length === 0
            ? "피부색 영역을 찾지 못했다. 모자이크 편집기로 직접 칠해 주세요."
            : `${rects.length}개 영역을 찾았다. 빨간 영역을 확인하고 '모자이크 적용'을 눌러 주세요. (휴리스틱 검출이라 완벽하지 않다.)`,
        kind: "ok",
      });
    } catch {
      setMessage({ text: "자동 검열에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function applyDetected() {
    if (!current || !detected || detected.length === 0) return;
    setBusy(true);
    try {
      const out = await mosaicRegions(current.dataUrl, detected, block);
      await applyResult(out, "_censored.png", "자동 검열 모자이크를 적용했다.");
    } catch {
      setMessage({ text: "모자이크 적용에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function applyPixelate() {
    if (!current) return;
    setBusy(true);
    try {
      const out = await pixelateImage(current.dataUrl, block);
      await applyResult(out, "_pixel.png", "픽셀화를 적용했다.");
    } catch {
      setMessage({ text: "픽셀화에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function applyStripMeta() {
    if (!current) return;
    setBusy(true);
    try {
      const out = await stripMetadata(current.dataUrl);
      await applyResult(out, "_clean.png", "메타데이터를 지웠다.");
    } catch {
      setMessage({ text: "메타데이터 제거에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function applyBreakAlpha() {
    if (!current) return;
    setBusy(true);
    try {
      const out = await breakAlpha(current.dataUrl, alphaBg);
      await applyResult(out, "_noalpha.png", "알파를 깨고 다시 저장했다.");
    } catch {
      setMessage({ text: "알파 깨기에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  /** 칠한 칸을 가로로 묶어 사각형으로 만든다. */
  function paintedRects(): Rect[] {
    const byRow = new Map<number, number[]>();
    for (const key of painted) {
      const [col, row] = key.split(",").map(Number);
      if (!byRow.has(row)) byRow.set(row, []);
      byRow.get(row)!.push(col);
    }
    const rects: Rect[] = [];
    for (const [row, cols] of byRow) {
      cols.sort((a, b) => a - b);
      let start = cols[0];
      let prev = cols[0];
      for (let i = 1; i <= cols.length; i++) {
        if (i === cols.length || cols[i] !== prev + 1) {
          rects.push({ x: start * block, y: row * block, w: (prev - start + 1) * block, h: block });
          if (i < cols.length) start = cols[i];
        }
        if (i < cols.length) prev = cols[i];
      }
    }
    return rects;
  }

  async function applyPainted() {
    if (!current || painted.size === 0) return;
    setBusy(true);
    try {
      const out = await mosaicRegions(current.dataUrl, paintedRects(), block);
      await applyResult(out, "_mosaic.png", "칠한 곳에 모자이크를 적용했다.");
    } catch {
      setMessage({ text: "모자이크 적용에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  function paintAt(e: React.PointerEvent) {
    if (!current || !overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    const scale = current.width / rect.width;
    const cx = (e.clientX - rect.left) * scale;
    const cy = (e.clientY - rect.top) * scale;
    const radius = brush / 2;
    const next = new Set(painted);
    const col0 = Math.floor((cx - radius) / block);
    const col1 = Math.floor((cx + radius) / block);
    const row0 = Math.floor((cy - radius) / block);
    const row1 = Math.floor((cy + radius) / block);
    for (let row = row0; row <= row1; row++) {
      for (let col = col0; col <= col1; col++) {
        if (row < 0 || col < 0) continue;
        next.add(`${col},${row}`);
      }
    }
    setPainted(next);
  }

  async function handleSaveCurrent() {
    if (!current) return;
    setBusy(true);
    try {
      const blob = await dataUrlToBlob(current.dataUrl);
      const res = await saveImageBlob(blob, current.name, saveFolder || undefined);
      setMessage({ text: saveMethodLabel(res), kind: "ok" });
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") {
        setMessage({ text: "저장을 취소했다.", kind: "error" });
      } else {
        setMessage({ text: "저장에 실패했다.", kind: "error" });
      }
    } finally {
      setBusy(false);
    }
  }

  function addTags() {
    const added = parseTags(tagInput);
    if (added.length === 0) return;
    const next = mergeTags(tags, added);
    setTags(next);
    saveArtistTags(next);
    setTagInput("");
  }

  function removeTag(tag: string) {
    const next = tags.filter((t) => t !== tag);
    setTags(next);
    saveArtistTags(next);
  }

  return (
    <div>
      <h2 style={{ fontSize: 14, marginTop: 0 }}>Director 도구 (로컬 무료)</h2>
      <p style={{ fontSize: 12, color: "#666", margin: "4px 0" }}>
        내 컴퓨터 파일만 다룬다. 서버 업로드 없음. AI 도구(업스케일 등)는 들어 있지 않다.
      </p>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 8 }}>
        <label style={{ fontSize: 12 }}>
          파일 불러오기
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadFile(f);
              e.target.value = "";
            }}
            style={{ display: "block", marginTop: 2 }}
          />
        </label>
        <button onClick={handleUndo} disabled={historyIdx === 0}>
          되돌리기
        </button>
        <button onClick={() => void handleSaveCurrent()} disabled={!current || busy}>
          현재 이미지 저장
        </button>
      </div>

      {message && (
        <p
          style={{
            fontSize: 12,
            margin: "4px 0 8px",
            padding: 6,
            background: message.kind === "error" ? "#fdecea" : "#eaf7ea",
            color: message.kind === "error" ? "#a00" : "#2a662a",
          }}
        >
          {message.text}
        </p>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
        {TOOL_LABELS.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setTool(t.id);
              setDetected(null);
              if (t.id !== "mosaic") setPainted(new Set());
            }}
            style={{
              padding: "6px 10px",
              borderRadius: 4,
              border: tool === t.id ? "2px solid #333" : "1px solid #bbb",
              background: tool === t.id ? "#eee" : "#fff",
              cursor: "pointer",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p style={{ fontSize: 12, color: "#666", margin: "0 0 8px" }}>
        {TOOL_LABELS.find((t) => t.id === tool)?.desc}
      </p>

      <div
        ref={stageRef}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void loadFile(f);
        }}
        style={{
          position: "relative",
          display: "inline-block",
          border: dragOver ? "2px dashed #333" : "1px solid #ccc",
          borderRadius: 4,
          maxWidth: "100%",
        }}
      >
        {current ? (
          <>
            <canvas ref={viewRef} style={{ display: "block", maxWidth: "100%" }} />
            {(tool === "mosaic" || tool === "auto-censor") && (
              <canvas
                ref={overlayRef}
                style={{ position: "absolute", top: 0, left: 0, maxWidth: "100%", cursor: "crosshair", touchAction: "none" }}
                onPointerDown={(e) => {
                  if (tool !== "mosaic") return;
                  paintingRef.current = true;
                  (e.target as HTMLElement).setPointerCapture(e.pointerId);
                  paintAt(e);
                }}
                onPointerMove={(e) => {
                  if (tool !== "mosaic" || !paintingRef.current) return;
                  paintAt(e);
                }}
                onPointerUp={() => {
                  paintingRef.current = false;
                }}
              />
            )}
          </>
        ) : (
          <p style={{ padding: 24, color: "#666" }}>이미지를 불러오거나, 생성 탭에서 만든 이미지를 Director에서 열어 주세요.</p>
        )}
      </div>
      {current && (
        <p style={{ fontSize: 12, color: "#666" }}>
          {current.name} ({current.width}×{current.height})
        </p>
      )}

      <div style={{ marginTop: 8, fontSize: 12 }}>
        {tool === "auto-censor" && (
          <div>
            <button onClick={() => void runAutoCensor()} disabled={!current || busy}>
              {busy ? "검출 중..." : "피부색 영역 찾기"}
            </button>{" "}
            <button onClick={() => void applyDetected()} disabled={!current || !detected || detected.length === 0 || busy}>
              모자이크 적용
            </button>
            <label style={{ marginLeft: 8 }}>
              블록
              <input
                type="number"
                value={block}
                min={4}
                max={64}
                onChange={(e) => setBlock(Number(e.target.value))}
                style={{ width: 56, marginLeft: 4, padding: 4 }}
              />
            </label>
          </div>
        )}
        {tool === "mosaic" && (
          <div>
            <label>
              붓 크기
              <input
                type="range"
                min={16}
                max={160}
                value={brush}
                onChange={(e) => setBrush(Number(e.target.value))}
                style={{ marginLeft: 4, verticalAlign: "middle" }}
              />
              {brush}px
            </label>{" "}
            <label>
              블록
              <input
                type="number"
                value={block}
                min={4}
                max={64}
                onChange={(e) => setBlock(Number(e.target.value))}
                style={{ width: 56, marginLeft: 4, padding: 4 }}
              />
            </label>{" "}
            <button onClick={() => setPainted(new Set())} disabled={painted.size === 0}>
              칠한 것 지우기
            </button>{" "}
            <button onClick={() => void applyPainted()} disabled={!current || painted.size === 0 || busy}>
              모자이크 적용
            </button>
            <p style={{ color: "#666" }}>이미지 위에 드래그해서 칠하고, 적용을 누르면 그 부분만 모자이크가 된다.</p>
          </div>
        )}
        {tool === "pixelate" && (
          <div>
            <label>
              블록
              <input
                type="number"
                value={block}
                min={4}
                max={64}
                onChange={(e) => setBlock(Number(e.target.value))}
                style={{ width: 56, marginLeft: 4, padding: 4 }}
              />
            </label>{" "}
            <button onClick={() => void applyPixelate()} disabled={!current || busy}>
              전체 픽셀화 적용
            </button>
          </div>
        )}
        {tool === "strip-meta" && (
          <div>
            <button onClick={() => void applyStripMeta()} disabled={!current || busy}>
              메타데이터 제거 적용
            </button>
            <p style={{ color: "#666" }}>PNG로 다시 인코딩해서 EXIF·NAI 프롬프트 정보를 지운다.</p>
          </div>
        )}
        {tool === "alpha-break" && (
          <div>
            <label>
              배경색
              <select value={alphaBg} onChange={(e) => setAlphaBg(e.target.value as "white" | "black")} style={{ marginLeft: 4, padding: 4 }}>
                <option value="white">흰색</option>
                <option value="black">검은색</option>
              </select>
            </label>{" "}
            <button onClick={() => void applyBreakAlpha()} disabled={!current || busy}>
              알파 깨기 적용
            </button>
            <p style={{ color: "#666" }}>투명을 배경색으로 합쳐 숨긴 메타데이터를 지운 PNG로 만든다.</p>
          </div>
        )}
        {tool === "artist-tags" && (
          <div>
            <div style={{ display: "flex", gap: 4 }}>
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addTags();
                }}
                placeholder="태그를 쉼표로 구분해서 입력"
                style={{ flex: 1, padding: 4 }}
              />
              <button onClick={addTags}>추가</button>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 8 }}>
              {tags.length === 0 && <span style={{ color: "#666" }}>저장된 태그가 없다.</span>}
              {tags.map((t) => (
                <span key={t} style={{ border: "1px solid #bbb", borderRadius: 12, padding: "2px 8px", fontSize: 12 }}>
                  {t}{" "}
                  <button onClick={() => removeTag(t)} style={{ border: "none", background: "none", cursor: "pointer" }}>
                    ×
                  </button>
                </span>
              ))}
            </div>
            <button
              onClick={() => {
                if (tags.length === 0) return;
                onAppendToPrompt(tagsForPrompt(tags));
              }}
              disabled={tags.length === 0}
              style={{ marginTop: 8 }}
            >
              전체 태그를 생성 프롬프트에 추가
            </button>
            <p style={{ color: "#666" }}>태그는 이 브라우저에만 저장된다. 외부 분석은 하지 않는다.</p>
          </div>
        )}
      </div>
    </div>
  );
}
