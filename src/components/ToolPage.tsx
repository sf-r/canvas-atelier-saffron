// 옆 페이지로 여는 편집 툴의 공통 틀 — nais3-personal의 tool-page.tsx와 동일.
// 왼쪽은 점 격자 작업대, 오른쪽은 디렉터 툴 패널과 같은 폭·헤더의 옵션 패널.
// 새 로컬 편집 툴은 LocalEditorProps를 받는 컴포넌트를 만들고 이 틀에 작업대·옵션·실행 버튼만 채우면 된다.
// (이 앱은 Tailwind가 없어 인라인 스타일로 구현한다.)

import { useEffect } from "react";

/** 디렉터 로컬 편집 툴(옆 페이지)이 공통으로 받는 값 */
export interface LocalEditorProps {
  /** 페이지 넘김이 끝났는지 — 끝나기 전엔 원본 해독 같은 무거운 작업을 미룬다 */
  ready: boolean;
  /** 열 때의 이미지 — 편집 중 스택이 바뀌어도 고정 */
  imageBase64: string;
  width: number;
  height: number;
  onConfirm: (resultBase64: string) => void;
  onCancel: () => void;
}

const PANEL_WIDTH = 320;

export function ToolPage({
  title,
  description,
  stage,
  footer,
  onBack,
  children,
}: {
  title: string;
  description?: string;
  /** 왼쪽 작업대 — 보통 ToolPageStage */
  stage: React.ReactNode;
  /** 옵션 패널 하단 고정 영역 — 보통 ToolPageActions */
  footer?: React.ReactNode;
  onBack: () => void;
  /** 옵션 패널 본문 — 보통 ToolPageSection들 */
  children?: React.ReactNode;
}): React.JSX.Element {
  // Esc로 돌아가기. 다른 곳이 먼저 처리했거나 위에 대화상자가 떠 있으면 그쪽 몫
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]')) return;
      onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        minHeight: 0,
        height: "100%",
        overflowY: "auto",
      }}
    >
      <div style={{ display: "flex", gap: 12, minHeight: 0, flex: 1 }}>
        {stage}

        <div
          style={{
            display: "flex",
            width: PANEL_WIDTH,
            flexShrink: 0,
            flexDirection: "column",
            overflow: "hidden",
            borderRadius: 12,
            border: "1px solid #ddd",
            background: "var(--nai-surface)",
          }}
        >
          <div
            style={{
              display: "flex",
              height: 40,
              flexShrink: 0,
              alignItems: "center",
              gap: 4,
              borderBottom: "1px solid #ddd",
              paddingLeft: 4,
              paddingRight: 12,
            }}
          >
            <button
              onClick={onBack}
              aria-label="뒤로"
              title="뒤로"
              style={{ border: "none", background: "none", cursor: "pointer", fontSize: 16, padding: "4px 8px" }}
            >
              ←
            </button>
            <h2 style={{ margin: 0, marginLeft: 4, fontSize: 13, fontWeight: 600 }}> {title}</h2>
          </div>

          <div
            style={{
              display: "flex",
              flex: 1,
              minHeight: 0,
              flexDirection: "column",
              gap: 16,
              overflowY: "auto",
              padding: 12,
            }}
          >
            {description && (
              <p style={{ margin: 0, padding: "0 2px", fontSize: 12, lineHeight: 1.6, color: "var(--nai-muted)" }}>
                {description}
              </p>
            )}
            {children}
          </div>

          {footer && (
            <div
              style={{
                display: "grid",
                gap: 6,
                flexShrink: 0,
                borderTop: "1px solid #ddd",
                padding: 12,
              }}
            >
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 점 격자 작업대 — 캐릭터 배치 편집기와 같은 모양.
 * children은 이미지 비율을 지키며 작업대에 꽉 맞춘 틀 안에 놓인다 (틀이 relative라 absolute로 겹쳐 쌓으면 된다).
 */
export function ToolPageStage({
  width,
  height,
  children,
}: {
  width: number;
  height: number;
  children: React.ReactNode;
}): React.JSX.Element {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  return (
    <div
      style={{
        display: "flex",
        minWidth: 0,
        flex: 1,
        flexShrink: 0,
        borderRadius: 12,
        border: "1px solid #ddd",
        background: "var(--nai-paper)",
        padding: 16,
        backgroundImage: "radial-gradient(#ddd 1px, transparent 1.5px)",
        backgroundSize: "18px 18px",
        backgroundPosition: "center",
      }}
    >
      <div
        style={{
          display: "flex",
          minWidth: 0,
          minHeight: 0,
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            position: "relative",
            flexShrink: 0,
            overflow: "hidden",
            borderRadius: 6,
            border: "1px solid #ddd",
            background: "var(--nai-surface)",
            boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
            width: `min(100%, calc((100vh - 220px) * ${w / h}))`,
            maxWidth: "100%",
            aspectRatio: `${w} / ${h}`,
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** 옵션 패널 한 묶음 — 제목, 오른쪽에 현재 값 */
export function ToolPageSection({
  label,
  value,
  children,
}: {
  label: string;
  value?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          marginBottom: 4,
          padding: "0 10px",
          fontSize: 11,
          fontWeight: 600,
          color: "var(--nai-muted)",
        }}
      >
        <span style={{ flex: 1 }}>{label}</span>
        {value != null && (
          <span style={{ fontFamily: "monospace", fontSize: 10.5, color: "var(--nai-muted)" }}>{value}</span>
        )}
      </div>
      {children}
    </section>
  );
}

/** 섹션 안 슬라이더 자리 — 섹션 제목과 같은 들여쓰기 */
export function ToolPageSliderRow({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div style={{ padding: "8px 10px" }}>{children}</div>;
}

/** 켜고 끄는 한 줄 — 줄 전체가 눌린다 */
export function ToolPageToggle({
  label,
  title,
  checked,
  onCheckedChange,
}: {
  label: string;
  title?: string;
  checked: boolean;
  onCheckedChange: (on: boolean) => void;
}): React.JSX.Element {
  return (
    <label
      title={title}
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
        {label}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onCheckedChange(e.target.checked)} />
    </label>
  );
}

/** 읽기 전용 한 줄 — 왼쪽 이름, 오른쪽 값 */
export function ToolPageInfo({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div style={{ display: "flex", height: 32, alignItems: "center", gap: 8, padding: "0 10px", fontSize: 12.5 }}>
      <span style={{ minWidth: 0, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--nai-muted)" }}>
        {label}
      </span>
      <span style={{ flexShrink: 0, fontFamily: "monospace", fontSize: 10.5, color: "var(--nai-muted)" }}>{value}</span>
    </div>
  );
}

/**
 * 적용 / 파일로 저장 / 취소. exportResult는 결과 base64 PNG를 만들고, 아직 준비 전이면 null.
 * 파일로 저장은 스택·히스토리를 거치지 않고 페이지를 연 채로 바로 저장한다.
 */
export function ToolPageActions({
  disabled,
  exportResult,
  fileName,
  downloadTitle,
  onSaveFile,
  onApply,
  onCancel,
}: {
  disabled?: boolean;
  exportResult: () => string | null;
  fileName: string;
  downloadTitle?: string;
  /** 파일로 저장 — 없으면 저장 버튼을 표시하지 않는다 */
  onSaveFile?: (resultBase64: string, fileName: string) => void;
  onApply: (resultBase64: string) => void;
  onCancel: () => void;
}): React.JSX.Element {
  return (
    <>
      <button
        onClick={() => {
          const base64 = exportResult();
          if (base64) onApply(base64);
        }}
        disabled={disabled}
        style={{ width: "100%", padding: "10px 16px", fontSize: 14, fontWeight: 600, cursor: disabled ? "default" : "pointer" }}
      >
        적용
      </button>
      <div style={{ display: "grid", gridTemplateColumns: onSaveFile ? "1fr 1fr" : "1fr", gap: 6 }}>
        {onSaveFile && (
          <button
            disabled={disabled}
            title={downloadTitle}
            onClick={() => {
              const base64 = exportResult();
              if (!base64) return;
              onSaveFile(base64, fileName);
            }}
            style={{ padding: "6px 8px", cursor: disabled ? "default" : "pointer" }}
          >
            파일로 저장
          </button>
        )}
        <button onClick={onCancel} style={{ padding: "6px 8px", cursor: "pointer" }}>
          취소
        </button>
      </div>
    </>
  );
}
