// 모자이크 편집 페이지 (디렉터 로컬 툴, NAIS2 이식):
// nais3-personal의 mosaic-editor.tsx와 동일.
// 원본은 <img>로 깔고, 캔버스는 모자이크 셀만 얹는 투명 오버레이 (마스크 에디터와 동일 구조).
// 붓이 지나간 영역을 칸 크기 그리드에 스냅해 원본 ImageData의 셀 평균색으로 채운다
// — 색을 항상 원본에서 샘플링하므로 같은 곳을 반복해 칠해도 뭉개지지 않는다.
// 적용 시 원본 + 오버레이를 오프스크린에서 합성해 반환한다.

import { useEffect, useRef, useState } from "react";
import {
  autoCensorAvailable,
  bitmapFromBase64,
  detectCensors,
  loadCensorLabels,
  loadCensorThresholdPercent,
  mosaicBox,
  saveCensorLabels,
  saveCensorThresholdPercent,
} from "../lib/autoCensor";
import { composeCensor } from "../lib/censorReview";
import { AutoCensorOptions } from "./AutoCensorOptions";
import {
  ToolPage,
  ToolPageActions,
  ToolPageSection,
  ToolPageSliderRow,
  ToolPageStage,
  type LocalEditorProps,
} from "./ToolPage";

/** 최소 붓 크기 — 얼굴/눈처럼 좁은 영역을 정밀하게 가릴 수 있게 (표시 픽셀 기준) */
const BRUSH_MIN = 3;
const BRUSH_MAX = 150;
const CELL_MIN = 5;
const CELL_MAX = 30;

/** base64 PNG를 원본 해상도의 ImageData로 해독한다 (메인 스레드). */
function decodeImageData(base64: string, width: number, height: number): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, width, height);
      resolve(ctx.getImageData(0, 0, width, height));
    };
    img.onerror = () => reject(new Error("이미지를 읽지 못했다."));
    img.src = `data:image/png;base64,${base64}`;
  });
}

export function MosaicEditorPage({
  ready,
  imageBase64,
  width,
  height,
  onConfirm,
  onCancel,
  autoCensor = false,
  onSaveFile,
}: LocalEditorProps & {
  /** 열자마자 자동 검열을 한 번 돌린다 (디렉터의 "자동 검열") */
  autoCensor?: boolean;
  onSaveFile?: (resultBase64: string, fileName: string) => void;
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [original, setOriginal] = useState<ImageData | null>(null);
  const doneCells = useRef(new Set<string>()); // 현재 칸 그리드에서 이미 칠한 셀
  const [cell, setCell] = useState(10);
  // 인페인트 마스크와 동일한 기본 붓 크기 — 화면에 보이는 크기(표시 픽셀) 기준 반경
  const [brush, setBrush] = useState(28);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null); // 붓 윤곽 (표시 픽셀)
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [labels, setLabels] = useState(() => loadCensorLabels());
  const [thresholdPercent, setThresholdPercent] = useState(() => loadCensorThresholdPercent());
  const [censoring, setCensoring] = useState<"model" | "detect" | null>(null);
  const [censorResult, setCensorResult] = useState<string | null>(null);
  const autoRan = useRef(false);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void decodeImageData(imageBase64, width, height)
      .then((data) => {
        if (alive) setOriginal(data);
      })
      .catch(() => {
        if (alive) setOriginal(null);
      });
    return () => {
      alive = false;
    };
  }, [ready, imageBase64, width, height]);

  function changeLabels(next: typeof labels): void {
    setLabels(next);
    saveCensorLabels(next);
  }

  function changeThreshold(next: number): void {
    setThresholdPercent(next);
    saveCensorThresholdPercent(next);
  }

  /** 자동 검열 — 찾은 곳을 지금 칸 크기로 오버레이에 모자이크한다 (붓으로 더 칠하거나 초기화 가능) */
  async function runAutoCensor(): Promise<void> {
    const canvas = canvasRef.current;
    if (!original || !canvas || censoring) return;
    if (labels.length === 0) {
      setCensorResult("검열 항목을 하나 이상 골라 주세요.");
      return;
    }
    setCensoring("detect");
    setCensorResult(null);
    try {
      const bitmap = await bitmapFromBase64(imageBase64);
      const { detections, skipped } = await detectCensors(bitmap, {
        labels,
        threshold: thresholdPercent / 100,
        onStatus: setCensoring,
      });
      bitmap.close();
      const ctx = canvas.getContext("2d")!;
      for (const detection of detections)
        mosaicBox(ctx, original, detection.box, cell, doneCells.current);
      setCensorResult(
        [
          detections.length > 0
            ? `${detections.length}곳을 찾았다.`
            : "가릴 곳을 찾지 못했다.",
          skipped.length > 0 ? "항문·고환 모델이 없어 건너뛴 항목이 있다." : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (error) {
      setCensorResult(error instanceof Error ? error.message : String(error));
    } finally {
      setCensoring(null);
    }
  }

  // 디렉터의 "자동 검열"로 열었으면 원본을 다 읽은 뒤 한 번 돌린다
  useEffect(() => {
    if (!autoCensor || !original || autoRan.current) return;
    autoRan.current = true;
    void runAutoCensor();
    // runAutoCensor는 매 렌더 새로 만들어지지만 한 번만 돌리면 된다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCensor, original]);

  /** 붓 중심 사각 영역을 그리드에 스냅해 셀별로 원본 평균색 fillRect */
  function mosaicAt(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    if (!original) return;
    const { data } = original;
    const x0 = Math.max(0, Math.floor((cx - r) / cell) * cell);
    const y0 = Math.max(0, Math.floor((cy - r) / cell) * cell);
    for (let py = y0; py < Math.min(cy + r, height); py += cell) {
      for (let px = x0; px < Math.min(cx + r, width); px += cell) {
        const key = `${px},${py}`;
        if (doneCells.current.has(key)) continue;
        doneCells.current.add(key);
        // 셀 평균색 (NAIS2는 좌상단 1픽셀 샘플 — 평균으로 개선)
        let rs = 0;
        let gs = 0;
        let bs = 0;
        let as = 0;
        let n = 0;
        const yEnd = Math.min(py + cell, height);
        const xEnd = Math.min(px + cell, width);
        for (let y = py; y < yEnd; y++) {
          for (let x = px; x < xEnd; x++) {
            const i = (y * width + x) * 4;
            // 색은 불투명도만큼 — 투명 배경의 (0,0,0) 픽셀이 섞여 테두리가 검게 되지 않게
            const alpha = data[i + 3];
            rs += data[i] * alpha;
            gs += data[i + 1] * alpha;
            bs += data[i + 2] * alpha;
            as += alpha;
            n++;
          }
        }
        // 투명 영역은 덮어쓰기 위해 지우고 다시 채움 (fillRect는 알파 블렌딩이라)
        ctx.clearRect(px, py, xEnd - px, yEnd - py);
        if (as === 0) continue; // 완전히 투명한 칸은 투명하게
        ctx.fillStyle = `rgba(${Math.round(rs / as)}, ${Math.round(gs / as)}, ${Math.round(bs / as)}, ${as / n / 255})`;
        ctx.fillRect(px, py, xEnd - px, yEnd - py);
      }
    }
  }

  function paint(e: React.PointerEvent<HTMLCanvasElement>): void {
    const rect = e.currentTarget.getBoundingClientRect();
    setHover({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    const canvas = canvasRef.current;
    if (!canvas || !drawing.current || rect.width === 0) return;
    const ctx = canvas.getContext("2d")!;
    // 화면 좌표 → 원본 좌표. 붓 크기도 원본 해상도로 스케일 (화면에서 보이는 크기 유지)
    const scale = width / rect.width;
    const x = (e.clientX - rect.left) * scale;
    const y = (e.clientY - rect.top) * scale;
    const r = brush * scale;
    // 빠르게 드래그해도 빈틈이 없게 이전 점부터 보간
    if (last.current) {
      const dx = x - last.current.x;
      const dy = y - last.current.y;
      const dist = Math.hypot(dx, dy);
      const step = Math.max(cell, r / 2);
      for (let d = step; d < dist; d += step) {
        mosaicAt(ctx, last.current.x + (dx * d) / dist, last.current.y + (dy * d) / dist, r);
      }
    }
    mosaicAt(ctx, x, y, r);
    last.current = { x, y };
  }

  function endStroke(): void {
    drawing.current = false;
    last.current = null;
  }

  function reset(): void {
    canvasRef.current?.getContext("2d")!.clearRect(0, 0, width, height);
    doneCells.current.clear();
  }

  /** 원본 + 모자이크 오버레이를 오프스크린에서 합성 → base64 PNG */
  function exportResult(): string | null {
    if (!original || !canvasRef.current) return null;
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    // 모자이크가 있는 곳은 모자이크 색만 — 투명 배경 외곽의 반투명 칸에서도 원본이 비치지 않게
    const overlay = canvasRef.current.getContext("2d")!.getImageData(0, 0, width, height);
    out
      .getContext("2d")!
      .putImageData(new ImageData(composeCensor(original.data, overlay.data), width, height), 0, 0);
    return out.toDataURL("image/png").split(",")[1];
  }

  return (
    <ToolPage
      title="모자이크"
      description="붓으로 칠한 곳만 모자이크한다. 자동 검열은 ONNX 검출 모델로 가릴 곳을 찾아 칠해 둔다."
      onBack={onCancel}
      stage={
        <ToolPageStage width={width} height={height}>
          {/* 원본·원본 해상도 오버레이는 넘김이 끝난 뒤에 — 큰 이미지는 해독·할당만으로 넘김이 끊긴다 */}
          {ready && (
            <img
              src={`data:image/png;base64,${imageBase64}`}
              style={{ position: "absolute", inset: 0, height: "100%", width: "100%", pointerEvents: "none", userSelect: "none" }}
              decoding="async"
              draggable={false}
              alt=""
            />
          )}
          {/* 모자이크 셀만 얹는 오버레이 — 원본 해상도, CSS로만 맞춰 표시 */}
          <canvas
            ref={canvasRef}
            width={ready ? width : 0}
            height={ready ? height : 0}
            style={{ position: "absolute", inset: 0, height: "100%", width: "100%", cursor: "crosshair", touchAction: "none" }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drawing.current = true;
              last.current = null;
              paint(e);
            }}
            onPointerMove={paint}
            onPointerUp={endStroke}
            onPointerLeave={() => {
              endStroke();
              setHover(null);
            }}
          />
          {hover && (
            <div
              style={{
                position: "absolute",
                pointerEvents: "none",
                borderRadius: 2,
                border: "1px solid rgba(255,255,255,0.8)",
                boxShadow: "0 0 0 1px rgba(0,0,0,0.45)",
                left: hover.x - brush,
                top: hover.y - brush,
                width: brush * 2,
                height: brush * 2,
              }}
            />
          )}
        </ToolPageStage>
      }
      footer={
        <ToolPageActions
          disabled={!original}
          exportResult={exportResult}
          fileName={`mosaic_${width}x${height}.png`}
          downloadTitle="모자이크 결과를 파일로 저장"
          onSaveFile={onSaveFile}
          onApply={onConfirm}
          onCancel={onCancel}
        />
      }
    >
      <ToolPageSection label="모자이크 칸 크기" value={`${cell}px`}>
        <ToolPageSliderRow>
          <input
            type="range"
            aria-label="모자이크 칸 크기"
            min={CELL_MIN}
            max={CELL_MAX}
            step={1}
            value={cell}
            onChange={(e) => {
              setCell(Number(e.target.value));
              doneCells.current.clear(); // 그리드가 바뀌면 셀 추적 초기화
            }}
            style={{ width: "100%" }}
          />
        </ToolPageSliderRow>
      </ToolPageSection>

      <ToolPageSection label="붓 크기" value={`${brush}px`}>
        <ToolPageSliderRow>
          <input
            type="range"
            aria-label="붓 크기"
            min={BRUSH_MIN}
            max={BRUSH_MAX}
            step={1}
            value={brush}
            onChange={(e) => setBrush(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </ToolPageSliderRow>
      </ToolPageSection>

      {autoCensorAvailable() && (
        <ToolPageSection label="자동 검열">
          <AutoCensorOptions
            labels={labels}
            onLabelsChange={changeLabels}
            thresholdPercent={thresholdPercent}
            onThresholdChange={changeThreshold}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "4px 10px 0" }}>
            <button
              onClick={() => void runAutoCensor()}
              disabled={!original || censoring !== null}
              style={{ padding: "6px 10px", cursor: !original || censoring !== null ? "default" : "pointer" }}
            >
              {censoring === "model"
                ? "모델 받는 중…"
                : censoring === "detect"
                  ? "검출 중…"
                  : "자동 검열 실행"}
            </button>
            {censorResult && <span style={{ fontSize: 11, color: "var(--nai-muted)" }}>{censorResult}</span>}
          </div>
        </ToolPageSection>
      )}

      <button onClick={reset} style={{ justifyContent: "flex-start", padding: "6px 10px", cursor: "pointer" }}>
        초기화
      </button>
    </ToolPage>
  );
}
