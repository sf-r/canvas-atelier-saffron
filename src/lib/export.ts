// export v2 JSON 뼈대 (스텁).
// 실제 내보내기/가져오기 로직은 다음 단계에서 구현한다.

export interface ExportV2Canvas {
  exportVersion: number;
  exportedAt: string;
  sourceContentOid: string;
  sourceCanvasOid: string;
  bucketRegion: string;
  canvas: Record<string, unknown>;
  storyChat: Record<string, unknown>;
  nodes: unknown[];
  connections: unknown[];
  annotations: unknown[];
  metadataSet: Record<string, unknown>;
}

export function buildExportV2(
  nodes: unknown[],
  connections: unknown[],
): ExportV2Canvas {
  return {
    exportVersion: 2,
    exportedAt: new Date().toISOString(),
    // 서버 발급 ID는 신규 캔버스에서 반드시 빈 문자열로 둔다.
    sourceContentOid: "",
    sourceCanvasOid: "",
    bucketRegion: "ap-northeast-2",
    canvas: {
      canvasLanguage: "ko",
      compilerVersion: 3,
      imageTaggingMethod: 2,
      embeddingService: "openrouter",
      embeddingModel: "qwen/qwen3-embedding-8b",
      useKRJPGuidelines: false,
      tagCategorization: {
        categories: [],
        unassigned: [],
        byTag: {},
        categoryDescriptions: {},
      },
    },
    storyChat: { advancedSettings: "" },
    nodes,
    connections,
    annotations: [],
    metadataSet: {},
  };
}

// 이미지 노드: 이 앱에서는 연결과 이미지 태그만 미리 만든다.
// images[] 항목은 업로드된 이미지 해시를 가리키므로, 새 캔버스에서는 빈 배열로 둔다.
// 실제 이미지는 Rplay 스토리 엔진에서 넣는다.
export const EMPTY_IMAGE_NODE_IMAGES: unknown[] = [];
