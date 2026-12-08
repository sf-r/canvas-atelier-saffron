// 생성 이미지 저장 — Tauri면 지정 폴더/저장 다이얼로그, 웹이면 다운로드.
// 설정(settings.ts)의 이미지 저장 폴더와 연결한다.
// Tauri 플러그인이 없거나 실패하면 다운로드로 떨어뜨리고, 호출한 쪽에 그렇게 알린다.

export type SaveMethod = "tauri-folder" | "tauri-dialog" | "download";

export interface SaveResult {
  method: SaveMethod;
  /** Tauri로 저장했을 때의 전체 경로. 다운로드면 비움. */
  path?: string;
}

/** Tauri 데스크톱 앱 안에서 도는지 (webview에 Tauri 내부 객체가 있다). */
export function isTauri(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  return "__TAURI_INTERNALS__" in w || "__TAURI__" in w;
}

/**
 * 이미지 한 장을 저장한다.
 * - Tauri + 폴더 지정됨: 그 폴더에 바로 저장 (다이얼로그 없음).
 * - Tauri + 폴더 미지정: 저장 다이얼로그를 띄워 고른 곳에 저장.
 * - 웹 또는 Tauri 저장 실패: 브라우저 다운로드로 떨어뜨린다.
 */
export async function saveImageBlob(
  blob: Blob,
  filename: string,
  folder?: string,
): Promise<SaveResult> {
  if (isTauri()) {
    try {
      const [{ save }, { writeFile }, { join }] = await Promise.all([
        import("@tauri-apps/plugin-dialog"),
        import("@tauri-apps/plugin-fs"),
        import("@tauri-apps/api/path"),
      ]);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (folder && folder.trim()) {
        const path = await join(folder.trim(), filename);
        await writeFile(path, bytes);
        return { method: "tauri-folder", path };
      }
      const picked = await save({ defaultPath: filename });
      if (!picked) throw new Error("cancelled");
      await writeFile(picked, bytes);
      return { method: "tauri-dialog", path: picked };
    } catch (e) {
      // 사용자가 다이얼로그를 취소했으면 조용히 다운로드로 떨어뜨리지 않고 그대로 알린다.
      if (e instanceof Error && e.message === "cancelled") {
        throw new Error("cancelled");
      }
      // 플러그인이 없거나 실패하면 다운로드로 폴백한다.
    }
  }
  const { downloadBlob } = await import("./director");
  downloadBlob(blob, filename);
  return { method: "download" };
}

/** Tauri 저장 다이얼로그로 폴더를 고른다. 웹이면 null (텍스트 입력으로 받는다). */
export async function pickImageFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked === "string") return picked;
    return null;
  } catch {
    return null;
  }
}

export function saveMethodLabel(result: SaveResult): string {
  if (result.method === "tauri-folder") return `지정 폴더에 저장했다 (${result.path ?? ""})`;
  if (result.method === "tauri-dialog") return `저장했다 (${result.path ?? ""})`;
  return "다운로드로 저장했다 (지정 폴더 저장은 데스크톱 앱에서 된다).";
}
