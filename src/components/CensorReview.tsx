// 자동 검열 검토 — 자동 검열을 돌린 뒤 열리는 수정 화면.
// nais3-personal의 censor-review.tsx와 동일 (이 앱은 한 장만 검토하고, 저장은 적용 버튼으로 한다).
//
// 화면은 "원본 + 모자이크 덧칠" 두 겹이다 (lib/censorReview.ts).
// - 모자이크 지우기: 잘못 가린 곳을 그물(손으로 감싼 영역)이나 붓으로 문지르면 원본이 드러난다
// - 모자이크 칠하기: 놓친 곳을 그물이나 붓으로 칠하면 원본 평균색 모자이크로 가린다
// - 원본으로: 덧칠을 다 지워 처음 원본으로 되돌린다
// 적용을 누르면 합성한 이미지를 돌려준다. 원본은 그대로 둔다.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  bitmapFromBase64,
  detectCensors,
  loadCensorLabels,
  loadCensorThresholdPercent,
  mosaicBox,
  type Detection,
} from "../lib/autoCensor";
import {
  cellColor,
  cellsInCircle,
  cellsInPolygon,
  composeCensor,
  type Point,
} from "../lib/censorReview";

const CELL_MIN = 5;
const CELL_MAX = 30;
const BRUSH_MIN = 5;
const BRUSH_MAX = 300;
const SAVE_UNDO_LIMIT = 30;

type Mode = "erase" | "add";
type Shape = "lasso" | "brush";

interface Loaded {
  width: number;
  height: number;
  /** 검열하기 전 원본 */
  original: ImageData;
  originalBitmap: ImageBitmap;
}

function canvasPng(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("이미지를 만들지 못했다."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("이미지를 만들지 못했다."));
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]+,/, ""));
      reader.readAsDataURL(blob);
    }, "image/png");
  });
}

function pixels(bitmap: ImageBitmap, width: number, height: number): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

export function CensorReview({
  imageBase64,
  width,
  height,
  initialDetections,
  foundCount,
  onConfirm,
  onCancel,
}: {
  /** 검열하기 전 원본 이미지 (base64) */
  imageBase64: string;
  width: number;
  height: number;
  /** 자동 검열이 찾은 곳 — 처음 덧칠로 칠해 둔다 */
  initialDetections: Detection[];
  /** 찾은 곳 개수 표시용 (없으면 initialDetections.length) */
  foundCount?: number;
  /** 합성한 결과 base64 PNG */
  onConfirm: (resultBase64: string) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const [mode, setMode] = useState<Mode>("erase");
  const [shape, setShape] = useState<Shape>("lasso");
  const [cell, setCell] = useState(10);
  const [brush, setBrush] = useState(40);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const loadedRef = useRef<Loaded | null>(null);
  const undoRef = useRef<ImageData[]>([]);
  const redoRef = useRef<ImageData[]>([]);
  const strokeRef = useRef<{ points: Point[]; cells: Set<string> } | null>(null);
  const [loading, setLoading] = useState(true);
  const [history, setHistory] = useState({ undo: 0, redo: 0 });
  const [detecting, setDetecting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // ── 그리기 ──
  const redraw = useCallback((lasso?: Point[]): void => {
    const canvas = canvasRef.current;
    const loaded = loadedRef.current;
    const overlay = overlayRef.current;
    if (!canvas || !loaded || !overlay) return;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(loaded.originalBitmap, 0, 0);
    ctx.drawImage(overlay, 0, 0);
    if (lasso && lasso.length > 1) {
      const scale = canvas.width / Math.max(1, canvas.getBoundingClientRect().width);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(lasso[0].x, lasso[0].y);
      for (const point of lasso.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.closePath();
      ctx.fillStyle = "rgba(56, 189, 248, 0.18)";
      ctx.fill();
      ctx.lineWidth = 2 * scale;
      ctx.setLineDash([6 * scale, 4 * scale]);
      ctx.strokeStyle = "#38bdf8";
      ctx.stroke();
      ctx.restore();
    }
  }, []);

  const overlayCtx = (): CanvasRenderingContext2D | null =>
    overlayRef.current?.getContext("2d", { willReadFrequently: true }) ?? null;

  const snapshot = useCallback((): void => {
    const ctx = overlayCtx();
    const loaded = loadedRef.current;
    if (!ctx || !loaded) return;
    undoRef.current.push(ctx.getImageData(0, 0, loaded.width, loaded.height));
    if (undoRef.current.length > SAVE_UNDO_LIMIT) undoRef.current.shift();
    redoRef.current = [];
    setHistory({ undo: undoRef.current.length, redo: 0 });
  }, []);

  function fillCells(cells: Array<[number, number]>, done?: Set<string>): void {
    const ctx = overlayCtx();
    const loaded = loadedRef.current;
    if (!ctx || !loaded) return;
    const size = cell;
    for (const [x, y] of cells) {
      const key = `${x},${y}`;
      if (done?.has(key)) continue;
      done?.add(key);
      const [r, g, b, a] = cellColor(loaded.original.data, x, y, size, loaded.width, loaded.height);
      const w = Math.min(size, loaded.width - x);
      const h = Math.min(size, loaded.height - y);
      ctx.clearRect(x, y, w, h);
      if (a === 0) continue; // 완전히 투명한 칸은 투명하게 (덧칠 없음)
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a})`;
      ctx.fillRect(x, y, w, h);
    }
  }

  function eraseLine(from: Point, to: Point, radius: number): void {
    const ctx = overlayCtx();
    if (!ctx) return;
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = radius * 2;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(to.x, to.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function brushAt(from: Point, to: Point): void {
    const loaded = loadedRef.current;
    const stroke = strokeRef.current;
    if (!loaded || !stroke) return;
    const radius = brush / 2;
    if (mode === "erase") {
      eraseLine(from, to, radius);
      return;
    }
    // 빠르게 움직여도 빈틈이 없게 사이를 채운다
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const step = Math.max(2, Math.min(cell, radius / 2));
    for (let d = 0; d <= dist; d += step) {
      const point =
        dist === 0
          ? to
          : { x: from.x + ((to.x - from.x) * d) / dist, y: from.y + ((to.y - from.y) * d) / dist };
      fillCells(cellsInCircle(point, radius, cell, loaded.width, loaded.height), stroke.cells);
    }
    fillCells(cellsInCircle(to, radius, cell, loaded.width, loaded.height), stroke.cells);
  }

  function finishLasso(points: Point[]): void {
    const loaded = loadedRef.current;
    const ctx = overlayCtx();
    if (!loaded || !ctx || points.length === 0) return;
    if (mode === "add") {
      fillCells(cellsInPolygon(points, cell, loaded.width, loaded.height));
      return;
    }
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.closePath();
    ctx.fill();
    // 테두리 바깥 반 픽셀 찌꺼기가 남지 않게 선도 한 번
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  function toImage(event: { clientX: number; clientY: number }): Point | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0) return null;
    return {
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    };
  }

  function updateCursor(clientX: number, clientY: number): void {
    const canvas = canvasRef.current;
    const cursor = cursorRef.current;
    if (!canvas || !cursor) return;
    if (shape !== "brush") {
      cursor.style.opacity = "0";
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const diameter = Math.max(4, (brush * rect.width) / Math.max(1, canvas.width));
    cursor.style.width = `${diameter}px`;
    cursor.style.height = `${diameter}px`;
    cursor.style.transform = `translate3d(${clientX - diameter / 2}px, ${clientY - diameter / 2}px, 0)`;
    cursor.style.opacity = "1";
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>): void {
    if (event.button !== 0 || loading || !loadedRef.current) return;
    const point = toImage(event);
    if (!point) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    snapshot();
    strokeRef.current = { points: [point], cells: new Set() };
    if (shape === "brush") {
      brushAt(point, point);
      redraw();
    }
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>): void {
    updateCursor(event.clientX, event.clientY);
    const stroke = strokeRef.current;
    if (!stroke) return;
    const events = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent];
    for (const native of events) {
      const point = toImage(native);
      if (!point) continue;
      const last = stroke.points[stroke.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < 1) continue;
      if (shape === "brush") brushAt(last, point);
      stroke.points.push(point);
    }
    redraw(shape === "lasso" ? stroke.points : undefined);
  }

  function onPointerUp(event: React.PointerEvent<HTMLCanvasElement>): void {
    const stroke = strokeRef.current;
    if (!stroke) return;
    strokeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (shape === "lasso") finishLasso(stroke.points);
    redraw();
  }

  function restoreSnapshot(from: ImageData[], to: ImageData[]): void {
    const ctx = overlayCtx();
    const loaded = loadedRef.current;
    const data = from.pop();
    if (!ctx || !loaded || !data) return;
    to.push(ctx.getImageData(0, 0, loaded.width, loaded.height));
    ctx.putImageData(data, 0, 0);
    setHistory({ undo: undoRef.current.length, redo: redoRef.current.length });
    redraw();
  }
  const undo = (): void => restoreSnapshot(undoRef.current, redoRef.current);
  const redo = (): void => restoreSnapshot(redoRef.current, undoRef.current);

  function clearAll(): void {
    const loaded = loadedRef.current;
    if (!loaded) return;
    snapshot();
    overlayCtx()?.clearRect(0, 0, loaded.width, loaded.height);
    redraw();
  }

  /** 이 이미지에 자동 검열을 다시 돌려 찾은 곳을 모자이크로 더한다 */
  async function detectAgain(): Promise<void> {
    const loaded = loadedRef.current;
    const ctx = overlayCtx();
    if (!loaded || !ctx || detecting) return;
    const labels = loadCensorLabels();
    if (labels.length === 0) {
      setNotice("검열 항목을 하나 이상 골라 주세요.");
      return;
    }
    setDetecting(true);
    try {
      const { detections, skipped } = await detectCensors(loaded.originalBitmap, {
        labels,
        threshold: loadCensorThresholdPercent() / 100,
      });
      if (loadedRef.current !== loaded) return;
      if (detections.length === 0) {
        setNotice(skipped.length > 0 ? "가릴 곳을 찾지 못했다 (모델이 없어 건너뛴 항목 있음)." : "가릴 곳을 찾지 못했다.");
        return;
      }
      snapshot();
      const done = new Set<string>();
      for (const detection of detections) mosaicBox(ctx, loaded.original, detection.box, cell, done);
      redraw();
      setNotice(
        `${detections.length}곳을 더 찾았다.` +
          (skipped.length > 0 ? " (모델이 없어 건너뛴 항목 있음)" : ""),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setDetecting(false);
    }
  }

  /** 적용 — 원본 + 덧칠을 합성해 돌려준다 */
  async function apply(): Promise<void> {
    const loaded = loadedRef.current;
    const overlay = overlayRef.current;
    if (!loaded || !overlay) return;
    try {
      const overlayData = overlay
        .getContext("2d", { willReadFrequently: true })!
        .getImageData(0, 0, loaded.width, loaded.height);
      const composite = document.createElement("canvas");
      composite.width = loaded.width;
      composite.height = loaded.height;
      // 덧칠이 있는 곳은 덧칠 색만 — 투명 배경 외곽의 반투명 칸에서도 원본이 비치지 않게
      composite
        .getContext("2d")!
        .putImageData(
          new ImageData(
            composeCensor(loaded.original.data, overlayData.data),
            loaded.width,
            loaded.height,
          ),
          0,
          0,
        );
      onConfirm(await canvasPng(composite));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  // ── 이미지 읽기 ──
  useEffect(() => {
    let disposed = false;
    undoRef.current = [];
    redoRef.current = [];
    setLoading(true);
    setHistory({ undo: 0, redo: 0 });
    void (async () => {
      try {
        const bitmap = await bitmapFromBase64(imageBase64);
        if (disposed) {
          bitmap.close();
          return;
        }
        const original = pixels(bitmap, width, height);
        const overlay = document.createElement("canvas");
        overlay.width = width;
        overlay.height = height;
        if (initialDetections.length > 0) {
          const ctx = overlay.getContext("2d", { willReadFrequently: true })!;
          const done = new Set<string>();
          for (const detection of initialDetections)
            mosaicBox(ctx, original, detection.box, 10, done);
        }
        loadedRef.current?.originalBitmap.close();
        loadedRef.current = { width, height, original, originalBitmap: bitmap };
        overlayRef.current = overlay;
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = width;
          canvas.height = height;
        }
        redraw();
      } catch (error) {
        if (!disposed) setNotice(error instanceof Error ? error.message : String(error));
      } finally {
        if (!disposed) setLoading(false);
      }
    })();
    return () => {
      disposed = true;
    };
    // initialDetections는 열 때 한 번만 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageBase64, width, height, redraw]);

  // 화면을 닫을 때 원본 비트맵 정리
  useEffect(
    () => () => {
      loadedRef.current?.originalBitmap.close();
      loadedRef.current = null;
    },
    [],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.target as HTMLElement | null)?.closest("input, textarea")) return;
      const mod = event.ctrlKey || event.metaKey;
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      } else if (mod && event.code === "KeyZ") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (mod && event.code === "KeyY") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onCancel]);

  const busy = loading || detecting;
  const found = foundCount ?? initialDetections.length;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        display: "flex",
        flexDirection: "column",
        background: "var(--nai-ink)",
        color: "#fff",
      }}
    >
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          flexShrink: 0,
          alignItems: "center",
          gap: 8,
          borderBottom: "1px solid rgba(255,255,255,0.1)",
          padding: "8px 12px",
        }}
      >
        <button onClick={onCancel} style={{ padding: "6px 10px", cursor: "pointer" }}>
          ← 뒤로
        </button>
        <span style={{ fontWeight: 600 }}>자동 검열 검토</span>
        <span style={{ fontSize: 11, color: "rgba(255,255,255,0.55)" }}>
          {found > 0 ? `${found}곳을 찾았다` : "가릴 곳을 찾지 못했다"} — 적용하기 전에 확인하고 고칠 수 있다.
        </span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          <button
            onClick={() => void apply()}
            disabled={busy}
            style={{ padding: "6px 14px", fontWeight: 600, cursor: busy ? "default" : "pointer" }}
          >
            적용
          </button>
          <button onClick={onCancel} style={{ padding: "6px 10px", cursor: "pointer" }}>
            취소
          </button>
        </span>
      </header>

      {/* 도구 */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          flexShrink: 0,
          alignItems: "center",
          gap: 12,
          borderBottom: "1px solid rgba(255,255,255,0.1)",
          padding: "8px 12px",
          rowGap: 8,
        }}
      >
        <div role="group" style={{ display: "flex", gap: 2, borderRadius: 8, background: "rgba(255,255,255,0.05)", padding: 2 }}>
          <button
            onClick={() => setMode("erase")}
            aria-pressed={mode === "erase"}
            title="잘못 가린 곳을 지운다"
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "none",
              background: mode === "erase" ? "rgba(255,255,255,0.15)" : "transparent",
              color: mode === "erase" ? "#fff" : "rgba(255,255,255,0.6)",
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            지우기
          </button>
          <button
            onClick={() => setMode("add")}
            aria-pressed={mode === "add"}
            title="놓친 곳을 칠한다"
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "none",
              background: mode === "add" ? "rgba(255,255,255,0.15)" : "transparent",
              color: mode === "add" ? "#fff" : "rgba(255,255,255,0.6)",
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            칠하기
          </button>
        </div>
        <div role="group" style={{ display: "flex", gap: 2, borderRadius: 8, background: "rgba(255,255,255,0.05)", padding: 2 }}>
          <button
            onClick={() => setShape("lasso")}
            aria-pressed={shape === "lasso"}
            title="그물로 영역을 감싼다"
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "none",
              background: shape === "lasso" ? "rgba(255,255,255,0.15)" : "transparent",
              color: shape === "lasso" ? "#fff" : "rgba(255,255,255,0.6)",
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            그물
          </button>
          <button
            onClick={() => setShape("brush")}
            aria-pressed={shape === "brush"}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "none",
              background: shape === "brush" ? "rgba(255,255,255,0.15)" : "transparent",
              color: shape === "brush" ? "#fff" : "rgba(255,255,255,0.6)",
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            붓
          </button>
        </div>
        {shape === "brush" && (
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: "rgba(255,255,255,0.6)" }}>
            붓 크기
            <input
              type="range"
              aria-label="붓 크기"
              min={BRUSH_MIN}
              max={BRUSH_MAX}
              step={1}
              value={brush}
              onChange={(e) => setBrush(Number(e.target.value))}
              style={{ width: 96 }}
            />
            <span style={{ width: 40, fontFamily: "monospace" }}>{brush}px</span>
          </label>
        )}
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: "rgba(255,255,255,0.6)" }}>
          모자이크 칸
          <input
            type="range"
            aria-label="모자이크 칸 크기"
            min={CELL_MIN}
            max={CELL_MAX}
            step={1}
            value={cell}
            onChange={(e) => setCell(Number(e.target.value))}
            style={{ width: 80 }}
          />
          <span style={{ width: 32, fontFamily: "monospace" }}>{cell}px</span>
        </label>
        <div style={{ marginLeft: "auto", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
          <button onClick={undo} disabled={history.undo === 0 || busy} title="되돌리기 (Ctrl+Z)" style={{ padding: "6px 10px", cursor: history.undo === 0 || busy ? "default" : "pointer" }}>
            ↩ 되돌리기
          </button>
          <button onClick={redo} disabled={history.redo === 0 || busy} title="다시 실행 (Ctrl+Shift+Z)" style={{ padding: "6px 10px", cursor: history.redo === 0 || busy ? "default" : "pointer" }}>
            ↪ 다시 실행
          </button>
          <button onClick={() => void detectAgain()} disabled={busy} title="자동 검열을 다시 돌린다" style={{ padding: "6px 10px", cursor: busy ? "default" : "pointer" }}>
            {detecting ? "검출 중…" : "다시 검출"}
          </button>
          <button onClick={clearAll} disabled={busy} title="덧칠을 다 지워 원본으로 되돌린다" style={{ padding: "6px 10px", color: "#fbbf24", cursor: busy ? "default" : "pointer" }}>
            원본으로
          </button>
        </div>
      </div>

      <main style={{ position: "relative", flex: 1, minHeight: 0, overflow: "hidden", padding: 8 }}>
        <div style={{ display: "flex", height: "100%", width: "100%", alignItems: "center", justifyContent: "center", overflow: "hidden", borderRadius: 8, background: "#000" }}>
          <canvas
            ref={canvasRef}
            style={{ maxHeight: "100%", maxWidth: "100%", touchAction: "none", cursor: shape === "brush" ? "none" : "crosshair" }}
            onContextMenu={(event) => event.preventDefault()}
            onPointerEnter={(event) => updateCursor(event.clientX, event.clientY)}
            onPointerLeave={() => {
              if (cursorRef.current) cursorRef.current.style.opacity = "0";
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onWheel={(event) => {
              if (shape !== "brush") return;
              const next = Math.min(
                BRUSH_MAX,
                Math.max(BRUSH_MIN, brush + (event.deltaY < 0 ? 5 : -5)),
              );
              setBrush(next);
              updateCursor(event.clientX, event.clientY);
            }}
          />
        </div>
        <div
          ref={cursorRef}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            zIndex: 102,
            borderRadius: "50%",
            border: mode === "erase" ? "1px solid #7dd3fc" : "1px solid #fff",
            background: mode === "erase" ? "rgba(125,211,252,0.2)" : "rgba(255,255,255,0.25)",
            opacity: 0,
            pointerEvents: "none",
          }}
        />
        {busy && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "rgba(0,0,0,0.4)", fontSize: 18 }}>
            …
          </div>
        )}
        <div
          style={{
            position: "absolute",
            bottom: 16,
            left: "50%",
            maxWidth: "92%",
            transform: "translateX(-50%)",
            borderRadius: 16,
            background: "rgba(0,0,0,0.7)",
            padding: "6px 12px",
            textAlign: "center",
            fontSize: 12,
            pointerEvents: "none",
          }}
        >
          {mode === "erase"
            ? shape === "lasso"
              ? "그물로 감싼 곳의 모자이크를 지운다 (원본이 드러난다)"
              : "붓으로 문지른 곳의 모자이크를 지운다"
            : shape === "lasso"
              ? "그물로 감싼 곳에 모자이크를 칠한다"
              : "붓으로 칠한 곳에 모자이크를 칠한다"}
        </div>
      </main>

      {notice && (
        <div style={{ flexShrink: 0, padding: "6px 12px", fontSize: 12, color: "#fbbf24", background: "var(--nai-ink)" }}>
          {notice}
        </div>
      )}
    </div>
  );
}
