// Director 도구 — 브라우저 로컬에서만 동작하는 무료 도구.
// nais3-personal의 디렉터 모드(src/renderer/src/components/director-mode.tsx) 툴 목록을 참고했다:
// 로컬(무료) 그룹만 가져온다 — 자동 검열, 모자이크, 픽셀화, 메타데이터 제거, 알파 깨기, 아티스트 태그.
// Anlas를 쓰는 AI 디렉터 툴(업스케일, 배경 제거, 선화 등)은 넣지 않는다.
// 서버 저장 없음. 개인 작품 데이터는 들어 있지 않다.
//
// 구현 방식 (nais3-personal의 src/renderer/src/lib/png-cleanup.ts와 같은 갈래):
// - 메타데이터 제거: 캔버스로 다시 그려 PNG로 인코딩하면 EXIF·NAI 텍스트 청크가 자연히 빠진다.
// - 알파 깨기: 불투명 배경 위에 합쳐 PNG로 인코딩하면 알파(숨긴 메타데이터 포함)가 사라진다.
// - 자동 검열: nais3-personal은 ONNX 검출 모델을 Worker에서 받아 쓰지만, 이 앱은
//   백엔드가 없으므로 피부색 휴리스틱 검출 + 모자이크로 대체한다. 완벽하지 않으니
//   모자이크 편집기로 붓 보완을 할 수 있게 했다 (화면에도 그렇게 안내한다).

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

/** 전체 픽셀화 — 작게 줄였다가 스무딩 없이 키운다. */
export async function pixelateImage(dataUrl: string, block: number): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.ceil(img.naturalWidth / block));
  small.height = Math.max(1, Math.ceil(img.naturalHeight / block));
  const sctx = small.getContext("2d")!;
  sctx.drawImage(img, 0, 0, small.width, small.height);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
  return blobToDataUrl(await canvasBlob(canvas, "image/png"));
}

/** 지정한 사각형 영역만 모자이크 처리한다 (붓으로 칠한 영역용). */
export async function mosaicRegions(dataUrl: string, regions: Rect[], block: number): Promise<string> {
  const { canvas, ctx } = await drawToCanvas(dataUrl);
  for (const r of regions) {
    const x = Math.max(0, Math.floor(r.x));
    const y = Math.max(0, Math.floor(r.y));
    const w = Math.min(canvas.width - x, Math.ceil(r.w));
    const h = Math.min(canvas.height - y, Math.ceil(r.h));
    if (w <= 0 || h <= 0) continue;
    const small = document.createElement("canvas");
    small.width = Math.max(1, Math.ceil(w / block));
    small.height = Math.max(1, Math.ceil(h / block));
    const sctx = small.getContext("2d")!;
    sctx.drawImage(canvas, x, y, w, h, 0, 0, small.width, small.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
    ctx.imageSmoothingEnabled = true;
  }
  return blobToDataUrl(await canvasBlob(canvas, "image/png"));
}

// --- 자동 검열 (피부색 휴리스틱) ---

/** 피부색인지 판정한다 (YCbCr 범위 규칙 — 고전적인 휴리스틱이다). */
export function isSkinPixel(r: number, g: number, b: number): boolean {
  if (!(r > 95 && g > 40 && b > 20 && r > g && r > b)) return false;
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 80 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/**
 * 피부색 영역을 격자 단위로 찾아 사각형으로 묶어 돌려준다.
 * ONNX 검출 모델이 아니라 휴리스틱이라 완벽하지 않다 — 모자이크 편집기로 보완한다.
 */
export async function detectSkinRegions(dataUrl: string, cell = 16): Promise<Rect[]> {
  const { canvas } = await drawToCanvas(dataUrl);
  const maxSide = 160;
  const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  const sw = Math.max(1, Math.round(canvas.width * scale));
  const sh = Math.max(1, Math.round(canvas.height * scale));
  const small = document.createElement("canvas");
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext("2d", { willReadFrequently: true })!;
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const { data } = sctx.getImageData(0, 0, sw, sh);
  const cols = Math.ceil(sw / cell);
  const rows = Math.ceil(sh / cell);
  const marked = new Array<boolean>(cols * rows).fill(false);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let skin = 0;
      let total = 0;
      for (let y = row * cell; y < Math.min(sh, (row + 1) * cell); y += 2) {
        for (let x = col * cell; x < Math.min(sw, (col + 1) * cell); x += 2) {
          const i = (y * sw + x) * 4;
          total++;
          if (isSkinPixel(data[i], data[i + 1], data[i + 2])) skin++;
        }
      }
      if (total > 0 && skin / total > 0.25) marked[row * cols + col] = true;
    }
  }
  // 가로로 이어진 칸을 사각형으로 묶는다.
  const rects: Rect[] = [];
  const seen = new Array<boolean>(cols * rows).fill(false);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (!marked[row * cols + col] || seen[row * cols + col]) continue;
      let endCol = col;
      while (endCol + 1 < cols && marked[row * cols + endCol + 1]) endCol++;
      // 아래 행도 같은 구간이 이어지면 세로로 묶는다.
      let endRow = row;
      outer: while (endRow + 1 < rows) {
        for (let c = col; c <= endCol; c++) {
          if (!marked[(endRow + 1) * cols + c]) break outer;
        }
        endRow++;
      }
      for (let r = row; r <= endRow; r++) {
        for (let c = col; c <= endCol; c++) seen[r * cols + c] = true;
      }
      rects.push({
        x: (col * cell) / scale,
        y: (row * cell) / scale,
        w: ((endCol - col + 1) * cell) / scale,
        h: ((endRow - row + 1) * cell) / scale,
      });
    }
  }
  return rects;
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
