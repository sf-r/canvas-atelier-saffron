// 포맷 변환 탭 — PNG/WebP/JPEG 변환 (nais3-personal /director 포맷 변환과 같은 선택지).
// 품질 슬라이더 0.1~1.0 (기본 0.92), JPEG 배경색 흰색/검은색, 단일/배치 변환, 폴더 저장.
// 전부 브라우저 로컬에서 동작한다.

import { useState } from "react";
import {
  FORMAT_LABELS,
  convertImage,
  convertedFilename,
  downloadBlob,
  loadImageFile,
} from "../lib/director";
import type { ImageFormat, LoadedImage } from "../lib/director";
import { saveImageBlob, saveMethodLabel } from "../lib/naiSave";

interface ConvertItem {
  image: LoadedImage;
  status: "대기" | "변환 중" | "완료" | "실패";
  note?: string;
}

interface FormatConverterProps {
  image: LoadedImage | null;
  saveFolder: string;
}

export default function FormatConverter(props: FormatConverterProps) {
  const { image, saveFolder } = props;
  const [items, setItems] = useState<ConvertItem[]>([]);
  const [format, setFormat] = useState<ImageFormat>("webp");
  const [quality, setQuality] = useState(0.92);
  const [jpegBg, setJpegBg] = useState<"white" | "black">("white");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [dragOver, setDragOver] = useState(false);

  async function addFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (list.length === 0) {
      setMessage({ text: "이미지 파일을 넣어 주세요.", kind: "error" });
      return;
    }
    const loaded: ConvertItem[] = [];
    for (const f of list) {
      try {
        loaded.push({ image: await loadImageFile(f), status: "대기" });
      } catch {
        setMessage({ text: `${f.name}을 읽지 못했다.`, kind: "error" });
      }
    }
    setItems((prev) => [...prev, ...loaded]);
  }

  function addCurrent() {
    if (!image) return;
    setItems((prev) => [...prev, { image, status: "대기" }]);
  }

  async function convertAll() {
    if (items.length === 0) return;
    setBusy(true);
    setMessage(null);
    let done = 0;
    let failed = 0;
    let lastMethod = "";
    for (let i = 0; i < items.length; i++) {
      setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, status: "변환 중" } : it)));
      try {
        const blob = await convertImage(items[i].image.dataUrl, {
          format,
          quality,
          jpegBackground: jpegBg,
        });
        const filename = convertedFilename(items[i].image.name, format);
        const res = await saveImageBlob(blob, filename, saveFolder || undefined);
        lastMethod = saveMethodLabel(res);
        setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, status: "완료", note: filename } : it)));
        done++;
      } catch (e) {
        if (e instanceof Error && e.message === "cancelled") {
          setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, status: "대기" } : it)));
          setMessage({ text: "저장을 취소했다.", kind: "error" });
          setBusy(false);
          return;
        }
        setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, status: "실패" } : it)));
        failed++;
      }
    }
    setMessage({
      text: `${done}장 변환·저장 완료${failed > 0 ? `, ${failed}장 실패` : ""}. ${lastMethod}`,
      kind: failed > 0 ? "error" : "ok",
    });
    setBusy(false);
  }

  async function downloadOne(item: ConvertItem) {
    try {
      const blob = await convertImage(item.image.dataUrl, {
        format,
        quality,
        jpegBackground: jpegBg,
      });
      downloadBlob(blob, convertedFilename(item.image.name, format));
    } catch {
      setMessage({ text: "변환에 실패했다.", kind: "error" });
    }
  }

  return (
    <div>
      <h2 style={{ fontSize: 14, marginTop: 0 }}>포맷 변환 (PNG / WebP / JPEG)</h2>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0" }}>
        브라우저 로컬에서 바꾼다. JPEG는 투명을 배경색으로 채운다.
      </p>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12, marginBottom: 8 }}>
        <label>
          포맷
          <select value={format} onChange={(e) => setFormat(e.target.value as ImageFormat)} style={{ marginLeft: 4, padding: 4 }}>
            {(Object.keys(FORMAT_LABELS) as ImageFormat[]).map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABELS[f]}
              </option>
            ))}
          </select>
        </label>
        <label>
          품질 {quality.toFixed(2)}
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.01}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            disabled={format === "png"}
            style={{ marginLeft: 4, verticalAlign: "middle" }}
          />
        </label>
        <label>
          JPEG 배경
          <select
            value={jpegBg}
            onChange={(e) => setJpegBg(e.target.value as "white" | "black")}
            disabled={format !== "jpeg"}
            style={{ marginLeft: 4, padding: 4 }}
          >
            <option value="white">흰색</option>
            <option value="black">검은색</option>
          </select>
        </label>
      </div>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        {format === "png" ? "PNG는 무손실이라 품질 슬라이더가 적용되지 않는다." : `품질 ${quality.toFixed(2)}로 변환한다.`}{" "}
        저장 폴더: {saveFolder ? saveFolder : "(미지정 — 저장할 때 물어본다)"}
      </p>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void addFiles(e.dataTransfer.files);
        }}
        style={{
          border: dragOver ? "2px dashed #333" : "1px dashed #bbb",
          borderRadius: 4,
          padding: 12,
          marginBottom: 8,
        }}
      >
        <label style={{ fontSize: 12 }}>
          이미지 파일 여러 장 선택
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => {
              if (e.target.files) void addFiles(e.target.files);
              e.target.value = "";
            }}
            style={{ display: "block", marginTop: 4 }}
          />
        </label>
        <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "6px 0 0" }}>
          파일을 여기로 끌어다 놓을 수도 있다.
        </p>
        <button onClick={addCurrent} disabled={!image} style={{ marginTop: 6 }}>
          지금 Director 이미지를 목록에 추가
        </button>
      </div>

      {message && (
        <p
          style={{
            fontSize: 12,
            margin: "4px 0 8px",
            padding: 6,
            background: message.kind === "error" ? "var(--nai-err-bg)" : "var(--nai-ok-bg)",
            color: message.kind === "error" ? "var(--nai-danger-ink)" : "var(--nai-ok-ink)",
          }}
        >
          {message.text}
        </p>
      )}

      {items.length > 0 && (
        <div>
          <div style={{ display: "flex", gap: 4, alignItems: "center", marginBottom: 6 }}>
            <h3 style={{ fontSize: 13, margin: 0 }}>목록 ({items.length}장)</h3>
            <button onClick={() => void convertAll()} disabled={busy}>
              {busy ? "변환 중..." : "모두 변환·저장"}
            </button>
            <button onClick={() => setItems([])} disabled={busy}>
              목록 비우기
            </button>
          </div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, fontSize: 12 }}>
            {items.map((it, i) => (
              <li
                key={`${it.image.name}-${i}`}
                style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0", borderBottom: "1px solid #eee" }}
              >
                <img src={it.image.dataUrl} alt="" style={{ width: 48, height: 48, objectFit: "cover", border: "1px solid #ccc" }} />
                <span style={{ flex: 1 }}>
                  {it.image.name} ({it.image.width}×{it.image.height}) — {it.status}
                  {it.note ? ` → ${it.note}` : ""}
                </span>
                <button onClick={() => void downloadOne(it)} disabled={busy}>
                  다운로드
                </button>
                <button
                  onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))}
                  disabled={busy}
                >
                  빼기
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
