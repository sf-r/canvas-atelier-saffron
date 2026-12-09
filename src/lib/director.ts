// Director 도구 — 브라우저 로컬에서만 동작하는 무료 도구.
// nais3-personal의 디렉터 모드(src/renderer/src/components/director-mode.tsx) 툴 목록을 참고했다:
// 로컬(무료) 그룹만 가져온다 — 자동 검열, 모자이크, 픽셀화, 메타데이터 제거, 알파 깨기, 아티스트 태그.
// Anlas를 쓰는 AI 디렉터 툴(업스케일, 배경 제거, 선화 등)은 넣지 않는다.
// 서버 저장 없음. 개인 작품 데이터는 들어 있지 않다.
//
// 구현 방식 (nais3-personal의 src/renderer/src/lib/png-cleanup.ts와 같은 갈래):
// - 메타데이터 제거: 캔버스로 다시 그려 PNG로 인코딩하면 EXIF·NAI 텍스트 청크가 자연히 빠진다.
// - 알파 깨기: 불투명 배경 위에 합쳐 PNG로 인코딩하면 알파(숨긴 메타데이터 포함)가 사라진다.
// - 자동 검열: ONNX 검출 모델로 검출한다 (src/lib/autoCensor.ts).
//   모델은 사용자가 URL로 받거나 .onnx 파일을 직접 올려 IndexedDB에 저장한다.
// - 모자이크: 모자이크 편집기에서 원본 평균색 셀로 칠한다 (src/lib/autoCensor.ts mosaicBox).
// - 픽셀화: 도트화 알고리즘으로 변환한다 (src/lib/pixelate.ts).

export interface LoadedImage {
  dataUrl: string;
  /** data: 접두어를 뗀 base64. */
  base64: string;
  width: number;
  height: number;
  name: string;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function base64OfDataUrl(dataUrl: string): string {
  return dataUrl.replace(/^data:[^,]+,/, "");
}

export function dataUrlOfBase64(base64: string, mime = "image/png"): string {
  return `data:${mime};base64,${base64}`;
}

export function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("이미지를 읽지 못했다."));
    img.src = dataUrl;
  });
}

export function imageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return loadImageElement(dataUrl).then((img) => ({ width: img.naturalWidth, height: img.naturalHeight }));
}

/** 파일을 읽어 LoadedImage로 만든다 (nais3-personal 디렉터의 파일 불러오기와 같은 방식). */
export async function loadImageFile(file: File): Promise<LoadedImage> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("파일을 읽지 못했다."));
    reader.readAsDataURL(file);
  });
  const { width, height } = await imageDimensions(dataUrl);
  return { dataUrl, base64: base64OfDataUrl(dataUrl), width, height, name: file.name };
}

export function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("이미지를 만들지 못했다."))),
      type,
      quality,
    );
  });
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("이미지를 읽지 못했다."));
    reader.readAsDataURL(blob);
  });
}

async function drawToCanvas(dataUrl: string): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
  const img = await loadImageElement(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return { canvas, ctx };
}

/** 메타데이터 제거 — 캔버스로 다시 그려 PNG로 인코딩한다 (EXIF·NAI 프롬프트 청크가 빠진다). */
export async function stripMetadata(dataUrl: string): Promise<string> {
  const { canvas } = await drawToCanvas(dataUrl);
  return blobToDataUrl(await canvasBlob(canvas, "image/png"));
}

/** 알파 깨기 — 불투명 배경(흰색/검은색) 위에 합쳐 PNG로 인코딩한다. */
export async function breakAlpha(dataUrl: string, background: "white" | "black"): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = background === "white" ? "#ffffff" : "#000000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  return blobToDataUrl(await canvasBlob(canvas, "image/png"));
}

// --- 포맷 변환 (nais3-personal /director 포맷 변환과 같은 선택지) ---

export type ImageFormat = "png" | "webp" | "jpeg";

export const FORMAT_LABELS: Record<ImageFormat, string> = {
  png: "PNG",
  webp: "WebP",
  jpeg: "JPEG",
};

export interface ConvertOptions {
  format: ImageFormat;
  /** JPEG/WebP 품질 0.1~1.0 (기본 0.92). PNG는 무시한다. */
  quality: number;
  /** JPEG 배경색 (투명 이미지를 JPEG로 바꿀 때). */
  jpegBackground: "white" | "black";
}

/** 한 장을 다른 포맷으로 바꾼다. JPEG는 투명을 배경색으로 채운다. */
export async function convertImage(dataUrl: string, opts: ConvertOptions): Promise<Blob> {
  const img = await loadImageElement(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  if (opts.format === "jpeg") {
    ctx.fillStyle = opts.jpegBackground === "white" ? "#ffffff" : "#000000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0);
  const type = opts.format === "jpeg" ? "image/jpeg" : `image/${opts.format}`;
  return canvasBlob(canvas, type, opts.format === "png" ? undefined : opts.quality);
}

/** 변환 후 파일 이름 — 확장자만 바꾼다. */
export function convertedFilename(name: string, format: ImageFormat): string {
  const base = name.replace(/\.[^.]+$/, "") || "image";
  return `${base}.${format === "jpeg" ? "jpg" : format}`;
}

/** 브라우저 다운로드로 파일을 떨어뜨린다 (웹 환경·Tauri 폴백 공통). */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
