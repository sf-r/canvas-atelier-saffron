// 자동 검열 검토 화면의 계산 (캔버스 없이 시험할 수 있는 부분).
// nais3-personal의 src/renderer/src/lib/censor-review.ts와 동일.
//
// 화면은 "원본 + 모자이크 덧칠" 두 겹으로 다룬다.
// - 원본: 처음 검열하기 전에 보관해 둔 파일
// - 덧칠: 지금 파일에서 원본과 달라진 픽셀만 (자동 모자이크·직접 칠한 곳)
// 덧칠을 지우면 그 자리는 원본이 보이고, 덧칠을 더하면 원본 평균색 모자이크가 칠해진다.

export interface Point {
  x: number;
  y: number;
}

/**
 * 원본과 지금 그림을 비교해 달라진 픽셀만 남긴 덧칠 (RGBA).
 * PNG가 아닌 형식으로 저장돼 생긴 아주 작은 차이는 무시한다.
 */
export function overlayFromDiff(
  original: Uint8ClampedArray,
  current: Uint8ClampedArray,
  tolerance = 24,
): Uint8ClampedArray<ArrayBuffer> {
  const overlay = new Uint8ClampedArray(current.length);
  for (let i = 0; i < current.length; i += 4) {
    const diff =
      Math.abs(current[i] - original[i]) +
      Math.abs(current[i + 1] - original[i + 1]) +
      Math.abs(current[i + 2] - original[i + 2]) +
      Math.abs(current[i + 3] - original[i + 3]);
    if (diff <= tolerance) continue;
    overlay[i] = current[i];
    overlay[i + 1] = current[i + 1];
    overlay[i + 2] = current[i + 2];
    overlay[i + 3] = current[i + 3];
  }
  return overlay;
}

/** 덧칠이 하나도 없는지 (다 지웠으면 원본으로 되돌린다) */
export function overlayIsEmpty(overlay: Uint8ClampedArray): boolean {
  for (let i = 3; i < overlay.length; i += 4) if (overlay[i] !== 0) return false;
  return true;
}

/** 칸(모자이크 셀)의 왼쪽 위 좌표 목록 */
export type Cells = Array<[number, number]>;

/** 붓(원) 아래에 걸치는 칸들 */
export function cellsInCircle(
  center: Point,
  radius: number,
  cell: number,
  width: number,
  height: number,
): Cells {
  const cells: Cells = [];
  const x0 = Math.max(0, Math.floor((center.x - radius) / cell) * cell);
  const y0 = Math.max(0, Math.floor((center.y - radius) / cell) * cell);
  const x1 = Math.min(width, center.x + radius);
  const y1 = Math.min(height, center.y + radius);
  for (let y = y0; y < y1; y += cell)
    for (let x = x0; x < x1; x += cell) {
      // 원과 칸이 겹치는지 — 칸에서 원 중심에 가장 가까운 점까지의 거리
      const nx = Math.max(x, Math.min(center.x, x + cell));
      const ny = Math.max(y, Math.min(center.y, y + cell));
      if (Math.hypot(nx - center.x, ny - center.y) <= radius) cells.push([x, y]);
    }
  return cells;
}

/** 점이 다각형 안에 있는지 (짝홀 규칙) */
export function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

/**
 * 그물(손으로 그린 닫힌 영역) 안에 드는 칸들 — 칸 가운데가 영역 안이면 포함.
 * 칸보다 작게 그렸으면 그린 곳이 걸친 칸을 칠한다.
 */
export function cellsInPolygon(
  polygon: readonly Point[],
  cell: number,
  width: number,
  height: number,
): Cells {
  if (polygon.length === 0) return [];
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const minX = Math.max(0, Math.floor(Math.min(...xs) / cell) * cell);
  const minY = Math.max(0, Math.floor(Math.min(...ys) / cell) * cell);
  const maxX = Math.min(width, Math.max(...xs));
  const maxY = Math.min(height, Math.max(...ys));
  const cells: Cells = [];
  if (polygon.length >= 3)
    for (let y = minY; y < maxY; y += cell)
      for (let x = minX; x < maxX; x += cell)
        if (pointInPolygon({ x: x + cell / 2, y: y + cell / 2 }, polygon)) cells.push([x, y]);
  if (cells.length > 0) return cells;
  // 아주 작게 그렸으면 선이 지나간 칸
  const seen = new Set<string>();
  for (const p of polygon) {
    const x = Math.floor(Math.min(Math.max(p.x, 0), width - 1) / cell) * cell;
    const y = Math.floor(Math.min(Math.max(p.y, 0), height - 1) / cell) * cell;
    const key = `${x},${y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cells.push([x, y]);
  }
  return cells;
}

/** 원본에서 칸 하나의 평균색 [r, g, b, a(0~1)] */
export function cellColor(
  original: Uint8ClampedArray,
  px: number,
  py: number,
  cell: number,
  width: number,
  height: number,
): [number, number, number, number] {
  const xEnd = Math.min(px + cell, width);
  const yEnd = Math.min(py + cell, height);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let n = 0;
  for (let y = py; y < yEnd; y++)
    for (let x = px; x < xEnd; x++) {
      const i = (y * width + x) * 4;
      // 색은 불투명도만큼 — 투명 배경의 (0,0,0) 픽셀이 섞여 테두리가 검게 되지 않게
      const alpha = original[i + 3];
      r += original[i] * alpha;
      g += original[i + 1] * alpha;
      b += original[i + 2] * alpha;
      a += alpha;
      n++;
    }
  if (n === 0 || a === 0) return [0, 0, 0, 0];
  return [Math.round(r / a), Math.round(g / a), Math.round(b / a), a / n / 255];
}

/**
 * 원본 위에 모자이크를 얹어 저장할 픽셀을 만든다.
 * 모자이크가 있는 픽셀은 색을 모자이크 색으로만 — 반투명한 칸(투명 배경 그림의 외곽)에서도
 * 원본 무늬가 비쳐 보이지 않게. 투명도는 원본 그대로라 투명 배경은 투명하게 남고
 * 모자이크가 그림 모양 밖으로 번지지 않는다. 모자이크가 없는 픽셀은 원본 그대로.
 */
export function composeCensor(
  original: Uint8ClampedArray,
  overlay: Uint8ClampedArray,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(original.length);
  for (let i = 0; i < original.length; i += 4) {
    if (overlay[i + 3] === 0 || original[i + 3] === 0) {
      out[i] = original[i];
      out[i + 1] = original[i + 1];
      out[i + 2] = original[i + 2];
      out[i + 3] = original[i + 3];
      continue;
    }
    out[i] = overlay[i];
    out[i + 1] = overlay[i + 1];
    out[i + 2] = overlay[i + 2];
    out[i + 3] = original[i + 3];
  }
  return out;
}
