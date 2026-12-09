// 도트화 편집 페이지 (디렉터 로컬 툴): 이미지 전체를 픽셀 아트로 변환.
// nais3-personal의 pixelate-editor.tsx와 동일.
// 미리보기는 도트 1개 = 1픽셀인 작은 결과(원본 해독부터 계산)를 캔버스에 그리고 CSS(pixelated)로만 키운다
// — 슬라이더를 움직일 때마다 원본 해상도로 확대하지 않아 가볍다. 저장은 그 결과를 그대로 키워 쓴다.
// (nais3는 워커에서 계산하지만, 이 앱은 메인 스레드에서 계산한다 — 도트화 계산은 축소된 작은 이미지에서만 돈다.)

import { useEffect, useMemo, useRef, useState } from "react";
import {
  customToneRamp,
  PIXELATE_COLOR_STEPS,
  PIXELATE_DOT_MAX,
  PIXELATE_DOT_MIN,
  PIXELATE_TONE_PRESETS,
  pixelateSmall,
  upscaleNearest,
  type PixelBuffer,
  type PixelateTone,
  type PixelateTonePreset,
} from "../lib/pixelate";
import {
  ToolPage,
  ToolPageActions,
  ToolPageInfo,
  ToolPageSection,
  ToolPageSliderRow,
  ToolPageStage,
  ToolPageToggle,
  type LocalEditorProps,
} from "./ToolPage";

type ToneChoice = "none" | PixelateTonePreset | "custom";
const TONE_CHOICES: ToneChoice[] = [
  "none",
  ...(Object.keys(PIXELATE_TONE_PRESETS) as PixelateTonePreset[]),
  "custom",
];
// 원본 버튼의 띠 — 색을 바꾸지 않는다는 뜻으로 여러 색을 그대로 늘어놓는다
const ORIGINAL_SWATCH = "linear-gradient(90deg, #e5484d, #f5a524, #46a758, #3e7bfa, #8e4ec6)";

const TONE_LABEL: Record<ToneChoice, string> = {
  none: "원본 색",
  mono: "흑백",
  sepia: "세피아",
  warm: "따뜻하게",
  cool: "차갑게",
  gameboy: "게임보이",
  dusk: "황혼",
  custom: "직접 고르기",
};

/** 버튼에 보이는 색 띠 — 실제로 칠할 띠와 같은 색 */
function toneSwatch(choice: ToneChoice, color: string): string {
  if (choice === "none") return ORIGINAL_SWATCH;
  const ramp = choice === "custom" ? customToneRamp(color) : PIXELATE_TONE_PRESETS[choice];
  return `linear-gradient(90deg, ${ramp.join(", ")})`;
}

/** ImageData → base64 PNG (data URL 접두어 제외) */
function imageDataToBase64(data: ImageData): string {
  const canvas = document.createElement("canvas");
  canvas.width = data.width;
  canvas.height = data.height;
  canvas.getContext("2d")!.putImageData(data, 0, 0);
  return canvas.toDataURL("image/png").split(",")[1];
}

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

interface Preview {
  small: PixelBuffer;
  optsKey: string;
}

export function PixelateEditorPage({
  ready,
  imageBase64,
  width,
  height,
  onConfirm,
  onCancel,
  onSaveFile,
}: LocalEditorProps & {
  onSaveFile?: (resultBase64: string, fileName: string) => void;
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<ImageData | null>(null);
  const [dot, setDot] = useState(8);
  const [colors, setColors] = useState(16);
  const [dither, setDither] = useState(false);
  const [keepSize, setKeepSize] = useState(true);
  const [toneChoice, setToneChoice] = useState<ToneChoice>("none");
  const [toneColor, setToneColor] = useState("#d0488f");
  const [toneStrength, setToneStrength] = useState(100);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [computing, setComputing] = useState(false);
  const [failed, setFailed] = useState(false);

  const tone = useMemo<PixelateTone | null>(() => {
    if (toneChoice === "none" || toneStrength === 0) return null;
    const ramp =
      toneChoice === "custom" ? customToneRamp(toneColor) : PIXELATE_TONE_PRESETS[toneChoice];
    return { ramp, strength: toneStrength / 100 };
  }, [toneChoice, toneColor, toneStrength]);

  const optsKey = `${dot}/${colors}/${dither ? 1 : 0}/${tone ? `${tone.ramp.join(",")}@${tone.strength}` : ""}`;
  const fresh = preview != null && preview.optsKey === optsKey;

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void decodeImageData(imageBase64, width, height)
      .then((data) => {
        if (alive) setSource(data);
      })
      .catch(() => {
        if (alive) setSource(null);
      });
    return () => {
      alive = false;
    };
  }, [ready, imageBase64, width, height]);

  // 옵션이 바뀌면 다시 계산 — 렌더를 막지 않게 다음 틱에 계산한다.
  useEffect(() => {
    if (!source) return;
    setComputing(true);
    setFailed(false);
    const timer = setTimeout(() => {
      try {
        const small = pixelateSmall(
          { data: source.data, width: source.width, height: source.height },
          { dot, colors, dither, tone },
        );
        setPreview({ small, optsKey });
      } catch {
        setFailed(true);
      } finally {
        setComputing(false);
      }
    }, 0);
    return () => clearTimeout(timer);
    // optsKey는 dot/colors/dither/tone을 묶은 값이다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, optsKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !preview) return;
    const { small } = preview;
    canvas.width = small.width;
    canvas.height = small.height;
    canvas
      .getContext("2d")!
      .putImageData(new ImageData(small.data, small.width, small.height), 0, 0);
  }, [preview]);

  /** 미리보기 결과를 그대로 저장 — 다시 계산하지 않는다 (옵션을 바꾼 뒤 계산이 끝나기 전엔 null) */
  function exportResult(): string | null {
    if (!preview || !fresh) return null;
    const { small } = preview;
    const out = keepSize ? upscaleNearest(small, dot, width, height) : small;
    return imageDataToBase64(new ImageData(out.data, out.width, out.height));
  }

  const outW = keepSize ? width : Math.ceil(width / dot);
  const outH = keepSize ? height : Math.ceil(height / dot);
  // 원본 크기 유지는 가장자리 칸이 잘린 채 저장된다 (65px·도트 32 → 32·32·1).
  // 미리보기도 칸을 도트 크기 그대로 깔고 원본 크기 밖은 잘라 저장 결과와 같은 배치로 보여 준다
  const covered =
    preview && keepSize
      ? {
          width: `${((preview.small.width * dot) / Math.max(1, width)) * 100}%`,
          height: `${((preview.small.height * dot) / Math.max(1, height)) * 100}%`,
        }
      : { width: "100%", height: "100%" };

  return (
    <ToolPage
      title="픽셀 아트"
      description="이미지 전체를 픽셀 아트로 바꾼다. 도트 크기·색 수·디더링·톤을 고른다."
      onBack={onCancel}
      stage={
        <ToolPageStage width={keepSize ? width : outW} height={keepSize ? height : outH}>
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="픽셀 아트 미리보기"
            style={{ position: "absolute", left: 0, top: 0, ...covered, imageRendering: "pixelated" }}
          />
          {ready && failed && (
            <div
              role="alert"
              style={{
                position: "absolute",
                left: "50%",
                top: "50%",
                maxWidth: "80%",
                transform: "translate(-50%, -50%)",
                borderRadius: 8,
                background: "rgba(0,0,0,0.6)",
                padding: "10px 16px",
                textAlign: "center",
                fontSize: 15,
                fontWeight: 600,
                color: "#fff",
                boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
              }}
            >
              픽셀 아트 계산에 실패했다.
            </div>
          )}
          {ready && computing && !failed && (
            <div
              role="status"
              aria-label="픽셀 아트 계산 중"
              style={{
                position: "absolute",
                left: "50%",
                top: "50%",
                display: "flex",
                transform: "translate(-50%, -50%)",
                alignItems: "center",
                gap: 8,
                whiteSpace: "nowrap",
                borderRadius: 8,
                background: "rgba(0,0,0,0.6)",
                padding: "10px 16px",
                fontSize: 15,
                fontWeight: 600,
                color: "#fff",
                boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
              }}
            >
              계산 중…
            </div>
          )}
        </ToolPageStage>
      }
      footer={
        <ToolPageActions
          disabled={!fresh}
          exportResult={exportResult}
          fileName={`pixel_${outW}x${outH}.png`}
          downloadTitle="픽셀 아트 결과를 파일로 저장"
          onSaveFile={onSaveFile}
          onApply={onConfirm}
          onCancel={onCancel}
        />
      }
    >
      <ToolPageSection label="도트 크기" value={`${dot}px`}>
        <ToolPageSliderRow>
          <input
            type="range"
            aria-label="도트 크기"
            min={PIXELATE_DOT_MIN}
            max={PIXELATE_DOT_MAX}
            step={1}
            value={dot}
            onChange={(e) => setDot(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </ToolPageSliderRow>
      </ToolPageSection>

      <ToolPageSection label="색 수" value={String(colors)}>
        <div
          role="group"
          aria-label="색 수"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(4, 1fr)",
            gap: 2,
            borderRadius: 8,
            border: "1px solid #ddd",
            background: "var(--nai-paper)",
            padding: 2,
          }}
        >
          {PIXELATE_COLOR_STEPS.map((step) => (
            <button
              key={step}
              type="button"
              aria-pressed={colors === step}
              onClick={() => setColors(step)}
              style={{
                height: 28,
                borderRadius: 6,
                border: "none",
                background: colors === step ? "var(--nai-accent-soft)" : "transparent",
                color: colors === step ? "var(--nai-accent-ink)" : "var(--nai-muted)",
                fontFamily: "monospace",
                fontSize: 12,
                fontWeight: colors === step ? 600 : 400,
                cursor: "pointer",
              }}
            >
              {step}
            </button>
          ))}
        </div>
        <div style={{ marginTop: 4 }}>
          <ToolPageToggle label="디더링 (점무늬로 중간색 표현)" checked={dither} onCheckedChange={setDither} />
        </div>
      </ToolPageSection>

      <ToolPageSection label="톤" value={toneChoice === "none" ? undefined : `${toneStrength}%`}>
        <div
          role="group"
          aria-label="톤"
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 2,
            borderRadius: 8,
            border: "1px solid #ddd",
            background: "var(--nai-paper)",
            padding: 2,
          }}
        >
          {TONE_CHOICES.map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={toneChoice === choice}
              onClick={() => setToneChoice(choice)}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                borderRadius: 6,
                border: "none",
                background: toneChoice === choice ? "var(--nai-accent-soft)" : "transparent",
                color: toneChoice === choice ? "var(--nai-accent-ink)" : "var(--nai-muted)",
                padding: "8px 4px 6px",
                fontSize: 12.5,
                fontWeight: toneChoice === choice ? 600 : 400,
                cursor: "pointer",
              }}
            >
              <span
                aria-hidden
                style={{
                  height: 12,
                  width: "100%",
                  borderRadius: 2,
                  border: "1px solid rgba(0,0,0,0.1)",
                  backgroundImage: toneSwatch(choice, toneColor),
                }}
              />
              <span style={{ width: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {TONE_LABEL[choice]}
              </span>
            </button>
          ))}
        </div>
        {toneChoice === "custom" && (
          <label
            style={{
              display: "flex",
              height: 32,
              cursor: "pointer",
              alignItems: "center",
              gap: 8,
              borderRadius: 8,
              padding: "0 10px",
              fontSize: 12.5,
            }}
          >
            <span style={{ minWidth: 0, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              톤 색
            </span>
            <span style={{ fontFamily: "monospace", fontSize: 10.5, color: "var(--nai-muted)" }}>{toneColor}</span>
            <input
              type="color"
              value={toneColor}
              onChange={(e) => setToneColor(e.target.value)}
              style={{ height: 24, width: 32, cursor: "pointer", borderRadius: 4, border: "1px solid #ddd", background: "transparent", padding: 0 }}
            />
          </label>
        )}
        {toneChoice !== "none" && (
          <ToolPageSliderRow>
            <input
              type="range"
              aria-label="톤 강도"
              min={0}
              max={100}
              step={5}
              value={toneStrength}
              onChange={(e) => setToneStrength(Number(e.target.value))}
              style={{ width: "100%" }}
            />
          </ToolPageSliderRow>
        )}
      </ToolPageSection>

      <ToolPageSection label="출력">
        <ToolPageToggle label="원본 크기 유지" checked={keepSize} onCheckedChange={setKeepSize} />
        <ToolPageInfo label="출력 크기" value={`${outW}×${outH}`} />
      </ToolPageSection>
    </ToolPage>
  );
}
