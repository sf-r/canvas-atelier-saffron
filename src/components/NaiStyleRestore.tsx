// 그림체 복구 — Director 커스텀 도구.
// nais3-personal src/renderer/src/components/style-restore-card.tsx를 이식했다.
// 이미지 여러 장을 드롭하면 각 이미지의 메타데이터 프롬프트만으로 i2i 재생성한다.
// - 앱에 입력된 프롬프트/설정은 건드리지 않는다 (요청만 따로 구성).
// - 변화 강도만 핀포인트로 조정, 노이즈 0.
// - 메타데이터 프롬프트는 이미 퀄리티 태그/UC 프리셋이 병합된 최종본이므로
//   qualityToggle=false, ucPreset=None으로 이중 병합을 막는다.
// - nais3는 Electron main(images:readMetadata·queue:enqueueMany)을 쓰지만,
//   이 팝업은 브라우저에서 PNG 메타데이터를 직접 읽고 NaiPopup의 생성 큐에 넣는다.
// - 메타데이터에 바이브가 있어도 원본 이미지가 없어 인코딩을 복원할 수 없으므로
//   바이브는 복구 요청에 넣지 않는다 (의도한 차이 — 강도만 메타데이터에 남는다).

import { useRef, useState } from "react";
import type { NaiQueueItem } from "../lib/naiQueue";
import {
  fileToBase64,
  fileToBytes,
  imageDimensions,
  metadataFromPngBytes,
  readPngPixelsFromBase64,
  requestFromMetadata,
  type NaiImageMetadata,
  type NaiStyleRestoreRequest,
} from "../lib/naiPngMetadata";

const STYLE_RESTORE_NOISE = 0;
const DEFAULT_STRENGTH = "0.5";

/** 그림체 복구 1장 — NaiPopup의 생성 큐에 넣을 작업. */
export interface NaiStyleRestoreJob {
  key: string;
  fileName: string;
  request: NaiStyleRestoreRequest;
}

interface RestoreItem {
  key: string;
  fileName: string;
  /** 큐에 못 들어간 실패(메타데이터 없음 등)는 queueId 없이 message만 */
  queueId: string | null;
  error?: string;
}

function parseStrength(value: string): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1) return null;
  return n;
}

export default function NaiStyleRestore({
  hasToken,
  queueItems,
  onEnqueue,
}: {
  /** NAI 토큰이 입력돼 있는지 (없으면 복구를 시작하지 않는다). */
  hasToken: boolean;
  /** 생성 큐 현황 — 복구 항목의 진행 상태를 보여준다. */
  queueItems: NaiQueueItem[];
  /**
   * 복구 작업을 생성 큐에 넣는다. 들어간 순서대로 큐 항목을 돌려준다.
   * 생성 중이라 못 넣으면 null을 돌려준다.
   */
  onEnqueue: (jobs: NaiStyleRestoreJob[]) => NaiQueueItem[] | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<RestoreItem[]>([]);
  const [strength, setStrength] = useState(DEFAULT_STRENGTH);
  const [dragOver, setDragOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleFiles(fileList: FileList | File[]): Promise<void> {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) {
      setNotice("이미지 파일을 넣어 주세요.");
      return;
    }
    if (reading) {
      setNotice("읽는 중이다. 잠시만 기다려 주세요.");
      return;
    }
    const parsed = parseStrength(strength);
    if (parsed === null) {
      setNotice("변화 강도는 0~1 사이 숫자로 넣어 주세요.");
      return;
    }
    if (!hasToken) {
      setNotice("NAI 토큰을 먼저 입력해 주세요 (생성 탭에서 저장).");
      return;
    }

    setReading(true);
    setNotice(null);
    const next: RestoreItem[] = [];
    const jobs: NaiStyleRestoreJob[] = [];
    const jobItemIndexes: number[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const key = `${Date.now()}-${i}-${file.name}`;
        try {
          const base64 = await fileToBase64(file);
          const bytes = await fileToBytes(file);
          const meta: NaiImageMetadata | null = await metadataFromPngBytes(bytes, () =>
            readPngPixelsFromBase64(base64),
          );
          if (!meta) throw new Error("메타데이터가 없는 이미지다 (NAI 생성 이미지가 아니다).");
          if (!meta.prompt.trim()) throw new Error("메타데이터에 프롬프트가 없다.");
          const dims = await imageDimensions(base64);
          const request = requestFromMetadata({
            meta,
            imageBase64: base64,
            dimensions: dims,
            strength: parsed,
            noise: STYLE_RESTORE_NOISE,
            useCoords: (meta.characterPrompts ?? []).length > 0,
          });
          next.push({ key, fileName: file.name, queueId: null });
          jobItemIndexes.push(next.length - 1);
          jobs.push({ key, fileName: file.name, request });
        } catch (e) {
          next.push({
            key,
            fileName: file.name,
            queueId: null,
            error: e instanceof Error ? e.message : String(e),
          });
        }
        setItems([...next]);
      }
      if (jobs.length > 0) {
        const created = onEnqueue(jobs);
        if (!created) {
          for (const itemIndex of jobItemIndexes)
            next[itemIndex].error = "지금은 생성 중이다. 끝난 뒤 다시 시도해 주세요.";
        } else {
          jobItemIndexes.forEach((itemIndex, index) => {
            next[itemIndex].queueId = created[index]?.id ?? null;
            if (!created[index]) next[itemIndex].error = "큐에 넣지 못했다.";
          });
        }
        setItems([...next]);
      }
    } finally {
      setReading(false);
    }
    const queued = next.filter((n) => n.queueId).length;
    if (queued > 0) setNotice(`그림체 복구 ${queued}장을 큐에 넣었다.`);
    else if (jobs.length === 0) setNotice("큐에 넣은 이미지가 없다.");
  }

  function statusOf(item: RestoreItem): { label: string; color: string } {
    if (!item.queueId)
      return { label: item.error ?? "실패", color: "var(--nai-danger-ink)" };
    const q = queueItems.find((i) => i.id === item.queueId);
    if (!q) return { label: "대기 중", color: "var(--nai-muted)" };
    switch (q.state) {
      case "pending":
        return { label: "대기 중", color: "var(--nai-muted)" };
      case "generating":
        return { label: "생성 중", color: "var(--nai-accent-ink)" };
      case "done":
        return { label: "완료", color: "var(--nai-success-ink)" };
      case "cancelled":
        return { label: "취소됨", color: "var(--nai-faint)" };
      default:
        return { label: q.error ?? "실패", color: "var(--nai-danger-ink)" };
    }
  }

  return (
    <div
      style={{
        border: "1px solid var(--nai-line)",
        borderRadius: 4,
        background: "var(--nai-surface)",
        padding: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>그림체 복구</span>
        <span style={{ fontSize: 11, color: "var(--nai-muted)" }}>
          메타데이터로 일괄 img2img (Anlas 과금)
        </span>
      </div>
      <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        이미지를 넣으면 각 이미지의 메타데이터 프롬프트만으로 다시 그린다. 앱에 입력된
        프롬프트·설정은 건드리지 않는다.
      </p>

      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer.types.includes("Files")) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          void handleFiles(e.dataTransfer.files);
        }}
        style={{
          cursor: "pointer",
          borderRadius: 4,
          border: dragOver
            ? "2px dashed var(--nai-accent)"
            : "1px dashed var(--nai-line)",
          background: dragOver ? "var(--nai-accent-soft)" : "transparent",
          padding: "14px 12px",
          textAlign: "center",
        }}
      >
        <p style={{ fontSize: 12, fontWeight: 600, margin: 0 }}>
          {reading ? "메타데이터 읽는 중..." : "이미지를 여기에 끌어다 놓거나 클릭해서 고르기"}
        </p>
        <p style={{ fontSize: 11, color: "var(--nai-faint)", margin: "4px 0 0" }}>
          NAI 생성 이미지(PNG 메타데이터가 있는 것)만 된다. 여러 장 가능.
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => {
            if (e.target.files) void handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8 }}>
        <span style={{ flexShrink: 0, fontSize: 11, color: "var(--nai-muted)" }}>
          변화 강도 (0~1)
        </span>
        <input
          type="number"
          min={0}
          max={1}
          step={0.01}
          value={strength}
          onChange={(e) => setStrength(e.target.value)}
          onBlur={() => {
            const parsed = parseStrength(strength);
            if (parsed !== null) setStrength(String(parsed));
          }}
          style={{ width: 80, padding: 4 }}
        />
        <span style={{ fontSize: 11, color: "var(--nai-faint)" }}>
          0에 가까울수록 원본 그대로, 1에 가까울수록 많이 바뀐다. 노이즈 0.
        </span>
      </div>

      {notice && (
        <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "8px 0 0" }}>{notice}</p>
      )}

      {items.length > 0 && (
        <div style={{ marginTop: 8, maxHeight: 176, overflowY: "auto", paddingRight: 4 }}>
          {items.map((item) => {
            const s = statusOf(item);
            return (
              <div
                key={item.key}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  borderRadius: 4,
                  background: "var(--nai-surface-2)",
                  padding: "4px 8px",
                  marginBottom: 4,
                }}
              >
                <span
                  style={{
                    minWidth: 0,
                    flex: 1,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    fontSize: 12,
                  }}
                >
                  {item.fileName}
                </span>
                <span style={{ flexShrink: 0, fontSize: 11, color: s.color }}>{s.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
