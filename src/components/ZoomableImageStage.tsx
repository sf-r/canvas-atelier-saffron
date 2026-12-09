// 줌 가능한 이미지 스테이지 — nais3-personal의 image-viewport.tsx와 동일.
// 휠로 확대/축소, 가운데 버튼·스페이스+드래그로 이동, 더블클릭으로 맞춤.

import { useImageViewport } from "../lib/imageViewport";

export function ZoomControls({
  label,
  onZoomOut,
  onReset,
  onZoomIn,
  className,
}: {
  label: string;
  onZoomOut: () => void;
  onReset: () => void;
  onZoomIn: () => void;
  className?: string;
}): React.JSX.Element {
  return (
    <div
      className={className}
      onDoubleClick={(event) => event.stopPropagation()}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 2,
        borderRadius: 999,
        border: "1px solid #ddd",
        background: "rgba(255,255,255,0.85)",
        padding: 4,
        boxShadow: "0 1px 4px rgba(0,0,0,0.15)",
      }}
    >
      <button
        title="축소"
        onClick={onZoomOut}
        style={{ width: 28, height: 28, borderRadius: "50%", border: "none", background: "none", cursor: "pointer", fontSize: 15 }}
      >
        −
      </button>
      <button
        title="화면에 맞추기"
        onClick={onReset}
        style={{ minWidth: 48, borderRadius: 4, border: "none", background: "none", cursor: "pointer", padding: "0 4px", fontFamily: "monospace", fontSize: 11, color: "var(--nai-muted)" }}
      >
        {label}
      </button>
      <button
        title="확대"
        onClick={onZoomIn}
        style={{ width: 28, height: 28, borderRadius: "50%", border: "none", background: "none", cursor: "pointer", fontSize: 15 }}
      >
        +
      </button>
      <button
        title="화면에 맞추기"
        onClick={onReset}
        style={{ width: 28, height: 28, borderRadius: "50%", border: "none", background: "none", cursor: "pointer", fontSize: 13 }}
      >
        ⤢
      </button>
    </div>
  );
}

export function ZoomableImageStage({
  src,
  width,
  height,
  children,
  className,
}: {
  src: string;
  width: number;
  height: number;
  children?: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  const {
    viewportRef,
    frameStyle,
    zoomLabel,
    zoomIn,
    zoomOut,
    resetView,
    beginPan,
    movePan,
    endPan,
    panning,
  } = useImageViewport(width, height);
  return (
    <div
      ref={viewportRef}
      className={className}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        cursor: panning ? "grabbing" : "default",
      }}
      onPointerDown={beginPan}
      onPointerMove={movePan}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      onDoubleClick={resetView}
    >
      <div style={{ position: "absolute", pointerEvents: "none", willChange: "transform", ...frameStyle }}>
        <img src={src} style={{ height: "100%", width: "100%", userSelect: "none", objectFit: "fill" }} draggable={false} alt="" />
      </div>
      <div style={{ position: "absolute", right: 12, top: 12, zIndex: 20 }}>
        <ZoomControls label={zoomLabel} onZoomOut={zoomOut} onReset={resetView} onZoomIn={zoomIn} />
      </div>
      {children}
    </div>
  );
}
