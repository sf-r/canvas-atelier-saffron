// Director 도구 탭 — 로컬 무료 도구 + Anlas를 쓰는 AI 도구.
// nais3-personal의 디렉터 모드(src/renderer/src/components/director-mode.tsx)와 동일:
// - AI 그룹: 업스케일(V5), 배경 제거, 라인아트, 스케치, 컬러라이즈, 표정 변경, 잡티 제거,
//   말풍선 유지 잡티 제거. augment-image / upscale 엔드포인트 직접 호출.
// - 로컬(무료) 그룹: 자동 검열(ONNX), 모자이크, 픽셀화, 메타데이터 제거, 알파 깨기, 아티스트 태그,
//   배경 제거 (Hugging Face, 무료).
// - 실행 방식: 클릭은 선택, 더블클릭은 바로 실행. '즉시 실행'을 켜면 클릭 한 번에 실행.
//   하단 실행 버튼으로 실행한다 — 실수 클릭으로 Anlas가 나가지 않게.
// - AI 도구는 이미지를 NovelAI 서버로 보내고 Anlas가 차감된다. 실행 전에 예상 비용을
//   칩(-N / 무료)으로 보여준다. 파일은 내 컴퓨터에서만 불러온다.
// - 스테이지: 줌 가능한 이미지 스테이지 (휠 확대/축소, 스페이스+드래그 이동), 결과 뱃지, 하단 컨트롤.
// - 로컬 편집 결과는 스택에 쌓인다 (되돌리기/다시 실행). 손대지 않은 픽셀은 원본 그대로 둔다.
// - 자동 검열은 적용 전에 검토 화면에서 확인·고친다. 모자이크·픽셀화는 별도 편집 페이지에서 연다.

import { useEffect, useRef, useState } from "react";
import { breakAlpha, loadImageFile, stripMetadata } from "../lib/director";
import type { LoadedImage } from "../lib/director";
import { saveImageBlob, saveMethodLabel } from "../lib/naiSave";
import {
  DIRECTOR_AI_TOOLS,
  DIRECTOR_EMOTIONS,
  UPSCALE_ANLAS_COST,
  directorAugmentCost,
  runDirectorAugment,
  upscaleNaiImage,
  type DirectorAiMethod,
  type DirectorAiToolId,
  type DirectorEmotion,
} from "../lib/naiDirector";
import { NaiError } from "../lib/nai";
import { keepOriginalPixels } from "../lib/keepOriginalPixels";
import {
  autoCensorAvailable,
  bitmapFromBase64,
  detectCensors,
  loadCensorLabels,
  loadCensorThresholdPercent,
  modelStatus,
  saveCensorLabels,
  saveCensorThresholdPercent,
  type CensorLabel,
  type Detection,
} from "../lib/autoCensor";
import { AutoCensorOptions } from "./AutoCensorOptions";
import { CensorReview } from "./CensorReview";
import { MosaicEditorPage } from "./MosaicEditor";
import { PixelateEditorPage } from "./PixelateEditor";
import { ArtistTagsDialog } from "./ArtistTagsDialog";
import { ZoomableImageStage } from "./ZoomableImageStage";
import NaiStyleRestore, { type NaiStyleRestoreJob } from "./NaiStyleRestore";
import NaiCensorFolder from "./NaiCensorFolder";
import {
  FREE_BG_CONSENT_CONFIRM,
  FREE_BG_CONSENT_TITLE,
  FREE_BG_PRIVACY_NOTICE,
  FREE_BG_USING_FALLBACK,
  FreeBgRemovalError,
  freeBgProgressLabel,
  freeBgRemovalFailureMessage,
  loadFreeBgConsent,
  prepareFreeBgUpload,
  removeBackgroundFree,
  saveFreeBgConsent,
} from "../lib/freeBgRemoval";
import type { NaiQueueItem } from "../lib/naiQueue";

type LocalTool = "auto-censor" | "mosaic" | "pixelate" | "strip-meta" | "alpha-break" | "artist-tags" | "bg-removal-free";
type DirectorTool = DirectorAiToolId | LocalTool;

const LOCAL_TOOL_LABELS: { id: LocalTool; label: string; desc: string }[] = [
  { id: "auto-censor", label: "자동 검열", desc: "ONNX 검출 모델로 가릴 곳을 찾아 모자이크 (적용 전 검토 화면에서 확인)" },
  { id: "mosaic", label: "모자이크", desc: "붓으로 칠한 곳만 모자이크 (별도 편집 페이지)" },
  { id: "pixelate", label: "픽셀화", desc: "이미지 전체를 픽셀 아트로 (별도 편집 페이지)" },
  { id: "strip-meta", label: "메타데이터 제거", desc: "EXIF·NAI 프롬프트 정보를 지운 PNG로 다시 저장" },
  { id: "alpha-break", label: "알파 깨기", desc: "투명을 배경색으로 합쳐 숨긴 메타데이터를 지운 PNG로 저장" },
  { id: "artist-tags", label: "아티스트 태그", desc: "그림체 닮은 작가 태그 추출 (Kaloscope·무료, 인터넷 필요)" },
  { id: "bg-removal-free", label: "배경 제거 (Hugging Face)", desc: "무료 · 이미지를 외부 Hugging Face Space로 전송" },
];

const AI_TOOL_IDS: DirectorAiToolId[] = DIRECTOR_AI_TOOLS.map((t) => t.id);

function isAiTool(id: DirectorTool): id is DirectorAiToolId {
  return (AI_TOOL_IDS as string[]).includes(id);
}

const INSTANT_RUN_KEY = "canvas-atelier-director-instant-run";

function loadInstantRun(): boolean {
  try {
    return localStorage.getItem(INSTANT_RUN_KEY) === "1";
  } catch {
    return false;
  }
}

interface DirectorToolsProps {
  image: LoadedImage | null;
  saveFolder: string;
  onImageChange: (img: LoadedImage) => void;
  onAppendToPrompt: (text: string) => void;
  /** 생성 탭에서 입력한 NAI 토큰 (AI 도구 실행에 쓴다). */
  naiToken: string;
  /** Opus 구독 여부 (AI 도구 예상 비용 계산에 쓴다). */
  isOpus: boolean;
  /** 생성 큐 현황 — 그림체 복구 항목의 진행 상태를 보여준다. */
  queueItems: NaiQueueItem[];
  /** 그림체 복구 작업을 생성 큐에 넣는다 (NaiPopup의 handleRestoreEnqueue). */
  onEnqueueRestore: (jobs: NaiStyleRestoreJob[]) => NaiQueueItem[] | null;
  /** AI 도구 실행 전 upstream 가드 확인 (NaiPopup의 checkDirectorGuard). 막히면 이유 문장, 통과면 null. */
  checkDirectorGuard?: (method: DirectorAiToolId, width: number, height: number) => string | null;
}

function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return fetch(dataUrl).then((r) => r.blob());
}

function toLoadedImage(dataUrl: string, name: string): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve({
        dataUrl,
        base64: dataUrl.replace(/^data:[^,]+,/, ""),
        width: img.naturalWidth,
        height: img.naturalHeight,
        name,
      });
    img.onerror = () => reject(new Error("이미지를 읽지 못했다."));
    img.src = dataUrl;
  });
}

/** 예상 Anlas 칩 — 0=무료(초록), >0=빨간 -N, null=표시 안 함 (nais3 CostChip과 동일). */
function CostChip({ cost }: { cost: number | null }) {
  if (cost == null) return null;
  return cost === 0 ? (
    <span
      style={{
        flexShrink: 0,
        borderRadius: 4,
        background: "var(--nai-ok-bg)",
        color: "var(--nai-ok-ink)",
        padding: "1px 6px",
        fontSize: 11,
        fontWeight: 600,
      }}
    >
      무료
    </span>
  ) : (
    <span
      style={{
        flexShrink: 0,
        borderRadius: 4,
        background: "var(--nai-err-bg)",
        color: "var(--nai-danger-ink)",
        padding: "1px 6px",
        fontSize: 11,
        fontWeight: 600,
        fontFamily: "monospace",
      }}
    >
      -{cost}
    </span>
  );
}

type EditorKind = { kind: "mosaic" | "pixelate"; autoCensor: boolean };

export default function DirectorTools(props: DirectorToolsProps) {
  const { image, saveFolder, onImageChange, onAppendToPrompt, naiToken, isOpus, queueItems, onEnqueueRestore, checkDirectorGuard } = props;
  const [tool, setTool] = useState<DirectorTool>("auto-censor");
  const [history, setHistory] = useState<LoadedImage[]>(image ? [image] : []);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [alphaBg, setAlphaBg] = useState<"white" | "black">("white");
  const [dragOver, setDragOver] = useState(false);
  // AI 도구 옵션은 툴별로 따로 — 툴끼리 값 공유 안 되게 (nais3와 동일).
  const [colorizeOpt, setColorizeOpt] = useState({ prompt: "", defry: 0 });
  const [emotionOpt, setEmotionOpt] = useState<{ emotion: DirectorEmotion; prompt: string; defry: number }>({
    emotion: "neutral",
    prompt: "",
    defry: 0,
  });
  // 클릭 한 번에 바로 실행 (기본 off — 고른 뒤 하단 버튼으로 실행).
  const [instantRun, setInstantRun] = useState<boolean>(() => loadInstantRun());
  // 자동 검열 설정 — 모자이크 편집기·검열 검토 화면과 localStorage로 공유한다.
  const [censorLabels, setCensorLabels] = useState<CensorLabel[]>(() => loadCensorLabels());
  const [censorThreshold, setCensorThreshold] = useState<number>(() => loadCensorThresholdPercent());
  const [censoring, setCensoring] = useState<"model" | "detect" | null>(null);
  const [censorResult, setCensorResult] = useState<string | null>(null);
  // 별도 편집 페이지 (모자이크·픽셀화) / 검열 검토 화면 / 작가 태그 대화상자
  const [editor, setEditor] = useState<EditorKind | null>(null);
  const [review, setReview] = useState<{ detections: Detection[] } | null>(null);
  const [artistOpen, setArtistOpen] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const lastSeenRef = useRef<string | null>(image ? image.dataUrl : null);

  const current = history[historyIdx] ?? null;
  const isResult = historyIdx > 0; // 툴이 한 번 이상 적용된 상태

  // 바깥에서 새 이미지가 오면(생성 결과 등) 기록을 새로 시작한다.
  useEffect(() => {
    if (!image) return;
    if (lastSeenRef.current === image.dataUrl) return;
    lastSeenRef.current = image.dataUrl;
    setHistory([image]);
    setHistoryIdx(0);
    setCensorResult(null);
  }, [image]);

  function pushVersion(img: LoadedImage) {
    const next = [...history.slice(0, historyIdx + 1), img];
    setHistory(next);
    setHistoryIdx(next.length - 1);
    lastSeenRef.current = img.dataUrl;
    onImageChange(img);
  }

  function handleUndo() {
    if (historyIdx === 0) return;
    const idx = historyIdx - 1;
    setHistoryIdx(idx);
    lastSeenRef.current = history[idx].dataUrl;
    onImageChange(history[idx]);
  }

  function handleRedo() {
    if (historyIdx >= history.length - 1) return;
    const idx = historyIdx + 1;
    setHistoryIdx(idx);
    lastSeenRef.current = history[idx].dataUrl;
    onImageChange(history[idx]);
  }

  function handleClear() {
    setHistory([]);
    setHistoryIdx(0);
    lastSeenRef.current = null;
  }

  async function loadFile(file: File) {
    try {
      const img = await loadImageFile(file);
      lastSeenRef.current = img.dataUrl;
      setHistory([img]);
      setHistoryIdx(0);
      setCensorResult(null);
      onImageChange(img);
      setMessage({ text: `${file.name}을 불러왔다.`, kind: "ok" });
    } catch {
      setMessage({ text: "파일을 불러오지 못했다.", kind: "error" });
    }
  }

  async function applyResult(dataUrl: string, nameSuffix: string, doneText: string) {
    const img = await toLoadedImage(dataUrl, current ? `${current.name.replace(/\.[^.]+$/, "")}${nameSuffix}` : `director${nameSuffix}`);
    pushVersion(img);
    setMessage({ text: doneText, kind: "ok" });
  }

  /** 로컬 편집 결과를 스택에 쌓는다 — 손대지 않은 픽셀은 원본 그대로 둔다. */
  async function applyLocalResult(resultBase64: string, nameSuffix: string, doneText: string) {
    if (!current) return;
    setBusy(true);
    try {
      const merged = await keepOriginalPixels(resultBase64, [current.base64]);
      await applyResult(`data:image/png;base64,${merged}`, nameSuffix, doneText);
    } catch {
      setMessage({ text: "결과 적용에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function saveEditorFile(resultBase64: string, fileName: string) {
    try {
      const blob = await dataUrlToBlob(`data:image/png;base64,${resultBase64}`);
      const res = await saveImageBlob(blob, fileName, saveFolder || undefined);
      setMessage({ text: saveMethodLabel(res), kind: "ok" });
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") {
        setMessage({ text: "저장을 취소했다.", kind: "error" });
      } else {
        setMessage({ text: "저장에 실패했다.", kind: "error" });
      }
    }
  }

  // ---- AI 도구 예상 비용 (nais3 costOf와 동일) ----
  function costOf(id: DirectorTool): number | null {
    if (!isAiTool(id)) return 0;
    if (!current) return null;
    if (id === "upscale") return UPSCALE_ANLAS_COST;
    return directorAugmentCost(id as DirectorAiMethod, current.width, current.height, isOpus);
  }

  const selectedCost = costOf(tool);

  async function runAiTool(id: DirectorAiToolId) {
    if (!current || busy) return;
    if (!naiToken.trim()) {
      setMessage({ text: "NAI 토큰을 먼저 입력해 주세요 (생성 탭에서 입력).", kind: "error" });
      return;
    }
    // Anlas 보호 — AI 도구는 큐를 거치지 않으므로 실행 전에 직접 확인한다
    // (nais3 anlasGuardBlockForDirect와 동일).
    if (checkDirectorGuard) {
      const blocked = checkDirectorGuard(id, current.width, current.height);
      if (blocked) {
        setMessage({ text: blocked, kind: "error" });
        return;
      }
    }
    const cost = costOf(id);
    setBusy(true);
    setMessage(null);
    try {
      let base64: string;
      if (id === "upscale") {
        base64 = await upscaleNaiImage(naiToken, current.base64);
      } else {
        const opts =
          id === "colorize"
            ? {
                ...(colorizeOpt.prompt.trim() ? { prompt: colorizeOpt.prompt.trim() } : {}),
                defry: colorizeOpt.defry,
              }
            : id === "emotion"
              ? {
                  prompt: `${emotionOpt.emotion};;${emotionOpt.prompt}`,
                  defry: emotionOpt.defry,
                }
              : {};
        base64 = await runDirectorAugment(naiToken, id, current.base64, current.width, current.height, opts);
      }
      const label = DIRECTOR_AI_TOOLS.find((t) => t.id === id)?.label ?? id;
      await applyResult(
        `data:image/png;base64,${base64}`,
        id === "upscale" ? "_upscaled.png" : `_${id}.png`,
        `${label}을 적용했다.${cost != null && cost > 0 ? ` (Anlas ${cost} 차감 예상)` : cost === 0 ? " (무료)" : ""}`,
      );
    } catch (e) {
      setMessage({
        text: e instanceof NaiError ? e.message : e instanceof Error ? e.message : "AI 도구 실행에 실패했다.",
        kind: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  function changeCensorLabels(next: CensorLabel[]): void {
    setCensorLabels(next);
    saveCensorLabels(next);
  }

  function changeCensorThreshold(next: number): void {
    setCensorThreshold(next);
    saveCensorThresholdPercent(next);
  }

  /** 자동 검열 — ONNX 검출로 찾은 곳을 검토 화면에서 확인하고 적용한다. */
  async function runAutoCensor() {
    if (!current || censoring) return;
    if (censorLabels.length === 0) {
      setMessage({ text: "검열 항목을 하나 이상 골라 주세요.", kind: "error" });
      return;
    }
    setCensoring("detect");
    setCensorResult(null);
    setMessage(null);
    try {
      if ((await modelStatus("base")) !== "ready") {
        setMessage({
          text: "기본 검열 모델이 없다 — 아래에서 URL로 받거나 .onnx 파일을 올려 주세요.",
          kind: "error",
        });
        return;
      }
      const bitmap = await bitmapFromBase64(current.base64);
      const { detections, skipped } = await detectCensors(bitmap, {
        labels: censorLabels,
        threshold: censorThreshold / 100,
        onStatus: setCensoring,
      });
      bitmap.close();
      if (detections.length === 0) {
        setCensorResult(
          skipped.length > 0
            ? "가릴 곳을 찾지 못했다 (항문·고환 모델이 없어 건너뛴 항목 있음)."
            : "가릴 곳을 찾지 못했다.",
        );
        return;
      }
      setCensorResult(
        `${detections.length}곳을 찾았다. 검토 화면에서 확인하고 적용해 주세요.` +
          (skipped.length > 0 ? " (항문·고환 모델이 없어 건너뛴 항목 있음)" : ""),
      );
      setReview({ detections });
    } catch (e) {
      setMessage({
        text: e instanceof Error ? e.message : "자동 검열에 실패했다.",
        kind: "error",
      });
    } finally {
      setCensoring(null);
    }
  }

  async function applyStripMeta() {
    if (!current) return;
    setBusy(true);
    try {
      const out = await stripMetadata(current.dataUrl);
      await applyResult(out, "_clean.png", "메타데이터를 지웠다.");
    } catch {
      setMessage({ text: "메타데이터 제거에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function applyBreakAlpha() {
    if (!current) return;
    setBusy(true);
    try {
      const out = await breakAlpha(current.dataUrl, alphaBg);
      await applyResult(out, "_noalpha.png", "알파를 깨고 다시 저장했다.");
    } catch {
      setMessage({ text: "알파 깨기에 실패했다.", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  /**
   * 무료 배경 제거 — 이미지가 제3자 Space로 나가므로 처음 한 번은 안내를 보여 주고
   * 확인을 받는다 (nais3 director-mode.tsx의 runFreeBgRemoval과 동일).
   * 전송 전에 흰 배경 합성 + PNG 청크 거르기로 생성 정보를 지운다.
   * Anlas는 안 쓰므로 토큰·가드 확인 없이 바로 실행한다.
   */
  async function runFreeBgRemoval() {
    if (!current || busy) return;
    if (!loadFreeBgConsent()) {
      const ok = window.confirm(
        `${FREE_BG_CONSENT_TITLE}\n\n${FREE_BG_PRIVACY_NOTICE}\n\n[${FREE_BG_CONSENT_CONFIRM}]`,
      );
      if (!ok) return;
      saveFreeBgConsent();
    }
    setBusy(true);
    setMessage(null);
    try {
      const upload = await prepareFreeBgUpload(current.dataUrl);
      const { base64, spaceId } = await removeBackgroundFree(upload, {
        onProgress: (p) => setMessage({ text: freeBgProgressLabel(p), kind: "ok" }),
        onFallback: () => setMessage({ text: FREE_BG_USING_FALLBACK, kind: "ok" }),
      });
      await applyResult(
        `data:image/png;base64,${base64}`,
        "_bgfree.png",
        `배경 제거 (무료)를 적용했다. (${spaceId}, Anlas 무료)`,
      );
    } catch (e) {
      setMessage({
        text:
          e instanceof FreeBgRemovalError
            ? freeBgRemovalFailureMessage(e.attempts)
            : e instanceof Error
              ? e.message
              : "무료 배경 제거에 실패했다.",
        kind: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  function openEditor(kind: "mosaic" | "pixelate", autoCensor: boolean) {
    if (!current) return;
    setEditor({ kind, autoCensor });
  }

  /** 도구 선택 — 즉시 실행이 켜져 있으면 바로 실행한다. */
  function selectTool(id: DirectorTool) {
    setTool(id);
    if (!instantRun) return;
    if (isAiTool(id)) {
      void runAiTool(id);
      return;
    }
    if (id === "mosaic") openEditor("mosaic", false);
    else if (id === "pixelate") openEditor("pixelate", false);
    else if (id === "auto-censor") void runAutoCensor();
    else if (id === "strip-meta") void applyStripMeta();
    else if (id === "alpha-break") void applyBreakAlpha();
    else if (id === "artist-tags") setArtistOpen(true);
    else if (id === "bg-removal-free") void runFreeBgRemoval();
  }

  /** 더블클릭은 바로 실행 — 즉시 실행이 꺼져 있을 때의 지름길 (nais3와 동일). */
  function runToolNow(id: DirectorTool) {
    if (instantRun) return;
    if (isAiTool(id)) {
      void runAiTool(id);
      return;
    }
    if (id === "mosaic") openEditor("mosaic", false);
    else if (id === "pixelate") openEditor("pixelate", false);
    else if (id === "auto-censor") void runAutoCensor();
    else if (id === "strip-meta") void applyStripMeta();
    else if (id === "alpha-break") void applyBreakAlpha();
    else if (id === "artist-tags") setArtistOpen(true);
    else if (id === "bg-removal-free") void runFreeBgRemoval();
  }

  async function handleSaveCurrent() {
    if (!current) return;
    setBusy(true);
    try {
      const blob = await dataUrlToBlob(current.dataUrl);
      const res = await saveImageBlob(blob, current.name, saveFolder || undefined);
      setMessage({ text: saveMethodLabel(res), kind: "ok" });
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") {
        setMessage({ text: "저장을 취소했다.", kind: "error" });
      } else {
        setMessage({ text: "저장에 실패했다.", kind: "error" });
      }
    } finally {
      setBusy(false);
    }
  }

  function toggleInstantRun(on: boolean) {
    setInstantRun(on);
    try {
      localStorage.setItem(INSTANT_RUN_KEY, on ? "1" : "0");
    } catch {
      // 저장 실패는 무시한다.
    }
  }

  const selectedAiLabel = isAiTool(tool)
    ? DIRECTOR_AI_TOOLS.find((t) => t.id === tool)?.label ?? tool
    : null;

  // ── 별도 편집 페이지 (모자이크·픽셀화) ──
  if (editor && current) {
    const editorProps = {
      ready: true,
      imageBase64: current.base64,
      width: current.width,
      height: current.height,
      onCancel: () => setEditor(null),
      onSaveFile: (b64: string, name: string) => void saveEditorFile(b64, name),
    };
    if (editor.kind === "mosaic") {
      return (
        <MosaicEditorPage
          {...editorProps}
          autoCensor={editor.autoCensor}
          onConfirm={(b64) => {
            setEditor(null);
            void applyLocalResult(b64, "_mosaic.png", "모자이크를 적용했다.");
          }}
        />
      );
    }
    return (
      <PixelateEditorPage
        {...editorProps}
        onConfirm={(b64) => {
          setEditor(null);
          void applyLocalResult(b64, "_pixel.png", "픽셀화를 적용했다.");
        }}
      />
    );
  }

  return (
    <div>
      <h2 style={{ fontSize: 14, marginTop: 0 }}>Director 도구</h2>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0" }}>
        로컬 무료 도구와 Anlas를 쓰는 AI 도구가 있다. AI 도구는 이미지를 NovelAI 서버로 보내고
        Anlas가 차감되니, 실행 전에 칩에 뜬 예상 비용을 확인해 주세요.
      </p>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 8 }}>
        <label style={{ fontSize: 12 }}>
          파일 불러오기
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadFile(f);
              e.target.value = "";
            }}
            style={{ display: "block", marginTop: 2 }}
          />
        </label>
        <button onClick={handleUndo} disabled={historyIdx === 0}>
          되돌리기
        </button>
        <button onClick={handleRedo} disabled={historyIdx >= history.length - 1}>
          다시 실행
        </button>
        <button onClick={() => void handleSaveCurrent()} disabled={!current || busy}>
          현재 이미지 저장
        </button>
        <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}>
          <input type="checkbox" checked={instantRun} onChange={(e) => toggleInstantRun(e.target.checked)} />
          클릭 한 번에 바로 실행
        </label>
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

      <h3 style={{ fontSize: 12, color: "var(--nai-muted)", margin: "8px 0 4px" }}>AI 도구 (Anlas 사용)</h3>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
        {DIRECTOR_AI_TOOLS.map((t) => (
          <button
            key={t.id}
            onClick={() => selectTool(t.id)}
            onDoubleClick={() => runToolNow(t.id)}
            title={t.desc}
            style={{
              padding: "6px 10px",
              borderRadius: 4,
              border: tool === t.id ? "2px solid #333" : "1px solid #bbb",
              background: tool === t.id ? "var(--nai-surface-2)" : "var(--nai-surface)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {t.label}
            <CostChip cost={costOf(t.id)} />
          </button>
        ))}
      </div>

      <h3 style={{ fontSize: 12, color: "var(--nai-muted)", margin: "8px 0 4px" }}>로컬 무료</h3>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
        {LOCAL_TOOL_LABELS.map((t) => (
          <button
            key={t.id}
            onClick={() => selectTool(t.id)}
            onDoubleClick={() => runToolNow(t.id)}
            title={t.desc}
            style={{
              padding: "6px 10px",
              borderRadius: 4,
              border: tool === t.id ? "2px solid #333" : "1px solid #bbb",
              background: tool === t.id ? "var(--nai-surface-2)" : "var(--nai-surface)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {t.label}
            <CostChip cost={0} />
          </button>
        ))}
      </div>
      <h3 style={{ fontSize: 12, color: "var(--nai-muted)", margin: "8px 0 4px" }}>커스텀 도구</h3>
      <div style={{ display: "grid", gap: 8, marginBottom: 8 }}>
        <NaiStyleRestore
          hasToken={naiToken.trim().length > 0}
          queueItems={queueItems}
          onEnqueue={onEnqueueRestore}
        />
        <NaiCensorFolder />
      </div>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        {isAiTool(tool)
          ? DIRECTOR_AI_TOOLS.find((t) => t.id === tool)?.desc
          : LOCAL_TOOL_LABELS.find((t) => t.id === tool)?.desc}
        {isAiTool(tool) && selectedCost != null && (
          <>
            {" "}
            · 예상 비용:{" "}
            {selectedCost === 0 ? "무료" : `Anlas ${selectedCost} 차감`}
          </>
        )}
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
          const f = e.dataTransfer.files?.[0];
          if (f) void loadFile(f);
        }}
        style={{
          position: "relative",
          minHeight: 320,
          height: "52vh",
          border: dragOver ? "2px dashed #333" : "1px solid #ccc",
          borderRadius: 4,
          background: "var(--nai-paper)",
          overflow: "hidden",
        }}
      >
        {current ? (
          <ZoomableImageStage src={current.dataUrl} width={current.width} height={current.height}>
            {isResult && (
              <span
                style={{
                  position: "absolute",
                  left: 12,
                  top: 12,
                  borderRadius: 999,
                  background: "#1a56db",
                  padding: "2px 10px",
                  fontSize: 11,
                  fontWeight: 600,
                  color: "#fff",
                  zIndex: 20,
                }}
              >
                결과
              </span>
            )}
            <div
              style={{
                position: "absolute",
                bottom: 16,
                left: "50%",
                zIndex: 20,
                display: "flex",
                transform: "translateX(-50%)",
                alignItems: "center",
                gap: 4,
                borderRadius: 999,
                border: "1px solid #ddd",
                background: "rgba(255,255,255,0.85)",
                padding: 4,
              }}
            >
              <button onClick={handleClear} title="지우기" style={{ border: "none", background: "none", cursor: "pointer", fontSize: 15, padding: "4px 8px" }}>
                ×
              </button>
              <button
                onClick={handleUndo}
                disabled={!isResult}
                title="이전 이미지로 되돌리기"
                style={{ border: "none", background: "none", cursor: isResult ? "pointer" : "default", fontSize: 15, padding: "4px 8px" }}
              >
                ↩
              </button>
              <span style={{ height: 20, width: 1, background: "var(--nai-line)", margin: "0 2px" }} />
              <button
                onClick={() => fileRef.current?.click()}
                title="다른 이미지 열기"
                style={{ border: "none", background: "none", cursor: "pointer", fontSize: 15, padding: "4px 8px" }}
              >
                ⇪
              </button>
            </div>
          </ZoomableImageStage>
        ) : (
          <div
            style={{
              position: "absolute",
              inset: 8,
              display: "flex",
              cursor: "pointer",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              borderRadius: 8,
              border: "2px dashed #ccc",
              padding: 32,
              color: "var(--nai-faint)",
            }}
            onClick={() => fileRef.current?.click()}
          >
            <p style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>이미지를 여기에 끌어다 놓거나 클릭해서 여세요</p>
            <p style={{ margin: 0, fontSize: 12, opacity: 0.7 }}>
              생성 탭에서 만든 이미지도 Director에서 열 수 있다.
            </p>
          </div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void loadFile(f);
            e.target.value = "";
          }}
        />
      </div>
      {current && (
        <p style={{ fontSize: 12, color: "var(--nai-muted)" }}>
          {current.name} ({current.width}×{current.height})
          {isResult ? " · 결과가 쌓인 상태 (되돌리기 가능)" : ""}
        </p>
      )}

      <div style={{ marginTop: 8, fontSize: 12 }}>
        {isAiTool(tool) && (
          <div>
            {tool === "colorize" && (
              <div style={{ marginBottom: 8 }}>
                <input
                  type="text"
                  value={colorizeOpt.prompt}
                  onChange={(e) => setColorizeOpt({ ...colorizeOpt, prompt: e.target.value })}
                  placeholder="색 안내 프롬프트 (선택)"
                  style={{ width: "100%", padding: 4, marginBottom: 4 }}
                />
                <label>
                  Defry {colorizeOpt.defry}
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={1}
                    value={colorizeOpt.defry}
                    onChange={(e) => setColorizeOpt({ ...colorizeOpt, defry: Number(e.target.value) })}
                    style={{ marginLeft: 4, verticalAlign: "middle" }}
                  />
                </label>
              </div>
            )}
            {tool === "emotion" && (
              <div style={{ marginBottom: 8 }}>
                <label>
                  표정
                  <select
                    value={emotionOpt.emotion}
                    onChange={(e) => setEmotionOpt({ ...emotionOpt, emotion: e.target.value as DirectorEmotion })}
                    style={{ marginLeft: 4, padding: 4 }}
                  >
                    {DIRECTOR_EMOTIONS.map((e) => (
                      <option key={e} value={e}>
                        {e}
                      </option>
                    ))}
                  </select>
                </label>{" "}
                <input
                  type="text"
                  value={emotionOpt.prompt}
                  onChange={(e) => setEmotionOpt({ ...emotionOpt, prompt: e.target.value })}
                  placeholder="추가 프롬프트 (선택)"
                  style={{ padding: 4, marginLeft: 4 }}
                />
                <label style={{ marginLeft: 8 }}>
                  Defry {emotionOpt.defry}
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={1}
                    value={emotionOpt.defry}
                    onChange={(e) => setEmotionOpt({ ...emotionOpt, defry: Number(e.target.value) })}
                    style={{ marginLeft: 4, verticalAlign: "middle" }}
                  />
                </label>
              </div>
            )}
            {!naiToken.trim() && (
              <p style={{ color: "var(--nai-danger-ink)" }}>NAI 토큰을 먼저 입력해 주세요 (생성 탭에서 입력).</p>
            )}
            <button
              onClick={() => void runAiTool(tool)}
              disabled={!current || busy || !naiToken.trim()}
              style={{ padding: "8px 16px", fontWeight: 600 }}
            >
              {busy
                ? "실행 중..."
                : selectedCost == null
                  ? `${selectedAiLabel} 적용`
                  : selectedCost > 0
                    ? `${selectedAiLabel} 적용 (-${selectedCost} Anlas)`
                    : `${selectedAiLabel} 적용 (무료)`}
            </button>
            <p style={{ color: "var(--nai-muted)" }}>
              AI 도구는 이미지를 NovelAI 서버로 보내고 Anlas가 차감된다. 웹 브라우저에서는
              NovelAI 직접 호출(CORS)이 막힐 수 있어 데스크톱 앱(.exe)으로 쓰는 게 좋다.
            </p>
          </div>
        )}
        {tool === "auto-censor" && autoCensorAvailable() && (
          <div>
            <AutoCensorOptions
              labels={censorLabels}
              onLabelsChange={changeCensorLabels}
              thresholdPercent={censorThreshold}
              onThresholdChange={changeCensorThreshold}
            />
            <div style={{ marginTop: 8 }}>
              <button onClick={() => void runAutoCensor()} disabled={!current || censoring !== null}>
                {censoring === "model"
                  ? "모델 받는 중…"
                  : censoring === "detect"
                    ? "검출 중…"
                    : "자동 검열 실행"}
              </button>
              {censorResult && <span style={{ marginLeft: 8, color: "var(--nai-muted)" }}>{censorResult}</span>}
              <p style={{ color: "var(--nai-muted)" }}>
                ONNX 검출 모델로 가릴 곳을 찾는다. 적용하기 전에 검토 화면에서 확인하고 고칠 수 있다.
                모델이 없으면 위에서 URL로 받거나 파일을 올려 주세요.
              </p>
            </div>
          </div>
        )}
        {tool === "mosaic" && (
          <div>
            <button onClick={() => openEditor("mosaic", false)} disabled={!current}>
              모자이크 편집기 열기
            </button>
            <p style={{ color: "var(--nai-muted)" }}>붓으로 칠한 곳만 모자이크한다. 별도 편집 페이지에서 작업한다.</p>
          </div>
        )}
        {tool === "pixelate" && (
          <div>
            <button onClick={() => openEditor("pixelate", false)} disabled={!current}>
              픽셀화 편집기 열기
            </button>
            <p style={{ color: "var(--nai-muted)" }}>이미지 전체를 픽셀 아트로 바꾼다. 도트 크기·색 수·디더링·톤을 고른다.</p>
          </div>
        )}
        {tool === "strip-meta" && (
          <div>
            <button onClick={() => void applyStripMeta()} disabled={!current || busy}>
              메타데이터 제거 적용
            </button>
            <p style={{ color: "var(--nai-muted)" }}>PNG로 다시 인코딩해서 EXIF·NAI 프롬프트 정보를 지운다.</p>
          </div>
        )}
        {tool === "alpha-break" && (
          <div>
            <label>
              배경색
              <select value={alphaBg} onChange={(e) => setAlphaBg(e.target.value as "white" | "black")} style={{ marginLeft: 4, padding: 4 }}>
                <option value="white">흰색</option>
                <option value="black">검은색</option>
              </select>
            </label>{" "}
            <button onClick={() => void applyBreakAlpha()} disabled={!current || busy}>
              알파 깨기 적용
            </button>
            <p style={{ color: "var(--nai-muted)" }}>투명을 배경색으로 합쳐 숨긴 메타데이터를 지운 PNG로 만든다.</p>
          </div>
        )}
        {tool === "artist-tags" && (
          <div>
            <button onClick={() => setArtistOpen(true)} disabled={!current || busy}>
              작가 태그 분석
            </button>
            <p style={{ color: "var(--nai-muted)" }}>
              이미지를 Kaloscope 스타일 분류기(Hugging Face Space)에 보내 그림체가 닮은 작가 태그를 받는다.
              Anlas는 안 쓰고 인터넷이 필요하다.
            </p>
          </div>
        )}
        {tool === "bg-removal-free" && (
          <div>
            <button onClick={() => void runFreeBgRemoval()} disabled={!current || busy}>
              {busy ? "실행 중..." : "배경 제거 (무료) 적용"}
            </button>
            <p style={{ color: "var(--nai-muted)" }}>
              이미지를 공개 Hugging Face Space(BRIA RMBG 2.0, 실패하면 anime-remove-background)에 보내
              배경을 지운다. Anlas는 안 들고 인터넷이 필요하다. 처음 실행할 때만 외부 전송 동의를 받는다.
              전송 전에 생성 정보(프롬프트·시드·스텔스 데이터)를 지운다.
            </p>
          </div>
        )}
      </div>

      {review && current && (
        <CensorReview
          imageBase64={current.base64}
          width={current.width}
          height={current.height}
          initialDetections={review.detections}
          onConfirm={(b64) => {
            setReview(null);
            void applyResult(`data:image/png;base64,${b64}`, "_censored.png", "자동 검열 모자이크를 적용했다.");
          }}
          onCancel={() => setReview(null)}
        />
      )}

      <ArtistTagsDialog
        open={artistOpen}
        imageBase64={current ? current.base64 : null}
        onClose={() => setArtistOpen(false)}
        onAppendToPrompt={(text) => {
          onAppendToPrompt(text);
          setMessage({ text: "아티스트 태그를 생성 프롬프트에 추가했다.", kind: "ok" });
        }}
      />
    </div>
  );
}
