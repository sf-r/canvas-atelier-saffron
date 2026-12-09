// 인페인트 마스크 작업대 — nais3 mask-workspace.tsx와 동일.
// 흰색=재생성 영역. 브러시/지우개/채우기/사각형, 실행 취소/다시 실행, 단축키.
// nais3와 달리 줌·패턴·색상 선택은 뺐다 (마스크는 이진 이미지라 표시만 단순화).
// 마스크 내보내기: alpha > 20 → 흰색, 그 외 검정, 불투명 PNG base64.

import { useEffect, useRef, useState } from "react";

type MaskTool = "brush" | "erase" | "rectangle" | "fill";

function ModalShell({
  title,
  onClose,
  children,
  width = 760,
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
          maxWidth: "94vw",
          maxHeight: "90vh",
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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function NaiMaskEditor({
  open,
  imageBase64,
  width,
  height,
  initialMaskBase64,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  imageBase64: string;
  width: number;
  height: number;
  initialMaskBase64?: string;
  onConfirm: (maskBase64: string) => void;
  onCancel: () => void;
}) {
  const dataCanvasRef = useRef<HTMLCanvasElement>(null);
  const viewCanvasRef = useRef<HTMLCanvasElement>(null);
  const cursorCanvasRef = useRef<HTMLCanvasElement>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIndexRef = useRef(0);
  const drawingRef = useRef(false);
  const activeRectRef = useRef<{ start: { x: number; y: number }; end: { x: number; y: number } } | null>(null);
  const [tool, setTool] = useState<MaskTool>("brush");
  const [brushSize, setBrushSize] = useState(28);
  const [brushShape, setBrushShape] = useState<"round" | "square">("round");
  const [historyVersion, setHistoryVersion] = useState(0);

  // 초기 마스크 복원 (재편집 시 기존에 칠한 영역을 그대로 불러온다).
  useEffect(() => {
    if (!open) return;
    const data = dataCanvasRef.current;
    if (!data) return;
    data.width = width;
    data.height = height;
    const ctx = data.getContext("2d")!;
    ctx.clearRect(0, 0, width, height);
    historyRef.current = [];
    historyIndexRef.current = 0;
    if (!initialMaskBase64) {
      pushSnapshot();
      return;
    }
    const img = new Image();
    img.onload = () => {
      const off = document.createElement("canvas");
      off.width = width;
      off.height = height;
      const octx = off.getContext("2d")!;
      octx.drawImage(img, 0, 0, width, height);
      const src = octx.getImageData(0, 0, width, height);
      const restored = octx.createImageData(width, height);
      for (let i = 0; i < src.data.length; i += 4) {
        if (src.data[i] <= 127) continue;
        restored.data[i] = 255;
        restored.data[i + 1] = 255;
        restored.data[i + 2] = 255;
        restored.data[i + 3] = 255;
      }
      ctx.putImageData(restored, 0, 0);
      pushSnapshot();
    };
    img.src = `data:image/png;base64,${initialMaskBase64}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, width, height, initialMaskBase64]);

  // 표시 갱신: 칠한 부분만 인디고 반투명으로 덮는다.
  useEffect(() => {
    if (!open) return;
    const data = dataCanvasRef.current;
    const view = viewCanvasRef.current;
    if (!data || !view) return;
    view.width = width;
    view.height = height;
    const src = data.getContext("2d")!.getImageData(0, 0, width, height);
    const vctx = view.getContext("2d")!;
    const out = vctx.createImageData(width, height);
    for (let i = 0; i < src.data.length; i += 4) {
      if (src.data[i + 3] <= 20) continue;
      out.data[i] = 0x68;
      out.data[i + 1] = 0x62;
      out.data[i + 2] = 0xd5;
      out.data[i + 3] = 128;
    }
    vctx.putImageData(out, 0, 0);
  }, [historyVersion, width, height]);

  // 단축키: B 브러시 / E 지우개 / R 사각형 / [ ] 크기 / Ctrl+Z 되돌리기 / Ctrl+Shift+Z 다시 실행 / Esc 취소.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
        return;
      if ((event.metaKey || event.ctrlKey) && event.code === "KeyZ") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (event.code === "KeyB") setTool("brush");
      else if (event.code === "KeyE") setTool("erase");
      else if (event.code === "KeyR") setTool("rectangle");
      else if (event.key === "[") setBrushSize((v) => Math.max(2, v - 2));
      else if (event.key === "]") setBrushSize((v) => Math.min(512, v + 2));
      else if (event.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function pushSnapshot() {
    const data = dataCanvasRef.current;
    if (!data) return;
    const ctx = data.getContext("2d")!;
    const snap = ctx.getImageData(0, 0, width, height);
    historyRef.current = historyRef.current.slice(0, historyIndexRef.current);
    historyRef.current.push(snap);
    if (historyRef.current.length > 50) historyRef.current.shift();
    historyIndexRef.current = historyRef.current.length;
    setHistoryVersion((v) => v + 1);
  }

  function restoreSnapshot(index: number) {
    const data = dataCanvasRef.current;
    if (!data) return;
    const snap = historyRef.current[index - 1];
    const ctx = data.getContext("2d")!;
    ctx.clearRect(0, 0, width, height);
    if (snap) ctx.putImageData(snap, 0, 0);
    historyIndexRef.current = index;
    setHistoryVersion((v) => v + 1);
  }

  function undo() {
    if (historyIndexRef.current <= 1) return;
    restoreSnapshot(historyIndexRef.current - 1);
  }

  function redo() {
    if (historyIndexRef.current >= historyRef.current.length) return;
    restoreSnapshot(historyIndexRef.current + 1);
  }

  function stamp(ctx: CanvasRenderingContext2D, x: number, y: number, erase: boolean) {
    ctx.save();
    ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
    ctx.fillStyle = "#fff";
    const r = Math.max(1, brushSize / 2);
    if (brushShape === "square") {
      ctx.fillRect(Math.floor(x - r), Math.floor(y - r), Math.ceil(brushSize), Math.ceil(brushSize));
    } else {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function strokeSegment(
    ctx: CanvasRenderingContext2D,
    from: { x: number; y: number },
    to: { x: number; y: number },
    erase: boolean,
  ) {
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const count = Math.max(1, Math.ceil(dist / Math.max(1, brushSize / 5)));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      stamp(ctx, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, erase);
    }
  }

  function sourcePoint(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: clamp(Math.floor(((e.clientX - rect.left) / rect.width) * width), 0, width - 1),
      y: clamp(Math.floor(((e.clientY - rect.top) / rect.height) * height), 0, height - 1),
    };
  }

  function drawCursor(point: { x: number; y: number }) {
    const cursor = cursorCanvasRef.current;
    if (!cursor) return;
    cursor.width = width;
    cursor.height = height;
    const ctx = cursor.getContext("2d")!;
    ctx.clearRect(0, 0, width, height);
    if (tool === "rectangle") {
      const rect = activeRectRef.current;
      if (!rect) return;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(
        Math.min(rect.start.x, rect.end.x) + 0.5,
        Math.min(rect.start.y, rect.end.y) + 0.5,
        Math.abs(rect.end.x - rect.start.x),
        Math.abs(rect.end.y - rect.start.y),
      );
      ctx.setLineDash([]);
      return;
    }
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1;
    const r = Math.max(1, brushSize / 2);
    ctx.beginPath();
    if (brushShape === "square") ctx.rect(point.x - r, point.y - r, brushSize, brushSize);
    else ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const point = sourcePoint(e);
    if (tool === "rectangle") {
      activeRectRef.current = { start: point, end: point };
      drawCursor(point);
      return;
    }
    if (tool === "fill") {
      const ctx = dataCanvasRef.current!.getContext("2d")!;
      ctx.save();
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      pushSnapshot();
      return;
    }
    const ctx = dataCanvasRef.current!.getContext("2d")!;
    stamp(ctx, point.x, point.y, tool === "erase");
    (e.currentTarget as HTMLCanvasElement).dataset.lastX = String(point.x);
    (e.currentTarget as HTMLCanvasElement).dataset.lastY = String(point.y);
    drawCursor(point);
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const point = sourcePoint(e);
    if (drawingRef.current) {
      if (activeRectRef.current) {
        activeRectRef.current.end = point;
      } else if (tool === "brush" || tool === "erase") {
        const el = e.currentTarget as HTMLCanvasElement;
        const last = {
          x: Number(el.dataset.lastX ?? point.x),
          y: Number(el.dataset.lastY ?? point.y),
        };
        strokeSegment(dataCanvasRef.current!.getContext("2d")!, last, point, tool === "erase");
        el.dataset.lastX = String(point.x);
        el.dataset.lastY = String(point.y);
        setHistoryVersion((v) => v + 1);
      }
    }
    drawCursor(point);
  }

  function onPointerUp() {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (activeRectRef.current) {
      const rect = activeRectRef.current;
      activeRectRef.current = null;
      const ctx = dataCanvasRef.current!.getContext("2d")!;
      ctx.save();
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#fff";
      ctx.fillRect(
        Math.min(rect.start.x, rect.end.x),
        Math.min(rect.start.y, rect.end.y),
        Math.max(1, Math.abs(rect.end.x - rect.start.x)),
        Math.max(1, Math.abs(rect.end.y - rect.start.y)),
      );
      ctx.restore();
      pushSnapshot();
      return;
    }
    if (tool === "brush" || tool === "erase") pushSnapshot();
  }

  function exportMask(): string {
    const data = dataCanvasRef.current!.getContext("2d")!.getImageData(0, 0, width, height).data;
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d")!;
    const image = ctx.createImageData(width, height);
    for (let i = 0; i < data.length; i += 4) {
      const v = data[i + 3] > 20 ? 255 : 0;
      image.data[i] = v;
      image.data[i + 1] = v;
      image.data[i + 2] = v;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return out.toDataURL("image/png").split(",")[1];
  }

  const canUndo = historyIndexRef.current > 1;
  const canRedo = historyIndexRef.current < historyRef.current.length;

  if (!open) return null;

  return (
    <ModalShell title="인페인트 마스크 — 칠한 부분을 다시 그린다" onClose={onCancel}>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        흰색으로 칠한 부분만 다시 그린다. 단축키: B 브러시 · E 지우개 · R 사각형 · [ ] 크기 ·
        Ctrl+Z 되돌리기 · Ctrl+Shift+Z 다시 실행 · Esc 취소.
      </p>
      <div style={{ position: "relative", width: "100%", maxHeight: "56vh", overflow: "auto" }}>
        <div style={{ position: "relative", width: "100%" }}>
          <img
            src={`data:image/png;base64,${imageBase64}`}
            alt=""
            draggable={false}
            style={{ display: "block", width: "100%", userSelect: "none" }}
          />
          <canvas
            ref={dataCanvasRef}
            width={width}
            height={height}
            style={{ display: "none" }}
          />
          <canvas
            ref={viewCanvasRef}
            width={width}
            height={height}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              pointerEvents: "none",
              imageRendering: "pixelated",
            }}
          />
          <canvas
            ref={cursorCanvasRef}
            width={width}
            height={height}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => {
              const c = cursorCanvasRef.current;
              if (c && !drawingRef.current)
                c.getContext("2d")?.clearRect(0, 0, width, height);
            }}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              touchAction: "none",
              cursor: tool === "rectangle" ? "crosshair" : "none",
            }}
          />
        </div>
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 6,
          marginTop: 10,
          fontSize: 12,
        }}
      >
        <button
          onClick={() => setTool("brush")}
          style={tool === "brush" ? { fontWeight: 700 } : undefined}
        >
          브러시 (B)
        </button>
        <button
          onClick={() => setTool("erase")}
          style={tool === "erase" ? { fontWeight: 700 } : undefined}
        >
          지우개 (E)
        </button>
        <button
          onClick={() => {
            const ctx = dataCanvasRef.current!.getContext("2d")!;
            ctx.save();
            ctx.globalCompositeOperation = "source-over";
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, width, height);
            ctx.restore();
            pushSnapshot();
          }}
        >
          전체 채우기
        </button>
        <button
          onClick={() => setTool("rectangle")}
          style={tool === "rectangle" ? { fontWeight: 700 } : undefined}
        >
          사각형 (R)
        </button>
        <button
          onClick={() => {
            const ctx = dataCanvasRef.current!.getContext("2d")!;
            ctx.clearRect(0, 0, width, height);
            pushSnapshot();
          }}
        >
          마스크 지우기
        </button>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            onClick={() =>
              setBrushShape((s) => (s === "round" ? "square" : "round"))
            }
            title="브러시 모양 바꾸기"
          >
            {brushShape === "round" ? "●" : "■"}
          </button>
          <span>{brushSize}px</span>
          <input
            type="range"
            min={2}
            max={Math.min(512, Math.max(width, height))}
            step={2}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            style={{ width: 110 }}
          />
        </span>
        <span style={{ flex: 1 }} />
        <button onClick={undo} disabled={!canUndo}>
          되돌리기
        </button>
        <button onClick={redo} disabled={!canRedo}>
          다시 실행
        </button>
        <button onClick={onCancel}>취소</button>
        <button
          onClick={() => onConfirm(exportMask())}
          style={{ fontWeight: 700 }}
        >
          적용
        </button>
      </div>
    </ModalShell>
  );
}
