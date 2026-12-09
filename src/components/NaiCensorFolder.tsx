// 폴더 일괄 검열 — Director 커스텀 도구.
// nais3-personal src/renderer/src/components/censor-editor.tsx의 CensorFolderButton과
// CensorEditor(흰칠 편집기)를 브라우저 환경에 맞게 바꾼 것이다.
// nais3는 Electron main(censor:pickFolder·images:overwriteCensor)으로 폴더를 골라
// 이미지를 차례로 흰칠 편집기로 열지만, 이 팝업은 백엔드가 없으므로
// ONNX 자동 검열(6단계 autoMosaicBase64)로 폴더 안 이미지를 일괄 모자이크한다.
// - 폴더 고르기: Tauri면 다이얼로그로 폴더 선택 + fs로 읽기·쓰기,
//   웹이면 File System Access API(showDirectoryPicker), 없으면 폴더 선택 input.
// - 원본은 건드리지 않는다. 검열된 파일은 같은 폴더에 `이름_censored.png`로 저장한다
//   (nais3는 덮어쓰기 + 백업을 쓰지만 이 팝업에는 백업 저장소가 없어 원본 보호를 택했다 —
//   의도한 차이).
// - 모자이크 칸 10px, 검열 항목·민감도는 자동 검열 설정(6단계)과 같이 쓴다.
// - 검출 모델이 없으면 시작하지 않고 모델 받는 방법을 안내한다.

import { useRef, useState } from "react";
import {
  autoMosaicBase64,
  loadCensorLabels,
  loadCensorThresholdPercent,
  modelStatus,
} from "../lib/autoCensor";
import { downloadBlob } from "../lib/director";
import { isTauri } from "../lib/naiSave";

const MOSAIC_CELL = 10;

export function isImageFileName(name: string): boolean {
  return /\.(png|jpe?g|webp)$/i.test(name);
}

/** 원본 파일명 → 검열본 파일명 (원본은 그대로 두고 옆에 저장한다). */
export function censoredFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem}_censored.png`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/^data:[^,]+,/, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type BatchStatus = "pending" | "running" | "done" | "clean" | "failed";

interface BatchItem {
  name: string;
  status: BatchStatus;
  detail?: string;
}

interface PickedFile {
  name: string;
  bytes: Uint8Array;
  /** Tauri에서 저장할 때 쓸 폴더 경로 (웹이면 null — 다운로드로 저장한다). */
  dirPath: string | null;
}

// File System Access API 최소 타입 (웹 폴더 선택용 — DOM lib 타입과 충돌하지 않게
// 전역 선언 대신 캐스트로 쓴다)
interface WebFileHandle {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
}
interface WebDirHandle {
  kind: "directory";
  values(): AsyncIterableIterator<WebFileHandle | { kind: string; name: string }>;
}

export default function NaiCensorFolder() {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef(false);
  const [items, setItems] = useState<BatchItem[]>([]);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function pickFiles(): Promise<PickedFile[] | null> {
    if (isTauri()) {
      const [{ open }, { readDir, readFile }, { join }] = await Promise.all([
        import("@tauri-apps/plugin-dialog"),
        import("@tauri-apps/plugin-fs"),
        import("@tauri-apps/api/path"),
      ]);
      const picked = await open({ directory: true, multiple: false });
      if (typeof picked !== "string") return null;
      const entries = await readDir(picked);
      const files: PickedFile[] = [];
      for (const entry of entries) {
        if (!entry.name || !isImageFileName(entry.name)) continue;
        if (entry.isDirectory) continue;
        const bytes = await readFile(await join(picked, entry.name));
        files.push({ name: entry.name, bytes, dirPath: picked });
      }
      return files;
    }
    // 웹: File System Access API가 있으면 폴더를 직접 고른다.
    const showDirectoryPicker = (
      window as unknown as { showDirectoryPicker?: () => Promise<WebDirHandle> }
    ).showDirectoryPicker;
    if (typeof showDirectoryPicker === "function") {
      const dir = await showDirectoryPicker();
      const files: PickedFile[] = [];
      for await (const handle of dir.values()) {
        if (handle.kind !== "file" || !isImageFileName(handle.name)) continue;
        const file = await (handle as WebFileHandle).getFile();
        files.push({
          name: handle.name,
          bytes: new Uint8Array(await file.arrayBuffer()),
          dirPath: null,
        });
      }
      return files;
    }
    // 폴더 선택 input으로 떨어진다 — onChange에서 처리하므로 여기서는 null.
    folderInputRef.current?.click();
    return null;
  }

  async function handleFolderFiles(files: PickedFile[]): Promise<void> {
    if (files.length === 0) {
      setNotice("폴더 안에 이미지(png/jpg/webp)가 없다.");
      return;
    }
    const base = await modelStatus("base");
    if (base !== "ready") {
      setNotice(
        "자동 검열 모델이 없다. Director → 자동 검열 설정에서 모델을 먼저 받아 주세요 (Hugging Face URL 또는 .onnx 파일 업로드).",
      );
      return;
    }
    cancelRef.current = false;
    setRunning(true);
    setNotice(null);
    const next: BatchItem[] = files.map((f) => ({ name: f.name, status: "pending" }));
    setItems(next);
    const labels = loadCensorLabels();
    const threshold = loadCensorThresholdPercent() / 100;
    let done = 0;
    let clean = 0;
    let failed = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        if (cancelRef.current) {
          next[i].status = "failed";
          next[i].detail = "취소됨";
          setItems([...next]);
          continue;
        }
        const file = files[i];
        next[i].status = "running";
        setItems([...next]);
        try {
          const base64 = bytesToBase64(file.bytes);
          const result = await autoMosaicBase64(base64, {
            labels,
            threshold,
            cell: MOSAIC_CELL,
          });
          if (result.base64 == null) {
            next[i].status = "clean";
            next[i].detail =
              result.skipped.length > 0
                ? `가릴 곳 없음 (항문·고환 모델이 없어 건너뜀)`
                : "가릴 곳 없음";
            clean++;
          } else {
            const outName = censoredFileName(file.name);
            if (isTauri() && file.dirPath) {
              const [{ writeFile }, { join }] = await Promise.all([
                import("@tauri-apps/plugin-fs"),
                import("@tauri-apps/api/path"),
              ]);
              await writeFile(await join(file.dirPath, outName), base64ToBytes(result.base64));
            } else {
              const blob = new Blob([base64ToBytes(result.base64) as BlobPart], { type: "image/png" });
              downloadBlob(blob, outName);
            }
            next[i].status = "done";
            next[i].detail = `${result.count}곳 모자이크 → ${outName}`;
            done++;
          }
        } catch (e) {
          next[i].status = "failed";
          next[i].detail = e instanceof Error ? e.message : String(e);
          failed++;
        }
        setItems([...next]);
      }
    } finally {
      setRunning(false);
    }
    setNotice(
      `${files.length}장 중 모자이크 ${done}장, 깨끗함 ${clean}장, 실패 ${failed}장.` +
        (cancelRef.current ? " (중간에 취소했다)" : ""),
    );
  }

  async function handlePickFolder(): Promise<void> {
    if (running) return;
    try {
      const files = await pickFiles();
      if (files) await handleFolderFiles(files);
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") return;
      setNotice(e instanceof Error ? e.message : "폴더를 열지 못했다.");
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
        <span style={{ fontSize: 13, fontWeight: 600 }}>폴더 검열</span>
        <span style={{ fontSize: 11, color: "var(--nai-muted)" }}>
          폴더 안 이미지를 일괄 자동 검열
        </span>
      </div>
      <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        폴더를 고르면 안의 이미지를 차례로 자동 검열(ONNX)해 모자이크한다. 원본은 그대로 두고
        검열본을 `이름_censored.png`로 옆에 저장한다.
      </p>
      <div style={{ display: "flex", gap: 6 }}>
        <button onClick={() => void handlePickFolder()} disabled={running}>
          {running ? "검열 중..." : "폴더 고르기"}
        </button>
        {running && (
          <button
            onClick={() => {
              cancelRef.current = true;
            }}
          >
            취소
          </button>
        )}
      </div>
      {/* 웹 폴더 선택 폴백 (showDirectoryPicker가 없을 때만 쓴다) */}
      <input
        ref={(el) => {
          folderInputRef.current = el;
          if (el) el.setAttribute("webkitdirectory", "");
        }}
        type="file"
        multiple
        accept="image/*"
        style={{ display: "none" }}
        onChange={(e) => {
          const list = e.target.files;
          e.target.value = "";
          if (!list || list.length === 0) return;
          void (async () => {
            const picked: PickedFile[] = [];
            for (const file of Array.from(list)) {
              if (!isImageFileName(file.name)) continue;
              picked.push({
                name: file.name,
                bytes: new Uint8Array(await file.arrayBuffer()),
                dirPath: null,
              });
            }
            await handleFolderFiles(picked);
          })();
        }}
      />
      {notice && (
        <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "8px 0 0" }}>{notice}</p>
      )}
      {items.length > 0 && (
        <div style={{ marginTop: 8, maxHeight: 176, overflowY: "auto", paddingRight: 4 }}>
          {items.map((item, i) => (
            <div
              key={`${item.name}-${i}`}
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
                {item.name}
              </span>
              <span
                style={{
                  flexShrink: 0,
                  fontSize: 11,
                  color:
                    item.status === "done"
                      ? "var(--nai-success-ink)"
                      : item.status === "failed"
                        ? "var(--nai-danger-ink)"
                        : item.status === "running"
                          ? "var(--nai-accent-ink)"
                          : "var(--nai-muted)",
                }}
              >
                {item.status === "pending"
                  ? "대기 중"
                  : item.status === "running"
                    ? "검열 중"
                    : item.status === "done"
                      ? item.detail ?? "완료"
                      : item.status === "clean"
                        ? item.detail ?? "깨끗함"
                        : item.detail ?? "실패"}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
