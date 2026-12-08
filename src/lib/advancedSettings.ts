// 캔버스 고급 설정 (Advanced Settings).
// MCP update_advanced_settings와 같은 항목들 + Rplay 고급 설정 화면의 항목들.
// MCP를 직접 호출하지 않는다. 앱 안에만 저장하고, JSON 내보내기(export v2)의
// storyChat.advancedSettings / 스토리 노드 metadata.advancedSettings /
// canvas.imageTaggingMethod에 들어간다.

export interface AdvancedSettings {
  /** 프롬프트 입력 확장 단계 (0~10). 0 = OFF. */
  promptInputExpansionSteps: number;
  disableDynamicMemory: boolean;
  disableAutoPlotCompression: boolean;
  disableMacroPromptInjections: boolean;
  disableDefaultContentPolicy: boolean;
  disableNarrativeInstructions: boolean;
  disableEmotionImageCue: boolean;
  disableSituationImageCue: boolean;
  disableDefaultOutputSpecification: boolean;
  /** 이미지 태그 방식: 1 또는 2. */
  imageTaggingMethod: 1 | 2;
}

export const DEFAULT_ADVANCED_SETTINGS: AdvancedSettings = {
  promptInputExpansionSteps: 0,
  disableDynamicMemory: false,
  disableAutoPlotCompression: false,
  disableMacroPromptInjections: false,
  disableDefaultContentPolicy: false,
  disableNarrativeInstructions: false,
  disableEmotionImageCue: false,
  disableSituationImageCue: false,
  disableDefaultOutputSpecification: false,
  imageTaggingMethod: 2,
};

/** 스토리 노드 중요 정보(coreContext) 기본 토큰 한도 (확장 0단계일 때). */
export const STORY_CORE_CONTEXT_BASE_LIMIT = 4300;

/** 프롬프트 입력 확장 1단계당 늘어나는 스토리 중요 정보 토큰 한도. */
export const CORE_CONTEXT_TOKENS_PER_STEP = 1200;

/** 프롬프트 입력 확장 단계를 적용한 스토리 중요 정보 유효 토큰 한도.
 *  유효 한도 = 4300 + 단계 × 1200 (0단계면 4300). 다른 노드 타입의 한도는
 *  바뀌지 않는다. */
export function storyCoreContextLimit(promptInputExpansionSteps: number): number {
  const steps = Math.floor(Number(promptInputExpansionSteps) || 0);
  const clamped = Math.min(10, Math.max(0, Number.isFinite(steps) ? steps : 0));
  return STORY_CORE_CONTEXT_BASE_LIMIT + clamped * CORE_CONTEXT_TOKENS_PER_STEP;
}

/** 저장된 값을 읽을 때 범위를 정리한다 (확장 0~10 정수, 태그 방식 1 또는 2, 나머지는 boolean). */
export function sanitizeAdvancedSettings(raw: unknown): AdvancedSettings {
  const r = (raw ?? {}) as Partial<AdvancedSettings>;
  const steps = Math.floor(Number(r.promptInputExpansionSteps) || 0);
  return {
    promptInputExpansionSteps: Math.min(10, Math.max(0, Number.isFinite(steps) ? steps : 0)),
    disableDynamicMemory: r.disableDynamicMemory === true,
    disableAutoPlotCompression: r.disableAutoPlotCompression === true,
    disableMacroPromptInjections: r.disableMacroPromptInjections === true,
    disableDefaultContentPolicy: r.disableDefaultContentPolicy === true,
    disableNarrativeInstructions: r.disableNarrativeInstructions === true,
    disableEmotionImageCue: r.disableEmotionImageCue === true,
    disableSituationImageCue: r.disableSituationImageCue === true,
    disableDefaultOutputSpecification: r.disableDefaultOutputSpecification === true,
    imageTaggingMethod: r.imageTaggingMethod === 1 ? 1 : 2,
  };
}

/** 패널에 보여줄 제목/설명 (사용자가 준 문구는 그대로 쓴다). */
export const ADVANCED_SETTING_TEXT: Record<string, { title: string; description: string }> = {
  promptInputExpansionSteps: {
    title: "프롬프트 입력 확장",
    description:
      "스토리 노드의 핵심 정보 입력 토큰 한계를 늘립니다. 사용 시 비용이 증가할 수 있습니다. 1단계당 모든 스토리 노드의 중요 정보 토큰 한도가 1200토큰씩 늘어납니다.",
  },
  disableDynamicMemory: {
    title: "정보 관리 비활성화",
    description: "시스템이 대화 메모리를 자동으로 관리하지 않도록 합니다.",
  },
  disableAutoPlotCompression: {
    title: "자동 줄거리 압축 비활성화",
    description: "시스템이 줄거리를 자동으로 압축하지 않도록 합니다.",
  },
  disableMacroPromptInjections: {
    title: "매크로 프롬프트 삽입 비활성화",
    description: "매크로 프롬프트(로어북) 내용을 프롬프트에 자동으로 넣지 않도록 합니다.",
  },
  disableDefaultContentPolicy: {
    title: "기본 콘텐츠 정책 비활성화",
    description: "기본 콘텐츠 정책을 프롬프트에 넣지 않도록 합니다.",
  },
  disableNarrativeInstructions: {
    title: "서사 지침 비활성화",
    description: "기본 서사 지침을 프롬프트에 넣지 않도록 합니다.",
  },
  disableEmotionImageCue: {
    title: "감정 이미지 큐 비활성화",
    description: "인물의 감정에 맞는 이미지를 고르는 안내를 프롬프트에 넣지 않도록 합니다.",
  },
  disableSituationImageCue: {
    title: "상황 이미지 큐 비활성화",
    description: "상황에 맞는 이미지를 고르는 안내를 프롬프트에 넣지 않도록 합니다.",
  },
  disableDefaultOutputSpecification: {
    title: "기본 출력 명세 비활성화",
    description:
      "AI에게 주는 출력 지침을 짧게 줄입니다. 감정·상황 이미지 큐가 둘 다 켜져 있을 때만 효과가 있습니다.",
  },
  imageTaggingMethod: {
    title: "이미지 태그 방식",
    description: "1: 이미지당 설명 + 최대 3개 태그, 2: 최대 7개 태그.",
  },
};

/** export v2 storyChat.advancedSettings에 들어가는 JSON 문자열 (ADV_CANVAS, 13개 키).
 *  키 순서는 기존 ADV_CANVAS_SETTINGS와 같아서, 기본값일 때는 기존 내보내기와
 *  문자열이 똑같이 나온다. liteMode와 구버전 3개 키는 false로 고정한다. */
export function buildAdvCanvasSettingsJson(adv: AdvancedSettings): string {
  return JSON.stringify({
    disableDynamicMemory: adv.disableDynamicMemory,
    disableAutoPlotCompression: adv.disableAutoPlotCompression,
    disableMacroPromptInjections: adv.disableMacroPromptInjections,
    disableDefaultContentPolicy: adv.disableDefaultContentPolicy,
    disableNarrativeInstructions: adv.disableNarrativeInstructions,
    disableEmotionImageCue: adv.disableEmotionImageCue,
    disableSituationImageCue: adv.disableSituationImageCue,
    liteMode: false,
    promptInputExpansionSteps: adv.promptInputExpansionSteps,
    disableDefaultSystemInstructions: false,
    disableDefaultOutputSpecification: adv.disableDefaultOutputSpecification,
    disableDialogueCue: false,
    disableNarrationCue: false,
  });
}

/** 스토리 노드 metadata.advancedSettings에 들어가는 JSON 문자열 (ADV_STORY, liteMode 제외 12개 키). */
export function buildAdvStorySettingsJson(adv: AdvancedSettings): string {
  return JSON.stringify({
    disableDynamicMemory: adv.disableDynamicMemory,
    disableAutoPlotCompression: adv.disableAutoPlotCompression,
    disableMacroPromptInjections: adv.disableMacroPromptInjections,
    disableDefaultContentPolicy: adv.disableDefaultContentPolicy,
    disableNarrativeInstructions: adv.disableNarrativeInstructions,
    disableEmotionImageCue: adv.disableEmotionImageCue,
    disableSituationImageCue: adv.disableSituationImageCue,
    promptInputExpansionSteps: adv.promptInputExpansionSteps,
    disableDefaultSystemInstructions: false,
    disableDefaultOutputSpecification: adv.disableDefaultOutputSpecification,
    disableDialogueCue: false,
    disableNarrationCue: false,
  });
}
