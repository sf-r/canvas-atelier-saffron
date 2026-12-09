// 검열(흰칠·모자이크·자동 검열) 결과를 저장할 때 손대지 않은 픽셀은 원본 파일 그대로 둔다.
// nais3-personal의 src/renderer/src/lib/keep-original-pixels.ts와 동일.
//
// 편집기는 캔버스에 그림을 그려 PNG로 꺼낸다. 캔버스는 알파를 곱해(premultiplied) 들고 있어서,
// 투명 배경 그림의 반투명 픽셀(외곽선·머리카락·그림자)은 한 번 그렸다 꺼내기만 해도 색이 바뀐다.
// 그래서 원본을 같은 캔버스 과정으로 한 번 돌려 본 결과와 편집 결과를 비교해,
// 같은 픽셀(= 편집하지 않은 곳)은 원본 픽셀로 되돌리고 달라진 곳만 편집 결과를 쓴다.
//
// 원본이 여럿이면(지금 파일, 처음 검열하기 전 원본) 앞에서부터 맞는 쪽을 쓴다 —
// 검열 고치기에서 모자이크를 지운 곳은 처음 원본으로 정확히 돌아간다.
// PNG가 아니거나 크기가 다르면 편집 결과를 그대로 돌려준다.

import { decodePng, encodePng } from "./pngPixels";

/** 이보다 큰 그림은 건너뛴다 (메모리·시간) */
const MAX_PIXELS = 40_000_000;

function bytesOf(base64: string): Uint8Array {
  const binary = atob(base64.replace(/^data:[^,]+,/, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** 편집기와 같은 과정(그림 → 캔버스 → PNG)을 한 번 거친 픽셀 */
async function throughCanvas(
  bytes: Uint8Array,
  width: number,
  height: number,
): Promise<{ data: Uint8ClampedArray<ArrayBuffer> } | null> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
  try {
    if (bitmap.width !== width || bitmap.height !== height) return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return png ? decodePng(new Uint8Array(await png.arrayBuffer())) : null;
  } finally {
    bitmap.close();
  }
}

export async function keepOriginalPixels(
  editedBase64: string,
  originalsBase64: readonly (string | null | undefined)[],
): Promise<string> {
  try {
    const edited = decodePng(bytesOf(editedBase64));
    if (!edited || edited.width * edited.height > MAX_PIXELS) return editedBase64;
    const sources: { exact: Uint8ClampedArray<ArrayBuffer>; viaCanvas: Uint8ClampedArray<ArrayBuffer> }[] = [];
    for (const original of originalsBase64) {
      if (!original) continue;
      const bytes = bytesOf(original);
      const exact = decodePng(bytes);
      if (!exact || exact.width !== edited.width || exact.height !== edited.height) continue;
      const viaCanvas = await throughCanvas(bytes, edited.width, edited.height);
      if (viaCanvas) sources.push({ exact: exact.data, viaCanvas: viaCanvas.data });
    }
    if (sources.length === 0) return editedBase64;
    const out = edited.data.slice();
    const data = edited.data;
    let restored = 0;
    for (let i = 0; i < data.length; i += 4) {
      for (const source of sources) {
        const v = source.viaCanvas;
        if (
          data[i] === v[i] &&
          data[i + 1] === v[i + 1] &&
          data[i + 2] === v[i + 2] &&
          data[i + 3] === v[i + 3]
        ) {
          out[i] = source.exact[i];
          out[i + 1] = source.exact[i + 1];
          out[i + 2] = source.exact[i + 2];
          out[i + 3] = source.exact[i + 3];
          restored++;
          break;
        }
      }
    }
    if (restored === 0) return editedBase64;
    return base64Of(encodePng({ width: edited.width, height: edited.height, data: out }));
  } catch (error) {
    console.warn("[canvas-atelier] 원본 픽셀 되돌리기 실패 — 편집 결과를 그대로 저장합니다", error);
    return editedBase64;
  }
}
