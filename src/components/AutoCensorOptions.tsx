// 자동 검열 옵션 — 검열 항목 체크 목록 + 민감도 + 모델 받기/올리기.
// nais3-personal의 auto-censor-options.tsx와 동일.
//
// 모델 제공 방식 (이 앱은 백엔드가 없어 nais3의 Worker 방식과 다르다):
// - 기본 모델(censor_detect_v1.0_s): Hugging Face URL로 받거나 .onnx 파일을 직접 올린다.
// - 항문·고환 모델(ntd11): .onnx 파일을 직접 올려야 한다 (라이선스).
//   .pt는 이 앱에 변환기가 없어 받지 않는다.
// 받은 모델은 이 브라우저의 IndexedDB에만 저장한다.

import { useEffect, useRef, useState } from "react";
import {
  BASE_MODEL_DEFAULT_URL,
  BASE_MODEL_FILE,
  CENSOR_LABELS,
  NTD11_MODEL_FILE,
  deleteModel,
  fetchModelFromUrl,
  modelStatus,
  uploadModelFile,
  type CensorLabel,
  type ModelStatus,
} from "../lib/autoCensor";

/** 검열 항목 체크 목록 + 민감도 + 항문·고환 모델 올리기 */
export function AutoCensorOptions({
  labels,
  onLabelsChange,
  thresholdPercent,
  onThresholdChange,
}: {
  labels: CensorLabel[];
  onLabelsChange: (labels: CensorLabel[]) => void;
  thresholdPercent: number;
  onThresholdChange: (value: number) => void;
}): React.JSX.Element {
  const [baseStatus, setBaseStatus] = useState<ModelStatus | null>(null);
  const [ntd11, setNtd11] = useState<ModelStatus | null>(null);
  const [baseUrl, setBaseUrl] = useState(BASE_MODEL_DEFAULT_URL);
  const [busy, setBusy] = useState<"base-url" | "base-file" | "ntd11-file" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const baseFileRef = useRef<HTMLInputElement>(null);
  const ntd11FileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    void modelStatus("base").then((next) => {
      if (alive) setBaseStatus(next);
    });
    void modelStatus("ntd11").then((next) => {
      if (alive) setNtd11(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  function toggle(id: CensorLabel, on: boolean): void {
    onLabelsChange(
      on ? [...labels.filter((label) => label !== id), id] : labels.filter((label) => label !== id),
    );
  }

  async function runUpload(kind: "base-file" | "ntd11-file", file: File): Promise<void> {
    setBusy(kind);
    setError(null);
    try {
      const next = await uploadModelFile(kind === "base-file" ? "base" : "ntd11", file);
      if (kind === "base-file") setBaseStatus(next);
      else setNtd11(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function runBaseUrl(): Promise<void> {
    setBusy("base-url");
    setError(null);
    try {
      setBaseStatus(await fetchModelFromUrl("base", baseUrl));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function removeModel(kind: "base" | "ntd11"): Promise<void> {
    setError(null);
    try {
      await deleteModel(kind);
      if (kind === "base") setBaseStatus("missing");
      else setNtd11("missing");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "0 10px" }}>
        {CENSOR_LABELS.map((item) => {
          const needsModel = item.model === "ntd11" && ntd11 !== "ready";
          return (
            <label key={item.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
              <input
                type="checkbox"
                checked={labels.includes(item.id)}
                onChange={(e) => toggle(item.id, e.target.checked)}
                style={{ width: 16, height: 16 }}
              />
              <span style={needsModel ? { color: "var(--nai-faint)" } : undefined}>{item.label}</span>
              {needsModel && ntd11 !== null && (
                <span style={{ fontSize: 10.5, color: "var(--nai-faint)" }}>모델 필요</span>
              )}
            </label>
          );
        })}
      </div>

      {/* 기본 모델 */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          margin: "0 10px",
          borderRadius: 8,
          border: "1px solid #ddd",
          background: "var(--nai-paper)",
          padding: 8,
          fontSize: 11,
          lineHeight: 1.5,
          color: "var(--nai-muted)",
        }}
      >
        <span>
          기본 검열 모델 ({BASE_MODEL_FILE}) —{" "}
          {baseStatus === "ready" ? "저장됨" : baseStatus === "missing" ? "없음" : "확인 중…"}
        </span>
        {baseStatus !== "ready" && (
          <>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="모델 URL"
              style={{ width: "100%", padding: 4, fontSize: 11, boxSizing: "border-box" }}
            />
            <div style={{ display: "flex", gap: 4 }}>
              <button
                onClick={() => void runBaseUrl()}
                disabled={busy !== null}
                style={{ padding: "4px 8px", fontSize: 11.5, cursor: busy !== null ? "default" : "pointer" }}
              >
                {busy === "base-url" ? "받는 중…" : "URL로 받기"}
              </button>
              <button
                onClick={() => baseFileRef.current?.click()}
                disabled={busy !== null}
                style={{ padding: "4px 8px", fontSize: 11.5, cursor: busy !== null ? "default" : "pointer" }}
              >
                {busy === "base-file" ? "올리는 중…" : "파일 올리기"}
              </button>
            </div>
            <input
              ref={baseFileRef}
              type="file"
              accept=".onnx"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void runUpload("base-file", file);
              }}
            />
            <span>기본 URL은 Hugging Face deepghs/anime_censor_detection (MIT, 약 45MB)이다.</span>
          </>
        )}
        {baseStatus === "ready" && (
          <button
            onClick={() => void removeModel("base")}
            style={{ alignSelf: "flex-start", padding: "4px 8px", fontSize: 11.5, cursor: "pointer" }}
          >
            모델 지우기
          </button>
        )}
      </div>

      {/* 항문·고환 모델 */}
      {ntd11 !== null && ntd11 !== "ready" && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            margin: "0 10px",
            borderRadius: 8,
            border: "1px solid #ddd",
            background: "var(--nai-paper)",
            padding: 8,
            fontSize: 11,
            lineHeight: 1.5,
            color: "var(--nai-muted)",
          }}
        >
          <span>
            항문·고환 검출 모델 ({NTD11_MODEL_FILE})이 없어 항문·고환은 검출하지 않는다.
            .onnx 파일을 직접 올려야 한다 (라이선스).
          </span>
          <input
            ref={ntd11FileRef}
            type="file"
            accept=".onnx"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void runUpload("ntd11-file", file);
            }}
          />
          <button
            onClick={() => ntd11FileRef.current?.click()}
            disabled={busy !== null}
            style={{ alignSelf: "flex-start", padding: "4px 8px", fontSize: 11.5, cursor: busy !== null ? "default" : "pointer" }}
          >
            {busy === "ntd11-file" ? "올리는 중…" : "모델 파일 올리기 (.onnx)"}
          </button>
        </div>
      )}
      {ntd11 === "ready" && (
        <div style={{ margin: "0 10px", fontSize: 11, color: "var(--nai-muted)" }}>
          항문·고환 검출 모델 저장됨{" "}
          <button
            onClick={() => void removeModel("ntd11")}
            style={{ padding: "2px 6px", fontSize: 11, cursor: "pointer" }}
          >
            지우기
          </button>
        </div>
      )}

      {error && <span style={{ margin: "0 10px", fontSize: 11, color: "var(--nai-danger-ink)" }}>{error}</span>}

      <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "0 10px", paddingTop: 4 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11, color: "var(--nai-muted)" }}>
          <span>민감도</span>
          <span style={{ fontFamily: "monospace" }}>{(thresholdPercent / 100).toFixed(2)}</span>
        </div>
        <input
          type="range"
          aria-label="민감도"
          min={10}
          max={90}
          step={5}
          value={thresholdPercent}
          onChange={(e) => onThresholdChange(Number(e.target.value))}
          style={{ width: "100%" }}
        />
        <span style={{ fontSize: 10.5, color: "var(--nai-faint)" }}>낮을수록 더 많이 잡는다 (기본 0.50).</span>
      </div>
    </div>
  );
}
