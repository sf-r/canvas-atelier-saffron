// fflate 스트리밍 ZIP — nais3의 writeZipFile(yazl)과 같은 역할, 브라우저/Tauri용 적응.
// nais3는 Electron main에서 파일 1개씩 디스크에서 읽어 임시 파일에 쓰고, 끝난 뒤 rename한다
// (src/main/zip-writer.ts — 메모리는 읽기 버퍼 1개 수준, 실패하면 부분 파일은 남지 않는다).
// 여기는 Blob을 1MB씩 잘라 ZipPassThrough(무압축 — PNG는 이미 압축돼 있어
// nais3의 compress:false와 동일)로 흘려보내고, 나온 청크를 sink에 바로 쓴다.
// 전체 아카이브를 메모리에 쌓지 않는다.

import { Zip, ZipPassThrough } from "fflate";

/** streamZipBlobs에 넣을 원본 1개 — 이름 + Blob. 바이트는 스트리밍 중에 1MB씩 읽는다. */
export interface ZipBlobSource {
  name: string;
  blob: ZipBlobLike;
}

/** Blob의 최소 모양 — 브라우저 Blob 그대로, 테스트에선 가짜로 대체한다. */
export interface ZipBlobLike {
  readonly size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/** ZIP 청크를 받는 쪽 — 파일에 바로 쓰거나(스트리밍 저장) 모았다가 다운로드한다. */
export interface ZipChunkSink {
  write(chunk: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
}

/** 한 번에 읽는 원본 조각. 메모리는 조각 1개 + fflate 청크 1개 수준으로 유지된다. */
export const ZIP_STREAM_SLICE_BYTES = 1024 * 1024;

/**
 * 스트리밍 ZIP 생성. 역압(backpressure)이 있다: 한 조각을 밀어넣은 뒤 그 청크가
 * sink에 쓰일 때까지 다음 조각을 읽지 않으므로, sink가 느려도 메모리가 불어나지 않는다.
 * 실패하면 그 즉시 멈추고 예외를 던진다 — 호출한 쪽이 부분 파일을 치운다.
 */
export async function streamZipBlobs(
  sources: ZipBlobSource[],
  sink: ZipChunkSink,
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  let writeQueue: Promise<void> = Promise.resolve();
  let failed: Error | null = null;
  let finished: () => void = () => {};
  const donePromise = new Promise<void>((resolve) => {
    finished = resolve;
  });
  const failAndStop = (e: unknown): void => {
    if (failed) return;
    failed = e instanceof Error ? e : new Error(String(e));
    zip.terminate();
    finished();
  };
  const zip = new Zip((err, chunk, final) => {
    if (failed) return;
    if (err) {
      failAndStop(err);
      return;
    }
    if (chunk && chunk.length > 0) {
      const data = chunk;
      writeQueue = writeQueue
        .then(async () => {
          if (failed) return;
          await sink.write(data);
        })
        .catch((e: unknown) => {
          failAndStop(e);
        });
    }
    if (final) {
      writeQueue
        .then(async () => {
          if (!failed) await sink.close();
        })
        .then(
          () => finished(),
          (e: unknown) => {
            failAndStop(e);
          },
        );
    }
  });
  try {
    for (let i = 0; i < sources.length; i++) {
      if (failed) break;
      const entry = new ZipPassThrough(sources[i].name);
      zip.add(entry);
      const size = sources[i].blob.size;
      if (size === 0) {
        entry.push(new Uint8Array(0), true);
      } else {
        for (let off = 0; off < size; off += ZIP_STREAM_SLICE_BYTES) {
          if (failed) break;
          const end = Math.min(off + ZIP_STREAM_SLICE_BYTES, size);
          const slice = new Uint8Array(await sources[i].blob.slice(off, end).arrayBuffer());
          entry.push(slice, end >= size);
          await writeQueue;
        }
      }
      onProgress?.(i + 1, sources.length);
    }
    if (!failed) zip.end();
    await donePromise;
    if (failed) throw failed;
    return sources.length;
  } catch (e) {
    zip.terminate();
    throw e;
  }
}
