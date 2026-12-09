// i2i/인페인트 소스 배너 — nais3 source-banner.tsx와 동일.
// 제목바 + 큰 이미지(꽉 차게) + 파라미터. 마스크가 있으면 칠한 부분만 빨갛게 표시한다.
// i2i·인페인트 모두 Strength/Noise를 쓴다 (기본값: i2i 0.7, 인페인트 1.0 / Noise 0).

import type { NaiSourceImage } from "../lib/naiRefs";

function ParamRow({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  onChange: (value: number) => void;
}) {
  const step = 0.01;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 56, flexShrink: 0, fontSize: 12, color: "var(--nai-muted)" }}>{label}</span>
      <button
        onClick={() => onChange(Math.max(min, Math.round((value - step) * 100) / 100))}
        style={{ width: 20, height: 20, padding: 0, cursor: "pointer" }}
      >
        −
      </button>
      <input
        type="range"
        min={min}
        max={1}
        step={step}
        value={value}
        onChange={(e) => onChange(Math.round(Number(e.target.value) * 100) / 100)}
        style={{ flex: 1 }}
      />
      <button
        onClick={() => onChange(Math.min(1, Math.round((value + step) * 100) / 100))}
        style={{ width: 20, height: 20, padding: 0, cursor: "pointer" }}
      >
        +
      </button>
      <span
        style={{ width: 32, textAlign: "right", fontFamily: "monospace", fontSize: 12 }}
      >
        {value.toFixed(2)}
      </span>
    </div>
  );
}

export function NaiSourceBanner({
  source,
  strength,
  noise,
  onStrengthChange,
  onNoiseChange,
  onEditMask,
  onClear,
}: {
  source: NaiSourceImage;
  strength: number;
  noise: number;
  onStrengthChange: (v: number) => void;
  onNoiseChange: (v: number) => void;
  onEditMask: () => void;
  onClear: () => void;
}) {
  const isInpaint = Boolean(source.maskBase64);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        border: "1px solid #ccc",
        borderRadius: 6,
        background: "var(--nai-surface)",
        height: 340,
        marginBottom: 8,
      }}
    >
      {/* 제목바 */}
      <div
        style={{
          display: "flex",
          height: 36,
          flexShrink: 0,
          alignItems: "center",
          gap: 8,
          borderBottom: "1px solid #ddd",
          background: "var(--nai-surface)",
          padding: "0 10px",
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 600 }}>
          {isInpaint ? "인페인트 모드" : "img2img 모드"}
        </span>
        <span style={{ flex: 1 }} />
        {/* 마스크 재편집 (X 왼쪽). 기존에 칠한 영역을 그대로 불러와 다듬는다 */}
        <button
          onClick={onEditMask}
          title={isInpaint ? "마스크 다시 그리기" : "마스크를 그리면 인페인트로 바뀐다"}
          style={{ border: "none", background: "none", cursor: "pointer", fontSize: 14 }}
        >
          ✎
        </button>
        <button
          onClick={onClear}
          title="원본 이미지 지우기"
          style={{ border: "none", background: "none", cursor: "pointer", fontSize: 14 }}
        >
          ✕
        </button>
      </div>

      {/* 이미지 — 전체가 보이게, 남는 여백은 회색 배경 */}
      <div style={{ position: "relative", flex: 1, minHeight: 0, background: "var(--nai-surface-2)" }}>
        <img
          src={`data:image/png;base64,${source.imageBase64}`}
          alt=""
          draggable={false}
          style={{ width: "100%", height: "100%", objectFit: "contain" }}
        />
        {isInpaint && source.maskBase64 && (
          // 마스크(흰=칠한 영역)를 luminance 마스크로 써서 칠한 부분만 빨갛게 표시
          <div
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
              backgroundColor: "rgba(229, 76, 73, 0.55)",
              maskImage: `url(data:image/png;base64,${source.maskBase64})`,
              maskSize: "contain",
              maskRepeat: "no-repeat",
              maskPosition: "center",
              maskMode: "luminance",
              WebkitMaskImage: `url(data:image/png;base64,${source.maskBase64})`,
              WebkitMaskSize: "contain",
              WebkitMaskRepeat: "no-repeat",
              WebkitMaskPosition: "center",
            } as React.CSSProperties}
          />
        )}
      </div>

      {/* 파라미터 */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          background: "var(--nai-surface)",
          padding: "8px 10px",
        }}
      >
        <ParamRow label="Strength" value={strength} min={0.01} onChange={onStrengthChange} />
        <ParamRow label="Noise" value={noise} min={0} onChange={onNoiseChange} />
      </div>
    </div>
  );
}
