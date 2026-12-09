// NAI 팝업 창 (별도 윈도우, nai.html에서 열린다).
// 이미지 생성 + Director 도구 + 포맷 변환. 캔버스 작업을 하면서 옆에 열어둘 수 있다.
// NAI는 직접 API 키 입력 방식만이다 (공용 백엔드/공유 키 없음).
// 키는 브라우저 로컬에만 두고, 내보내기 JSON에는 절대 들어가지 않는다.
// 생성 파라미터는 nais3-personal과 동일하다 (src/lib/nai.ts 참고).

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_NAI_MODEL,
  MEDIUM_EFFORT_FIXED,
  NAI_MODELS,
  NAI_NOISE_SCHEDULES,
  NAI_SAMPLERS,
  NAI_SIZES,
  NAI_V5_FULL_MEDIUM,
  NaiError,
  UC_PRESET_OPTIONS,
  clearNaiKey,
  effectiveSteps,
  encodeNaiVibe,
  fitNaiGenerationResolution,
  generateNaiImage,
  generationDefaultsForModel,
  generationModelFor,
  getActiveNaiKey,
  hasEffortToggle,
  inpaintingModelFor,
  isV5Model,
  loadCustomNaiSizes,
  loadSeedLocked,
  loadStoredNaiKey,
  maskNaiKey,
  modelCapabilities,
  randomSeed,
  referencesAllowed,
  removeComments,
  saveCustomNaiSizes,
  saveNaiKey,
  saveSeedLocked,
  sentReferenceCount,
} from "../lib/nai";
import type {
  NaiCharRefInput,
  NaiCustomSize,
  NaiEffort,
  NaiGeneratedImage,
  NaiModelId,
  NaiSourceInput,
  NaiVibeInput,
  ResolutionDimension,
  UcPresetIndex,
} from "../lib/nai";
import { NAI_TAGS_MESSAGE } from "../lib/nai";
import { generateNaiImageStream } from "../lib/naiStream";
import {
  effectiveGenerationStrength,
  estimateAnlas,
  fetchNaiSubscription,
  formatAnlasEstimate,
  formatOpusUsageRefill,
  isOpusUsageDepleted,
  type NaiSubscriptionInfo,
} from "../lib/naiAnlas";
import {
  anlasGuardEnabled,
  checkAnlasGuard,
  directorCharge,
  formatAnlasGuardBlock,
  formatAnlasPaidReasons,
  generationCharge,
  loadNaiGuardSettings,
  normalizeDailyAnlasCap,
  saveNaiGuardSettings,
  type AnlasCharge,
  type AnlasGuardSettings,
} from "../lib/naiGuard";
import {
  accountSpendingBlocker,
  loadNaiSpendingGuard,
  requestSpendingBlocker,
  saveNaiSpendingGuard,
  type SpendingGuardRequest,
} from "../lib/naiSpendingGuard";
import { anlasUsage, logBalance, naiAccountKey } from "../lib/naiAnlasLog";
import type { DirectorAiMethod } from "../lib/naiDirector";
import {
  NaiGenerationQueue,
  planNaiQueueJobs,
  type NaiQueueItem,
  type NaiQueueJob,
} from "../lib/naiQueue";
import {
  addNaiHistoryItem,
  makeNaiThumbnail,
  type NaiHistoryCharRef,
  type NaiHistoryMetadata,
  type NaiHistoryRecord,
  type NaiHistoryVibe,
} from "../lib/naiHistory";
import NaiHistoryPanel from "./NaiHistoryPanel";
import { addGeneratedToLibrary } from "../lib/naiLibrary";
import NaiLibraryPanel from "./NaiLibraryPanel";
import NaiScenePanel from "./NaiScenePanel";
import {
  addSceneImage,
  applySceneRequest,
  listAllScenes,
  loadSceneCasts,
  planSceneReservations,
  restoreSceneReservations,
  sceneSeedFor,
  setSceneReserves,
  type NaiSceneBaseRequest,
  type NaiSceneCast,
} from "../lib/naiScene";
import {
  MAX_SLOT_QUEUE,
  countNaiTokens,
  countSlotCombinations,
  expandSlotCombinations,
  findSlotDefinitions,
  fragmentSource,
  loadActivePresetId,
  loadCharacters,
  loadFragments,
  loadPromptPresets,
  loadSlots,
  loadSplitEnabled,
  loadUseCoords,
  maxCharactersForModel,
  mergePromptParts,
  normalizePresetParts,
  partsForApply,
  pickPresetParams,
  presetParamsForApply,
  previewPromptText,
  processWildcards,
  promptTokenLimit,
  resetSequentialCounters,
  saveActivePresetId,
  saveCharacters,
  saveFragments,
  savePromptPresets,
  saveSlots,
  saveSplitEnabled,
  saveUseCoords,
  slotLineSource,
  splitPromptForPreset,
} from "../lib/naiPrompt";
import type {
  NaiCharacterPrompt,
  NaiFragment,
  NaiPromptPreset,
  NaiSlot,
  PromptParts,
} from "../lib/naiPrompt";
import { PromptPresetBar, SplitPromptFields, SyntaxHelp, TokenBadge } from "./NaiPromptBar";
import { CharacterOverlay, FragmentOverlay, SlotDialog } from "./NaiPromptOverlays";
import {
  appendCharRefItemsWithQuota,
  appendVibeItemsWithQuota,
  buildCharRefItemsFromImages,
  buildVibeItemsFromImages,
  bytesToBase64,
  loadCharRefs,
  loadVibes,
  readImageFile,
  resizeImageFill,
  saveCharRefs,
  saveVibes,
  stripExtension,
  vibeEncodingFor,
  withVibeEncoding,
  type NaiCharRefItem,
  type NaiRefKind,
  type NaiRefSendSource,
  type NaiSourceImage,
  type NaiVibeItem,
} from "../lib/naiRefs";
import {
  applyCharRefPlan,
  applyVibePlan,
  buildHistoryCharRefs,
  buildHistoryVibes,
  matchCharRefItems,
  matchVibeItems,
  planCharRefRestore,
  planVibeRestore,
} from "../lib/naiMetaRestore";
import { NaiMaskEditor } from "./NaiMaskEditor";
import { CharRefOverlay, VibeOverlay } from "./NaiRefOverlay";
import { NaiSourceBanner } from "./NaiSourceBanner";
import type { KeyStorageMode } from "../lib/aiProviders";
import { loadSettings } from "../lib/settings";
import { isTauri, saveImageBlob, saveMethodLabel } from "../lib/naiSave";
import type { LoadedImage } from "../lib/director";
import { imageDimensions } from "../lib/director";
import DirectorTools from "./DirectorTools";
import FormatConverter from "./FormatConverter";
import { applyNaiTheme, loadNaiThemeId, saveNaiThemeId, type NaiThemeId } from "../lib/naiTheme";
import type { NaiStyleRestoreJob } from "./NaiStyleRestore";

type NaiTab = "generate" | "director" | "convert" | "history" | "library" | "scene";

function promptToTags(prompt: string): string[] {
  return prompt
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t !== "");
}

export default function NaiPopup() {
  const [tab, setTab] = useState<NaiTab>("generate");
  const [themeId, setThemeId] = useState<NaiThemeId>(() => loadNaiThemeId());

  function handleThemeToggle() {
    const next: NaiThemeId = themeId === "dark" ? "light" : "dark";
    setThemeId(next);
    saveNaiThemeId(next);
    applyNaiTheme(next);
  }
  const [model, setModel] = useState<NaiModelId>(DEFAULT_NAI_MODEL);
  const [width, setWidth] = useState(832);
  const [height, setHeight] = useState(1216);
  const [customSizes, setCustomSizes] = useState<NaiCustomSize[]>(() => loadCustomNaiSizes());
  const [customW, setCustomW] = useState("");
  const [customH, setCustomH] = useState("");
  const [lastEditedDimension, setLastEditedDimension] = useState<ResolutionDimension>("height");
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  // 프롬프트 3분할 (고정/가변/상세) — 켜져 있으면 prompt는 조각들의 병합본이다.
  const [promptParts, setPromptParts] = useState<PromptParts>({ base: "", additional: "", detail: "" });
  const [splitEnabled, setSplitEnabled] = useState(() => loadSplitEnabled());
  const [posCollapsed, setPosCollapsed] = useState(false);
  const [negCollapsed, setNegCollapsed] = useState(false);
  // 토큰 수 (debounce로 갱신, null이면 표시 안 함).
  const [posTokens, setPosTokens] = useState<number | null>(null);
  const [negTokens, setNegTokens] = useState<number | null>(null);
  // 프롬프트 프리셋 (활성 프리셋은 편집 내용을 자동 저장한다).
  const [presets, setPresets] = useState<NaiPromptPreset[]>(() => loadPromptPresets());
  const [activePresetId, setActivePresetId] = useState<string | null>(() => loadActivePresetId());
  // 캐릭터 프롬프트·조각·슬롯 (localStorage 저장).
  const [characters, setCharacters] = useState<NaiCharacterPrompt[]>(() => loadCharacters());
  const [useCoords, setUseCoords] = useState(() => loadUseCoords());
  const [fragments, setFragments] = useState<NaiFragment[]>(() => loadFragments());
  const [slots, setSlots] = useState<NaiSlot[]>(() => loadSlots());
  const [charOpen, setCharOpen] = useState(false);
  const [fragOpen, setFragOpen] = useState(false);
  const [slotOpen, setSlotOpen] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const additionalRef = useRef<HTMLTextAreaElement>(null);
  const [steps, setSteps] = useState(28);
  const [scale, setScale] = useState(5);
  const [seed, setSeed] = useState(-1);
  const [seedLocked, setSeedLocked] = useState(() => loadSeedLocked());
  const [sampler, setSampler] = useState("k_euler_ancestral");
  const [ucPreset, setUcPreset] = useState<UcPresetIndex>(0);
  const [qualityToggle, setQualityToggle] = useState(true);
  const [cfgRescale, setCfgRescale] = useState(0);
  const [noiseSchedule, setNoiseSchedule] = useState("karras");
  const [variety, setVariety] = useState(false);
  const [transparentBackground, setTransparentBackground] = useState(false);
  const [effort, setEffort] = useState<NaiEffort>("high");
  const [count, setCount] = useState(1);
  const [apiKey, setApiKey] = useState("");
  const [keyMode, setKeyMode] = useState<KeyStorageMode>("browser");
  const [keySaved, setKeySaved] = useState(false);
  const [results, setResults] = useState<NaiGeneratedImage[]>([]);
  const [currentImage, setCurrentImage] = useState<LoadedImage | null>(null);
  // 바이브·캐릭터 레퍼런스 (localStorage 저장).
  const [vibes, setVibes] = useState<NaiVibeItem[]>(() => loadVibes());
  const [charRefs, setCharRefs] = useState<NaiCharRefItem[]>(() => loadCharRefs());
  const [vibeOpen, setVibeOpen] = useState(false);
  const [refOpen, setRefOpen] = useState(false);
  // img2img/인페인트 원본.
  const [source, setSource] = useState<NaiSourceImage | null>(null);
  const [i2iStrength, setI2iStrength] = useState(0.7);
  const [i2iNoise, setI2iNoise] = useState(0);
  const [maskEditor, setMaskEditor] = useState<{
    imageBase64: string;
    width: number;
    height: number;
    initialMask?: string;
  } | null>(null);
  const sourceFileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [saveFolder] = useState(() => loadSettings().imageSaveFolder);
  // 생성 큐 + 스트리밍 진행 (nais3 generation-store와 같은 역할 — 팝업 로컬).
  const [queueItems, setQueueItems] = useState<NaiQueueItem[]>([]);
  const [progress, setProgress] = useState<{ stepIx: number; totalSteps: number } | null>(null);
  const [previewPng, setPreviewPng] = useState<string | null>(null);
  const [genStartAt, setGenStartAt] = useState<number | null>(null);
  const [avgDurationMs, setAvgDurationMs] = useState<number | null>(() => {
    try {
      const v = Number(localStorage.getItem("canvas-atelier-nai-gen-avg-ms"));
      return Number.isFinite(v) && v > 0 ? v : null;
    } catch {
      return null;
    }
  });
  // 스트리밍 미리보기 (nais3 gen_streaming 설정과 동일 — 기본 켜짐, 끄면 ZIP으로 받는다).
  const [streamingEnabled, setStreamingEnabled] = useState(() => {
    try {
      return localStorage.getItem("canvas-atelier-nai-streaming") !== "0";
    } catch {
      return true;
    }
  });
  // 구독 정보 (Anlas 잔액·tier·Opus 게이지) — 키가 있을 때만 불러온다.
  const [subscription, setSubscription] = useState<NaiSubscriptionInfo | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);
  // Anlas 보호 (무료 범위 지킴이 + Anlas 0 보호) — 기본 켜짐, 설정에서 끌 수 있다.
  const [guard, setGuard] = useState<AnlasGuardSettings>(() => loadNaiGuardSettings());
  const [spendingGuard, setSpendingGuard] = useState<boolean>(() => loadNaiSpendingGuard());
  const [spentToday, setSpentToday] = useState<number | null>(() => {
    try {
      return anlasUsage().today;
    } catch {
      return null;
    }
  });
  // 상한 입력란 — 입력 중에는 그대로 두고 blur/Enter 때 확정한다 (nais3와 동일).
  const [capText, setCapText] = useState<string>(() => String(loadNaiGuardSettings().dailyCap));
  useEffect(() => {
    setCapText(String(guard.dailyCap));
  }, [guard.dailyCap]);
  // 비동기 큐 콜백에서 최신 구독 정보를 읽는다.
  const subscriptionRef = useRef<NaiSubscriptionInfo | null>(null);
  useEffect(() => {
    subscriptionRef.current = subscription;
  }, [subscription]);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [libraryRefresh, setLibraryRefresh] = useState(0);
  const [sceneRefresh, setSceneRefresh] = useState(0);
  const queueRef = useRef<NaiGenerationQueue | null>(null);
  const genStartRef = useRef<number | null>(null);

  useEffect(() => {
    const stored = loadStoredNaiKey();
    setApiKey(stored?.key ?? getActiveNaiKey());
    setKeyMode(stored?.mode ?? "none");
    setKeySaved(!!stored);
  }, []);

  const effectivePrompt = splitEnabled ? mergePromptParts(promptParts) : prompt;
  const tokenLimit = promptTokenLimit(model);

  // 토큰 수 (nais3와 같은 전처리 + 디바운스 250ms). 비어 있으면 표시 안 함.
  useEffect(() => {
    if (!effectivePrompt.trim() && !negativePrompt.trim()) {
      const timer = setTimeout(() => {
        setPosTokens(null);
        setNegTokens(null);
      });
      return () => clearTimeout(timer);
    }
    const fragSrc = fragmentSource(fragments);
    const slotSrc = slotLineSource(slots);
    const timer = setTimeout(() => {
      setPosTokens(
        effectivePrompt.trim()
          ? countNaiTokens(previewPromptText(effectivePrompt, fragSrc, slotSrc), model)
          : null,
      );
      setNegTokens(
        negativePrompt.trim()
          ? countNaiTokens(previewPromptText(negativePrompt, fragSrc, slotSrc), model)
          : null,
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [effectivePrompt, negativePrompt, model, fragments, slots]);

  // 활성 프리셋에 편집 자동 저장 (디바운스 500ms) — 프롬프트 + 파라미터 + 3분할 조각.
  const presetSyncTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (activePresetId == null) return;
    clearTimeout(presetSyncTimer.current);
    presetSyncTimer.current = setTimeout(() => {
      setPresets((current) => {
        const p = current.find((x) => x.id === activePresetId);
        if (!p) return current;
        const params = pickPresetParams({
          model,
          width,
          height,
          steps,
          scale,
          cfgRescale,
          sampler,
          noiseSchedule,
          variety,
          qualityToggle,
          ucPreset,
          transparentBackground,
          effort,
        });
        const promptPartsToSave = splitEnabled
          ? normalizePresetParts(promptParts)
          : undefined;
        const changed =
          p.prompt !== prompt ||
          p.negativePrompt !== negativePrompt ||
          JSON.stringify(p.params) !== JSON.stringify(params) ||
          (promptPartsToSave !== undefined &&
            JSON.stringify(normalizePresetParts(p.promptParts)) !==
              JSON.stringify(promptPartsToSave));
        if (!changed) return current;
        const next = current.map((x) =>
          x.id === activePresetId
            ? {
                ...x,
                prompt,
                negativePrompt,
                params,
                ...(promptPartsToSave !== undefined ? { promptParts: promptPartsToSave } : {}),
              }
            : x,
        );
        savePromptPresets(next);
        return next;
      });
    }, 500);
    return () => clearTimeout(presetSyncTimer.current);
  }, [
    prompt,
    negativePrompt,
    promptParts,
    splitEnabled,
    activePresetId,
    model,
    width,
    height,
    steps,
    scale,
    cfgRescale,
    sampler,
    noiseSchedule,
    variety,
    qualityToggle,
    ucPreset,
    transparentBackground,
    effort,
  ]);

  // 조각·슬롯·캐릭터·위치 지정을 localStorage에 저장한다.
  useEffect(() => saveFragments(fragments), [fragments]);
  useEffect(() => saveSlots(slots), [slots]);
  useEffect(() => saveCharacters(characters), [characters]);
  useEffect(() => saveUseCoords(useCoords), [useCoords]);
  useEffect(() => saveVibes(vibes), [vibes]);
  useEffect(() => saveCharRefs(charRefs), [charRefs]);

  const isV5 = isV5Model(model);
  // Medium effort는 steps·sampler·UC 프리셋을 고정하고 CFG Rescale이 없다.
  // 사용자의 High 값은 state에 그대로 두고 화면에만 고정값을 보여 준다 (nais3와 동일).
  const medium = effort === "medium" && hasEffortToggle(model);
  const capabilities = modelCapabilities(model);
  // 인페인트 전환이 끝난 실제 실행 모델 (버튼 비활성화·검증용).
  const baseEffModel =
    medium && model === "nai-diffusion-5-full" ? NAI_V5_FULL_MEDIUM : model;
  const effModel = source?.maskBase64
    ? inpaintingModelFor(baseEffModel)
    : baseEffModel;
  const refsAllowedNow = referencesAllowed(effModel, Boolean(source?.maskBase64));
  const enabledVibes = vibes.filter((v) => v.enabled);
  const enabledRefs = charRefs.filter((c) => c.enabled);

  /**
   * NAI 공식 동작: Precise Reference는 High effort가 필요하다.
   * 캐릭터 참조가 켜진 상태에서 모델이 V5 Full Medium이면 High로 자동 전환한다
   * (공식 웹은 참조 추가 시 High로 전환하고, 참조가 있으면 Medium 버튼을 비활성화한다).
   * 참조를 추가·켜는 지점에서 호출한다. 참조가 없거나 이미 High면 아무것도 안 한다.
   * 참조를 끄면 Medium으로 되돌아가지 않는다 — effort 선택은 사용자가 직접 한다.
   */
  function handleCharRefsChange(next: NaiCharRefItem[]) {
    setCharRefs(next);
    if (effort !== "medium" || !hasEffortToggle(model)) return;
    if (!next.some((c) => c.enabled)) return;
    setEffort("high");
    setMessage({ text: "캐릭터 참조가 켜져 있어 High Effort로 전환했습니다.", kind: "ok" });
  }

  /**
   * 참조로 보내기 (nais3 addRefImagesFrom와 동일 — 생성·기록·라이브러리·씬 이미지를
   * 바이브/캐릭터 레퍼런스 저장소로 바로 보낸다. 파일 다시 올릴 필요가 없다).
   * 보낸 항목은 켜진 상태로 들어가고, 해당 오버레이를 열어 바로 확인·조정할 수 있다.
   * 저장 공간이 부족하면 들어간 장수만 세고 나머지는 실패로 알린다 (조용히 사라지지 않음).
   */
  async function handleSendToRef(kind: NaiRefKind, sources: NaiRefSendSource[]) {
    const label = kind === "vibe" ? "바이브" : "캐릭터 레퍼런스";
    let added = 0;
    let failed = 0;
    if (kind === "vibe") {
      const built = await buildVibeItemsFromImages(sources);
      failed = built.failed;
      if (built.items.length === 0) {
        setMessage({ text: "참조로 보낼 이미지를 만들지 못했다.", kind: "error" });
        return;
      }
      const r = appendVibeItemsWithQuota(vibes, built.items);
      added = r.added;
      failed += r.failed;
      setVibes(r.items);
      if (added > 0) setVibeOpen(true);
    } else {
      const built = await buildCharRefItemsFromImages(sources);
      failed = built.failed;
      if (built.items.length === 0) {
        setMessage({ text: "참조로 보낼 이미지를 만들지 못했다.", kind: "error" });
        return;
      }
      const r = appendCharRefItemsWithQuota(charRefs, built.items);
      added = r.added;
      failed += r.failed;
      // 들어간 장이 있을 때만 상태를 바꾼다 — 0장이면 E3 전환도 일어나지 않는다.
      if (added > 0) {
        // 켜진 레퍼런스가 들어가면 E3 자동 전환(High)이 적용된다.
        handleCharRefsChange(r.items);
        setRefOpen(true);
      }
    }
    const e3Note =
      kind === "charref" && effort === "medium" && hasEffortToggle(model) && added > 0
        ? " 캐릭터 참조가 켜져 있어 High Effort로 전환했습니다."
        : "";
    if (added === 0) {
      setMessage({
        text: `이미지를 보내지 못했다. 저장 공간이 부족하거나 이미지를 읽지 못했다.${e3Note}`,
        kind: "error",
      });
      return;
    }
    setMessage({
      text: `${added}장을 ${label}로 보냈다.${failed > 0 ? ` ${failed}장은 보내지 못했다 (저장 공간 부족 또는 이미지 오류).` : ""}${e3Note}`,
      kind: "ok",
    });
  }
  const shownSteps = medium ? MEDIUM_EFFORT_FIXED.steps : steps;
  const shownSampler = medium ? MEDIUM_EFFORT_FIXED.sampler : sampler;
  const shownUcPreset: UcPresetIndex = medium ? MEDIUM_EFFORT_FIXED.ucPreset : ucPreset;

  /** 구독 정보 새로고침 — Anlas 잔액·tier·Opus 게이지. 키가 없으면 비운다. */
  async function refreshSubscription() {
    const key = getActiveNaiKey();
    if (!key) {
      setSubscription(null);
      setSubError(null);
      return;
    }
    setSubLoading(true);
    try {
      const info = await fetchNaiSubscription(key);
      setSubscription(info);
      setSubError(null);
      // 받은 잔액을 스냅샷 로그에 남긴다 — 오늘 사용량(하루 상한 판정)의 기준점이 된다.
      logBalance(info.anlasFixed + info.anlasPurchased, naiAccountKey(key));
      setSpentToday(anlasUsage().today);
    } catch (e) {
      setSubscription(null);
      setSubError(e instanceof Error ? e.message : "구독 정보를 불러오지 못했다.");
    } finally {
      setSubLoading(false);
    }
  }

  /** 가드 설정 바꾸기 (localStorage 저장). */
  function changeGuard(patch: Partial<AnlasGuardSettings>) {
    setGuard((prev) => {
      const next = { ...prev, ...patch };
      saveNaiGuardSettings(next);
      return next;
    });
  }

  function changeSpendingGuard(enabled: boolean) {
    setSpendingGuard(enabled);
    saveNaiSpendingGuard(enabled);
  }

  /** 0 보호 계정 판정에 쓸 지금 구독 상태 (구독 조회 실패면 tier null). */
  function currentSpendingStatus(): { tier: string | null; usage?: NaiSubscriptionInfo["usage"]; expired?: boolean } {
    const sub = subscriptionRef.current;
    return { tier: sub?.tier ?? null, usage: sub?.usage, expired: sub?.expired };
  }

  /**
   * 요청 묶음 전체에 대한 upstream 가드 판정 (예약 전 미리 확인용).
   * 판정 전에 지금 잔액을 먼저 기록해 오늘 사용량에 직전 생성분까지 들어가게 한다
   * (nais3 spentToday와 동일). extraSpent는 이번 배치에서 이미 보낸 분(큐 실행 중 누적).
   */
  function guardBlockForCharges(charges: AnlasCharge[], extraSpent = 0): string | null {
    if (!anlasGuardEnabled(guard)) return null;
    if (charges.every((charge) => charge.cost === 0)) return null;
    const sub = subscriptionRef.current;
    const key = getActiveNaiKey();
    if (sub && key) {
      logBalance(sub.anlasFixed + sub.anlasPurchased, naiAccountKey(key));
    }
    const spent = anlasUsage().today + extraSpent;
    setSpentToday(spent);
    const block = checkAnlasGuard(guard, charges, spent);
    return block ? formatAnlasGuardBlock(block) : null;
  }

  /**
   * 큐 실행 중 장마다 부르는 가드 확인 (nais3 enforceGenerationGuard와 같은 위치).
   * job에 미리 붙여 둔 요금·0 보호 요청 정보를 쓴다. 배치 안에서 이미 보낸 분은
   * spentRef에 누적해 하루 상한 판정에 넣는다 (nais3는 장마다 잔액을 새로 받지만,
   * Atelier는 배치 시작 잔액 + 누적분으로 판정하고 배치 뒤에 잔액을 새로 받는다).
   */
  function makeQueueGuardCheck(spentRef: { current: number }) {
    return async (job: NaiQueueJob): Promise<string | null> => {
      if (job.guardCharge && job.guardCharge.cost > 0 && anlasGuardEnabled(guard)) {
        const blocked = await guardBlockForCharges([job.guardCharge], spentRef.current);
        if (blocked) return blocked;
        spentRef.current += job.guardCharge.cost;
      }
      if (spendingGuard && job.spendingRequest) {
        const blocker = accountSpendingBlocker(job.spendingRequest, currentSpendingStatus());
        if (blocker) return `Anlas 0 보호: ${blocker}`;
      }
      return null;
    };
  }

  /** 가드가 큐를 멈췄을 때 — 이유와 함께 멈춘 예약 수를 알린다 (nais3 queue:halted와 동일). */
  function handleQueueGuardHalt(message: string, stopped: number) {
    setMessage({
      text: stopped > 0 ? `${message} 남은 예약 ${stopped}장도 멈췄습니다.` : message,
      kind: "error",
    });
  }

  /**
   * 디렉터 AI 도구 실행 전 upstream 가드 확인 (nais3 anlasGuardBlockForDirect와 동일).
   * 큐를 거치지 않는 단발 요청이라, 큐 생성과 동시에 보내면 서로의 비용을 모른 채
   * 통과해 하루 상한을 한 요청분만큼 넘을 수 있다 — 직접 누른 단발 요청이라 감수한다.
   */
  function checkDirectorGuard(
    method: DirectorAiMethod | "upscale",
    width: number,
    height: number,
  ): string | null {
    if (!anlasGuardEnabled(guard)) return null;
    const sub = subscriptionRef.current;
    const charge = directorCharge(method, width, height, sub?.tier === "opus", sub !== null);
    if (charge.cost <= 0) return null;
    return guardBlockForCharges([charge]);
  }

  // 팝업 열 때 구독 정보를 한 번 불러온다.
  useEffect(() => {
    void refreshSubscription();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ETA 표시용 1초 틱 (생성 중일 때만).
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setNowTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [busy]);

  // 남은 시간 (nais3 preview-pane Eta와 동일 — 이전 기록 평균 기준).
  const etaText = (() => {
    void nowTick;
    if (!busy || !genStartAt || !avgDurationMs) return null;
    const remaining = Math.max(0, avgDurationMs - (Date.now() - genStartAt));
    const sec = Math.ceil(remaining / 1000);
    return sec > 0 ? `약 ${sec}초 남음` : "거의 다 됐다";
  })();

  // 이번 배치의 예상 장수 (슬롯 조합 × 장수). Anlas 예상 비용에 쓴다.
  const plannedJobCount = useMemo(() => {
    try {
      const texts = [
        effectivePrompt,
        negativePrompt,
        ...characters.flatMap((c) => [c.prompt, c.negativePrompt]),
      ];
      const { slots: defs } = findSlotDefinitions(texts, slotLineSource(slots));
      return Math.max(1, countSlotCombinations(defs)) * Math.max(1, count);
    } catch {
      return Math.max(1, count);
    }
  }, [effectivePrompt, negativePrompt, characters, slots, count]);

  // Anlas 예상 비용 (nais3 estimateAnlas와 동일 계산식).
  // estimateInput은 가드 판정(generationCharge)과도 공유한다 — 같은 요청이면 같은 요금.
  // 주의: 모델은 큐에 들어간 그대로(전환 전 Medium) 기준이다. nais3 메인 가드도
  // High 전환이 일어나는 파이프라인보다 먼저 판정하므로, 참조가 있으면 Medium/High
  // 어느 쪽이든 유료로 판단해 막는 결정 자체는 같다.
  const estimateInput = useMemo(
    () => ({
      model: effModel,
      width,
      height,
      steps: effectiveSteps(effModel, shownSteps),
      strength: effectiveGenerationStrength(
        Boolean(source),
        Boolean(source?.maskBase64),
        i2iStrength,
      ),
      // 레퍼런스 비용은 실제로 보내는 것만 센다 (미지원 Outfit은 제외 — nais3와 동일).
      charRefCount: sentReferenceCount(
        enabledRefs.map((r) => r.refType),
        effModel,
        Boolean(source?.maskBase64),
      ),
      isOpus: subscription?.tier === "opus",
      batchCount: plannedJobCount,
      unencodedVibes: enabledVibes.filter((v) => !vibeEncodingFor(v, model)).length,
      vibeCount: enabledVibes.length,
      opusUsageExhausted: subscription?.usage ? isOpusUsageDepleted(subscription.usage) : undefined,
    }),
    [
      effModel,
      width,
      height,
      shownSteps,
      source,
      i2iStrength,
      enabledRefs.length,
      subscription,
      plannedJobCount,
      enabledVibes,
      model,
    ],
  );

  const anlasEstimate = useMemo(() => estimateAnlas(estimateInput), [estimateInput]);

  // 무료 범위 지킴이를 켰으면 막힐 요청을 생성 전에 미리 알린다 (실제 차단은 큐 실행 시).
  const guardPaidReasons = useMemo(
    () =>
      guard.blockPaid
        ? generationCharge(estimateInput, subscription !== null).reasons
        : [],
    [guard.blockPaid, estimateInput, subscription],
  );

  /** 일반 생성 1장의 가드 요금 (바이브 인코딩비는 제외 — 예약 전 미리 확인에서 한 번만 센다). */
  function formJobCharge(): AnlasCharge {
    return generationCharge(
      { ...estimateInput, batchCount: 1, unencodedVibes: 0 },
      subscriptionRef.current !== null,
    );
  }

  /** 일반 생성의 0 보호 요청 정보. */
  function formSpendingRequest(): SpendingGuardRequest {
    return {
      model: effModel,
      width,
      height,
      steps: effectiveSteps(effModel, shownSteps),
      hasSource: Boolean(source),
    };
  }

  function formSpendingRefs(): { characterCount: number; vibeCount: number; unencodedVibes: number } {
    return {
      characterCount: sentReferenceCount(
        enabledRefs.map((r) => r.refType),
        effModel,
        Boolean(source?.maskBase64),
      ),
      vibeCount: enabledVibes.length,
      unencodedVibes: enabledVibes.filter((v) => !vibeEncodingFor(v, model)).length,
    };
  }

  /** 그림체 복구 요청의 실행 모델 (Medium이면 Medium 모델 id). */
  function restoreEffModel(req: { model: NaiModelId; effort: NaiEffort }): string {
    return req.effort === "medium" && req.model === "nai-diffusion-5-full"
      ? NAI_V5_FULL_MEDIUM
      : req.model;
  }

  /** 그림체 복구 1장의 가드 요금·0 보호 요청 정보 (복구는 항상 i2i, 레퍼런스·바이브 없음). */
  function restoreJobGuard(job: NaiQueueJob): {
    charge: AnlasCharge;
    spending: SpendingGuardRequest;
  } {
    const req = job.restore as NonNullable<NaiQueueJob["restore"]>;
    const reqModel = restoreEffModel(req);
    const spending: SpendingGuardRequest = {
      model: reqModel,
      width: req.width,
      height: req.height,
      steps: effectiveSteps(reqModel, req.steps),
      hasSource: true,
    };
    const charge = generationCharge(
      {
        model: reqModel,
        width: req.width,
        height: req.height,
        steps: spending.steps,
        strength: req.source.strength,
        charRefCount: 0,
        isOpus: subscriptionRef.current?.tier === "opus",
        batchCount: 1,
        unencodedVibes: 0,
        vibeCount: 0,
        opusUsageExhausted: subscriptionRef.current?.usage
          ? isOpusUsageDepleted(subscriptionRef.current.usage)
          : undefined,
      },
      subscriptionRef.current !== null,
    );
    return { charge, spending };
  }

  /** 씬 1장의 가드 요금·0 보호 요청 정보 (씬별 해상도·바이브·레퍼런스·원본을 쓴다). */
  function sceneJobGuard(job: NaiQueueJob): {
    charge: AnlasCharge;
    spending: SpendingGuardRequest;
  } {
    const sceneReq = job.scene as NonNullable<NaiQueueJob["scene"]>;
    const hasMask = Boolean(sceneReq.source?.maskBase64);
    const spending: SpendingGuardRequest = {
      model: effModel,
      width: sceneReq.width,
      height: sceneReq.height,
      steps: effectiveSteps(effModel, shownSteps),
      hasSource: Boolean(sceneReq.source),
    };
    const charge = generationCharge(
      {
        model: effModel,
        width: sceneReq.width,
        height: sceneReq.height,
        steps: spending.steps,
        strength: effectiveGenerationStrength(
          Boolean(sceneReq.source),
          hasMask,
          sceneReq.source?.strength,
        ),
        charRefCount: sentReferenceCount(
          sceneReq.characterReferences.map((r) => r.referenceType),
          effModel,
          hasMask,
        ),
        isOpus: subscriptionRef.current?.tier === "opus",
        batchCount: 1,
        unencodedVibes: sceneReq.vibes.filter((v) => !v.encodedVibeBase64).length,
        vibeCount: sceneReq.vibes.length,
        opusUsageExhausted: subscriptionRef.current?.usage
          ? isOpusUsageDepleted(subscriptionRef.current.usage)
          : undefined,
      },
      subscriptionRef.current !== null,
    );
    return { charge, spending };
  }

  /** 모델 변경 시 nais3와 같은 모델별 기본값을 자동 적용한다 (V5 23/7, V4계 28/5). */
  function handleModelChange(id: NaiModelId) {
    setModel(id);
    const d = generationDefaultsForModel(id);
    setSteps(d.steps);
    setScale(d.cfgScale);
    setSampler(d.sampler);
    setNoiseSchedule(d.noiseSchedule);
    setVariety(d.variety);
    setEffort("high");
  }

  /** 시드 잠금: 잠그는 순간 시드가 랜덤(-1)이면 확정 시드로 바꾼다 (nais3와 동일). */
  /** 3분할 조각을 고치면 병합본(prompt)도 함께 갱신한다. */
  function patchPromptParts(patch: Partial<PromptParts>) {
    const next = { ...promptParts, ...patch };
    setPromptParts(next);
    setPrompt(mergePromptParts(next));
  }

  /** 3분할 켜기/끄기. 켤 때는 저장된 조각이 지금 prompt와 일치하면 쓰고, 아니면 base로 재시드한다. */
  function handleSplitToggle(enabled: boolean) {
    setSplitEnabled(enabled);
    saveSplitEnabled(enabled);
    if (enabled) {
      const parts =
        mergePromptParts(promptParts) === prompt ? promptParts : splitPromptForPreset(prompt);
      setPromptParts(parts);
      setPrompt(mergePromptParts(parts));
    }
  }

  /** 프리셋 적용 — 프롬프트·네거티브·파라미터·3분할 조각을 함께 복원한다. */
  function applyPreset(p: NaiPromptPreset) {
    setActivePresetId(p.id);
    saveActivePresetId(p.id);
    const params = presetParamsForApply(p.params, model);
    const targetModel = params.model ?? model;
    const d = generationDefaultsForModel(targetModel);
    setModel(targetModel);
    setWidth(params.width ?? 832);
    setHeight(params.height ?? 1216);
    setSteps(params.steps ?? d.steps);
    setScale(params.scale ?? d.cfgScale);
    setCfgRescale(params.cfgRescale ?? 0);
    setSampler(params.sampler ?? d.sampler);
    setNoiseSchedule(params.noiseSchedule ?? d.noiseSchedule);
    setVariety(params.variety ?? d.variety);
    setQualityToggle(params.qualityToggle ?? true);
    setUcPreset((params.ucPreset ?? 0) as UcPresetIndex);
    setTransparentBackground(params.transparentBackground ?? false);
    setEffort((params.effort as NaiEffort) ?? "high");
    setPrompt(p.prompt);
    setNegativePrompt(p.negativePrompt);
    setPromptParts(partsForApply(p));
  }

  function createPreset(name: string) {
    const id = `preset-${Date.now()}`;
    const params = pickPresetParams({
      model,
      width,
      height,
      steps,
      scale,
      cfgRescale,
      sampler,
      noiseSchedule,
      variety,
      qualityToggle,
      ucPreset,
      transparentBackground,
      effort,
    });
    const item: NaiPromptPreset = {
      id,
      name,
      prompt: "",
      negativePrompt: "",
      params,
      promptParts: splitEnabled ? normalizePresetParts(promptParts) : null,
    };
    const next = [...presets, item];
    setPresets(next);
    savePromptPresets(next);
    setActivePresetId(id);
    saveActivePresetId(id);
    // 빈 칸으로 시작 — 이후 편집이 이 프리셋에 자동 저장 (nais3와 동일)
    setPrompt("");
    setNegativePrompt("");
    setPromptParts(splitPromptForPreset(""));
  }

  function updatePresets(next: NaiPromptPreset[]) {
    setPresets(next);
    savePromptPresets(next);
  }

  function duplicatePreset(id: string) {
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    const copy: NaiPromptPreset = { ...p, id: `preset-${Date.now()}`, name: `${p.name} 복사` };
    updatePresets([...presets, copy]);
    applyPreset(copy);
  }

  function movePreset(id: string, dir: -1 | 1) {
    const idx = presets.findIndex((x) => x.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= presets.length) return;
    const next = [...presets];
    [next[idx], next[target]] = [next[target], next[idx]];
    updatePresets(next);
  }

  /** 조각/슬롯 삽입 — 커서 위치에 넣는다 (3분할이면 가변 칸, 아니면 프롬프트 칸). */
  function insertIntoPrompt(text: string) {
    if (splitEnabled) {
      const ta = additionalRef.current;
      if (ta) {
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        const value = ta.value;
        const next = `${value.slice(0, start)}${start > 0 && !value.slice(0, start).endsWith(", ") && !value.slice(0, start).endsWith("\n") ? ", " : ""}${text}${value.slice(end)}`;
        patchPromptParts({ additional: next });
        requestAnimationFrame(() => {
          ta.focus();
          ta.setSelectionRange(start + text.length + 2, start + text.length + 2);
        });
        return;
      }
      patchPromptParts({
        additional: promptParts.additional ? `${promptParts.additional}, ${text}` : text,
      });
      return;
    }
    const ta = promptRef.current;
    if (ta) {
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const value = ta.value;
      const sep =
        start > 0 && !value.slice(0, start).endsWith(", ") && !value.slice(0, start).endsWith("\n")
          ? ", "
          : "";
      const next = `${value.slice(0, start)}${sep}${text}${value.slice(end)}`;
      setPrompt(next);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(start + sep.length + text.length, start + sep.length + text.length);
      });
      return;
    }
    setPrompt((prev) => (prev ? `${prev}, ${text}` : text));
  }

  function handleSeedLockToggle() {
    const next = !seedLocked;
    if (next && seed < 0) setSeed(randomSeed());
    setSeedLocked(next);
    saveSeedLocked(next);
  }

  function handleAddCustomSize() {
    const nw = Number(customW);
    const nh = Number(customH);
    if (!nw || !nh) return;
    const fit = fitNaiGenerationResolution(nw, nh, lastEditedDimension);
    if (!fit) {
      setMessage({ text: "해상도를 숫자로 입력해 주세요.", kind: "error" });
      return;
    }
    const exists =
      NAI_SIZES.some((s) => s.width === fit.width && s.height === fit.height) ||
      customSizes.some((s) => s.width === fit.width && s.height === fit.height);
    if (exists) {
      setMessage({ text: "이미 있는 해상도다.", kind: "error" });
      return;
    }
    const item: NaiCustomSize = { label: `${fit.width}×${fit.height}`, ...fit };
    const next = [...customSizes, item];
    setCustomSizes(next);
    saveCustomNaiSizes(next);
    setWidth(fit.width);
    setHeight(fit.height);
    setCustomW("");
    setCustomH("");
    if (fit.width !== nw || fit.height !== nh) {
      setMessage({
        text: `64 배수·3MP 제한에 맞춰 ${fit.width}×${fit.height}(으)로 조정했다.`,
        kind: "ok",
      });
    } else {
      setMessage({ text: `${fit.width}×${fit.height} 해상도를 추가했다.`, kind: "ok" });
    }
  }

  function handleRemoveCustomSize(index: number) {
    const next = customSizes.filter((_, i) => i !== index);
    setCustomSizes(next);
    saveCustomNaiSizes(next);
  }

  function handleSaveKey() {
    if (!apiKey.trim()) {
      setMessage({ text: "저장할 NAI API 키를 입력해 주세요.", kind: "error" });
      return;
    }
    saveNaiKey(apiKey, keyMode);
    setKeySaved(keyMode !== "none");
    setMessage({
      text:
        keyMode === "none"
          ? "키를 저장하지 않고 이번에만 쓴다 (새로고침하면 사라진다)."
          : keyMode === "browser"
            ? "키를 브라우저에 저장했다. 서버로 보내지 않는다."
            : "키를 이번 세션에만 저장했다 (브라우저를 닫으면 사라진다).",
      kind: "ok",
    });
  }

  function handleClearKey() {
    clearNaiKey();
    setApiKey("");
    setKeySaved(false);
    setMessage({ text: "저장된 키를 지웠다.", kind: "ok" });
  }

  /** 원본 이미지 추가 — 소스 해상도로 맞추고 (64 배수·3MP 스냅, 늘여 맞추기),
   * i2i 기본값(Strength 0.7 / Noise 0)으로 img2img 모드가 된다 (nais3와 동일). */
  async function handleAddSourceFile(file: File | null) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setMessage({ text: "이미지 파일을 넣어 주세요.", kind: "error" });
      return;
    }
    try {
      const img = await readImageFile(file);
      const fit = fitNaiGenerationResolution(img.width, img.height, "height");
      if (!fit) {
        setMessage({ text: "이미지 크기를 읽지 못했다.", kind: "error" });
        return;
      }
      const resized = await resizeImageFill(img.base64, fit.width, fit.height);
      setSource({ imageBase64: resized, width: fit.width, height: fit.height });
      setWidth(fit.width);
      setHeight(fit.height);
      setI2iStrength(0.7);
      setI2iNoise(0);
      setMessage({
        text: `원본 이미지를 넣었다 (${fit.width}×${fit.height}). Strength 0.7로 img2img 한다.`,
        kind: "ok",
      });
    } catch {
      setMessage({ text: "원본 이미지를 읽지 못했다.", kind: "error" });
    }
  }

  function handleClearSource() {
    setSource(null);
  }

  /** 마스크 편집 열기 — 기존에 칠한 영역을 그대로 불러와 다듬는다. */
  function handleEditMask() {
    if (!source) return;
    setMaskEditor({
      imageBase64: source.imageBase64,
      width: source.width,
      height: source.height,
      initialMask: source.maskBase64,
    });
  }

  /** 마스크 확정 — 처음 인페인트가 되면 Strength 1.0 / Noise 0 (nais3 기본값).
   * 이미 인페인트면 맞춰둔 값을 유지한다. */
  function handleConfirmMask(maskBase64: string) {
    if (!source || !maskEditor) return;
    const wasInpaint = Boolean(source.maskBase64);
    setSource({ ...source, maskBase64 });
    if (!wasInpaint) {
      setI2iStrength(1);
      setI2iNoise(0);
    }
    setMaskEditor(null);
    setMessage({ text: "마스크를 그렸다. 인페인트 모드로 바뀐다.", kind: "ok" });
  }

  /** 한 장이 완성될 때마다 기록에 남긴다 (썸네일 + 메타데이터). */
  async function recordHistory(
    image: NaiGeneratedImage,
    job: NaiQueueJob,
    kind: "t2i" | "i2i" | "inpaint",
    metadata: NaiHistoryMetadata,
  ) {
    try {
      const thumbnail = await makeNaiThumbnail(image.dataUrl);
      await addNaiHistoryItem({
        kind,
        seed: job.seed,
        filename: image.filename,
        width: metadata.width,
        height: metadata.height,
        thumbnail,
        metadata,
      });
      setHistoryRefresh((n) => n + 1);
      // 라이브러리에도 자동 추가 (nais3의 슬롯 생성 이미지 자동 입고와 동일).
      try {
        await addGeneratedToLibrary(image, kind, metadata, thumbnail);
        setLibraryRefresh((n) => n + 1);
      } catch {
        // 라이브러리 저장 실패는 생성을 막지 않는다.
      }
    } catch {
      // 기록 저장 실패는 생성을 막지 않는다.
    }
  }

  /** 큐 취소 — 대기 중인 항목은 바로 취소하고, 생성 중인 항목은 중단한다 (nais3 cancelAll과 동일). */
  function handleCancelGenerate() {
    queueRef.current?.cancelAll();
    setMessage({ text: "취소했다. 남은 항목은 만들지 않는다.", kind: "ok" });
  }

  /** 기록 불러오기 — 프롬프트·파라미터·시드를 생성 폼에 채운다 (nais3 기록 클릭과 동일). */
  function applyHistoryRecord(record: NaiHistoryRecord) {
    const m = record.metadata;
    // 인페인트 모델 id로 저장된 기록이면 원래 생성 모델로 되돌린다
    // (4.5 Curated 인페인트는 V4.5/V5 Curated가 같이 쓰므로, 지금 모델이 그쪽이면 지금 모델을 쓴다).
    const restoredModel = generationModelFor(m.model, model);
    setModel(restoredModel);
    setWidth(m.width);
    setHeight(m.height);
    setSteps(m.steps);
    setScale(m.scale);
    setSampler(m.sampler);
    setUcPreset(m.ucPreset);
    setQualityToggle(m.qualityToggle);
    setCfgRescale(m.cfgRescale);
    setNoiseSchedule(m.noiseSchedule);
    setVariety(m.variety);
    setTransparentBackground(m.transparentBackground);
    setEffort(m.effort);
    setPrompt(m.prompt);
    setNegativePrompt(m.negativePrompt);
    setPromptParts(splitPromptForPreset(m.prompt));
    setCharacters(
      m.characterPrompts.map((c, i) => ({
        ...c,
        id: `char-${Date.now()}-${i}`,
        name: `캐릭터 ${i + 1}`,
      })),
    );
    setUseCoords(m.useCoords);
    if (m.sourceStrength !== undefined) setI2iStrength(m.sourceStrength);
    if (m.sourceNoise !== undefined) setI2iNoise(m.sourceNoise);
    setSeed(record.seed);
    setTab("generate");
    setMessage({ text: `기록(${record.filename})의 설정을 불러왔다.`, kind: "ok" });
    // 바이브·레퍼런스 복원 — nais3 importMetadataVibes와 동일: 켜진 것을 전부 끄고
    // 메타에 있는 것만 켠다. 옛 기록(vibes/charRefs 없음)은 건드리지 않는다.
    // 레퍼런스 스냅샷 해시를 재야 해서 비동기로 돌린다.
    void restoreMetaVibesAndRefs(record, restoredModel);
  }

  /** 기록의 바이브·레퍼런스를 생성 폼으로 복원한다 (applyHistoryRecord의 비동기 부분). */
  async function restoreMetaVibesAndRefs(record: NaiHistoryRecord, restoredModel: string) {
    const m = record.metadata;
    if (m.vibes === undefined && m.charRefs === undefined) return;
    const notes: string[] = [];
    let refsEnabled = false;
    if (m.vibes !== undefined) {
      const plan = planVibeRestore(vibes, m.vibes, restoredModel);
      setVibes((current) => applyVibePlan(current, plan));
      const applied = plan.reuse.length + plan.create.length;
      if (applied > 0) notes.push(`바이브 ${applied}개`);
      if (plan.skipped > 0) {
        notes.push(`바이브 ${plan.skipped}개는 모델이 달라 불러오지 않았다`);
      }
    }
    if (m.charRefs !== undefined) {
      const plan = await planCharRefRestore(charRefs, m.charRefs);
      setCharRefs((current) => applyCharRefPlan(current, plan));
      const applied = plan.reuse.length + plan.create.length;
      if (applied > 0) {
        notes.push(`레퍼런스 ${applied}개`);
        refsEnabled = true;
      }
    }
    // 참조가 켜진 상태에서 V5 Full Medium이면 High로 자동 전환한다 (E3와 동일).
    if (refsEnabled && m.effort === "medium" && hasEffortToggle(restoredModel)) {
      setEffort("high");
      notes.push("참조가 있어 High Effort로 전환했다");
    }
    if (notes.length > 0) {
      setMessage({
        text: `기록(${record.filename})의 설정을 불러왔다. ${notes.join(" · ")}.`,
        kind: "ok",
      });
    }
  }

  async function handleGenerate() {
    const basePrompt = splitEnabled ? mergePromptParts(promptParts) : prompt;
    if (!basePrompt.trim()) {
      setMessage({ text: "프롬프트를 입력해 주세요.", kind: "error" });
      return;
    }
    // V5 인페인트 + 레퍼런스는 함께 쓸 수 없다 (Medium + 레퍼런스는 High로 자동 전환된다).
    if (enabledRefs.length > 0 && !refsAllowedNow) {
      setMessage({
        text:
          source?.maskBase64 && isV5Model(effModel)
            ? "V5에서는 인페인트와 레퍼런스(Precise Reference)를 함께 쓸 수 없습니다."
            : "이 모델에서는 레퍼런스를 쓸 수 없습니다.",
        kind: "error",
      });
      return;
    }
    // 호출 직전 키를 확정한다 ("매번 입력" 방식도 이 호출에서는 쓴다).
    saveNaiKey(apiKey, keyMode);
    // 시드 확정 — 잠금이 풀려 있으면 이번 배치 시드를 그대로 남긴다 (다음 생성은 새 랜덤 시드).
    const baseSeed = seed < 0 ? randomSeed() : seed;
    if (!seedLocked) setSeed(baseSeed);
    // 슬롯 조합 × 장수 계획 (nais3 planSlotQueue와 동일). 값이 없는 슬롯이면 여기서 중단.
    let jobs: NaiQueueJob[];
    try {
      const planned = planNaiQueueJobs(
        {
          prompt: basePrompt,
          negativePrompt,
          characterPrompts: characters.map((c) => ({
            prompt: c.prompt,
            negativePrompt: c.negativePrompt,
            enabled: c.enabled,
            center: c.center,
          })),
        },
        count,
        baseSeed,
        slotLineSource(slots),
      );
      jobs = planned.jobs;
      if (planned.slotComboCount > 1) {
        setMessage({
          text: `슬롯 조합 ${planned.slotComboCount}개 × ${count}장 = ${jobs.length}장을 큐에 넣는다.`,
          kind: "ok",
        });
      }
    } catch (e) {
      if (e instanceof NaiError) {
        setMessage({ text: e.message, kind: "error" });
        return;
      }
      throw e;
    }

    // Anlas 보호 — 예약 전에 묶음 전체를 미리 확인한다 (인코딩 전에 막아야 인코딩비도 안 나간다).
    // 0 보호는 요청 자체가 무료 조건을 벗어나면 막고, upstream 가드는 묶음 요금으로 판정한다.
    // 바이브 인코딩비는 한 묶음에서 한 번만 센다 (nais3 requestCharge의 encoded 집합과 동일).
    if (spendingGuard) {
      const blocker = requestSpendingBlocker(formSpendingRequest(), formSpendingRefs());
      if (blocker) {
        setMessage({ text: `Anlas 0 보호: ${blocker}`, kind: "error" });
        return;
      }
    }
    {
      const tierKnown = subscriptionRef.current !== null;
      const charges = jobs.map((_, i) =>
        generationCharge(
          {
            ...estimateInput,
            batchCount: 1,
            unencodedVibes: i === 0 ? estimateInput.unencodedVibes : 0,
          },
          tierKnown,
        ),
      );
      const blocked = guardBlockForCharges(charges);
      if (blocked) {
        setMessage({ text: blocked, kind: "error" });
        return;
      }
    }
    // 장마다 보내기 직전 다시 확인할 요금·0 보호 정보를 붙인다 (인코딩비는 이미 확인했으니 제외).
    {
      const charge = formJobCharge();
      const spending = formSpendingRequest();
      jobs = jobs.map((j) => ({ ...j, guardCharge: charge, spendingRequest: spending }));
    }

    // 바이브 인코딩 — 미인코딩 건만 한 번에 (2 Anlas씩). 큐가 돌기 전에 끝내면
    // 장마다 다시 인코딩하지 않는다 (nais3 prepareVibes의 캐시와 같은 효과).
    const fragSrc = fragmentSource(fragments);
    let vibesForGenerate = enabledVibes.map((v) => ({
      strength: v.strength,
      encodedVibeBase64: vibeEncodingFor(v, model) ?? undefined,
      imageBase64: v.imageBase64,
      informationExtracted: v.infoExtracted,
    }));
    try {
      for (let i = 0; i < vibesForGenerate.length; i++) {
        const v = vibesForGenerate[i];
        if (v.encodedVibeBase64 || !v.imageBase64) continue;
        const encoded = await encodeNaiVibe(
          getActiveNaiKey(),
          v.imageBase64,
          v.informationExtracted ?? 0.7,
          model,
        );
        vibesForGenerate = vibesForGenerate.map((x, j) => (j === i ? { ...x, encodedVibeBase64: encoded } : x));
        const target = enabledVibes[i];
        if (target) {
          setVibes((current) => {
            const next = current.map((x) =>
              x.id === target.id ? withVibeEncoding(x, model, encoded) : x,
            );
            saveVibes(next);
            return next;
          });
        }
      }
    } catch (e) {
      if (e instanceof NaiError) {
        setMessage({ text: e.message, kind: "error" });
        return;
      }
      throw e;
    }

    const refsForGenerate = enabledRefs.map((c) => ({
      referenceType: c.refType,
      strength: c.strength,
      fidelity: c.fidelity,
      imageBase64: c.imageBase64,
      preferSameOutfit: c.preferSameOutfit,
      v5Strength: c.v5Strength,
    }));
    const sourceForGenerate = source
      ? {
          imageBase64: source.imageBase64,
          maskBase64: source.maskBase64,
          strength: i2iStrength,
          noise: i2iNoise,
        }
      : null;
    // 기록용 바이브·레퍼런스 스냅샷 — 생성 전에 한 번만 만든다 (큐 콜백은 동기라 여기서 준비).
    // 스냅샷이 전부 실패하면 모름(undefined)으로 둔다 — 빈 목록은 "쓴 게 없음"이라 다르다.
    const historyVibes = buildHistoryVibes(vibesForGenerate, enabledVibes, model);
    let historyCharRefs: NaiHistoryCharRef[] | undefined;
    try {
      const built = await buildHistoryCharRefs(refsForGenerate, enabledRefs);
      historyCharRefs =
        refsForGenerate.length > 0 && built.length === 0 ? undefined : built;
    } catch {
      historyCharRefs = undefined;
    }
    const kind: "t2i" | "i2i" | "inpaint" = source?.maskBase64
      ? "inpaint"
      : source
        ? "i2i"
        : "t2i";
    const totalSteps = effectiveSteps(effModel, shownSteps);

    setBusy(true);
    setMessage(null);
    setResults([]);
    setPreviewPng(null);
    setProgress(null);
    setGenStartAt(Date.now());
    genStartRef.current = Date.now();
    // 와일드카드 순차 카운터는 배치 시작 때 한 번만 초기화 — 장마다 다른 결과가 나온다 (nais3와 동일).
    resetSequentialCounters();

    // 이번 배치의 첫 완성작을 Director용 현재 이미지로 쓴다 (기존 동작과 동일).
    let firstImageSet = false;
    const queue = new NaiGenerationQueue({
      onChange: (items) => setQueueItems(items),
      onItemDone: (item, image) => {
        setResults((prev) => [...prev, image]);
        if (!firstImageSet) {
          firstImageSet = true;
          void imageDimensions(image.dataUrl).then((dims) => {
            setCurrentImage({
              dataUrl: image.dataUrl,
              base64: image.dataUrl.replace(/^data:[^,]+,/, ""),
              width: dims.width,
              height: dims.height,
              name: image.filename,
            });
          });
        }
        // 평균 소요 시간(EMA) 갱신 — 다음 생성의 ETA에 쓴다 (nais3와 동일).
        const started = genStartRef.current;
        if (started) {
          const d = Date.now() - started;
          if (d > 500 && d < 600000) {
            setAvgDurationMs((prev) => {
              const next = prev == null ? d : Math.round(prev * 0.7 + d * 0.3);
              try {
                localStorage.setItem("canvas-atelier-nai-gen-avg-ms", String(next));
              } catch {
                // 무시한다.
              }
              return next;
            });
          }
        }
        // 기록에는 슬롯이 채워진 실제 프롬프트를 남긴다 (불러오면 그대로 재현된다).
        const doneJob = queue.jobFor(item.id);
        const metadata: NaiHistoryMetadata = {
          prompt: doneJob.prompt,
          negativePrompt: doneJob.negativePrompt,
          model,
          width,
          height,
          steps,
          scale,
          sampler,
          ucPreset,
          qualityToggle,
          cfgRescale,
          noiseSchedule,
          variety,
          transparentBackground,
          effort,
          characterPrompts: doneJob.characterPrompts,
          useCoords,
          ...(sourceForGenerate
            ? { sourceStrength: sourceForGenerate.strength, sourceNoise: sourceForGenerate.noise }
            : {}),
          vibes: historyVibes,
          ...(historyCharRefs === undefined ? {} : { charRefs: historyCharRefs }),
        };
        void recordHistory(image, doneJob, kind, metadata);
      },
      onItemFailed: (item, error) => {
        setMessage({ text: `시드 ${item.seed} 생성 실패: ${error}`, kind: "error" });
      },
      onGuardHalt: handleQueueGuardHalt,
    });
    queueRef.current = queue;
    const created = queue.enqueue(jobs);

    // 장마다 실행할 생성 — 와일드카드는 장마다 치환한다 (nais3 preprocessRequest와 동일).
    const generateOne = async (
      job: NaiQueueJob,
      signal: AbortSignal,
      onProgress: (stepIx: number, totalSteps: number, previewDataUrl?: string) => void,
    ): Promise<NaiGeneratedImage> => {
      // 장 시작 시각 — ETA와 평균 소요 시간에 쓴다 (nais3 genStartAt과 동일).
      genStartRef.current = Date.now();
      setGenStartAt(Date.now());
      const processText = (text: string) =>
        processWildcards(removeComments(text), fragSrc);
      const opts = {
        apiKey: getActiveNaiKey(),
        model,
        prompt: processText(job.prompt),
        negativePrompt: processText(job.negativePrompt),
        width,
        height,
        steps,
        scale,
        seed: job.seed,
        sampler,
        count: 1,
        ucPreset,
        qualityToggle,
        cfgRescale,
        noiseSchedule,
        variety,
        transparentBackground,
        effort,
        characterPrompts: job.characterPrompts.map((c) => ({
          ...c,
          prompt: processText(c.prompt),
          negativePrompt: processText(c.negativePrompt),
        })),
        useCoords,
        vibes: vibesForGenerate,
        characterReferences: refsForGenerate,
        source: sourceForGenerate,
      };
      if (streamingEnabled) {
        return generateNaiImageStream(opts, {
          signal,
          onProgress: (stepIx, preview) => {
            const previewDataUrl = preview
              ? `data:image/png;base64,${bytesToBase64(preview)}`
              : undefined;
            onProgress(stepIx, totalSteps, previewDataUrl);
          },
        });
      }
      const images = await generateNaiImage(opts);
      if (images.length === 0) throw new NaiError("empty", "NovelAI 응답에 이미지가 없었다.");
      return images[0];
    };

    try {
      // 배치 안에서 이미 보낸 분을 누적해 하루 상한 판정에 넣는다.
      const batchSpentRef = { current: 0 };
      await queue.run(
        generateOne,
        (stepIx, total, previewDataUrl) => {
          setProgress({ stepIx, totalSteps: total });
          if (previewDataUrl) setPreviewPng(previewDataUrl);
        },
        makeQueueGuardCheck(batchSpentRef),
      );
      const done = created.filter((i) => i.state === "done").length;
      const failed = created.filter((i) => i.state === "failed").length;
      const cancelled = created.filter((i) => i.state === "cancelled").length;
      if (done > 0) {
        setMessage({
          text: `${done}장을 만들었다.${failed > 0 ? ` 실패 ${failed}장.` : ""}${cancelled > 0 ? ` 취소 ${cancelled}장.` : ""}`,
          kind: "ok",
        });
      } else if (failed > 0) {
        setMessage({ text: `${failed}장 생성에 실패했다.`, kind: "error" });
      }
    } finally {
      setBusy(false);
      setProgress(null);
      setPreviewPng(null);
      setGenStartAt(null);
      genStartRef.current = null;
      queueRef.current = null;
      void refreshSubscription();
    }
  }


  /**
   * 그림체 복구 — 메타데이터 요청들을 생성 큐에 넣는다.
   * 들어간 순서대로 큐 항목을 돌려준다. 생성 중이면 null을 돌려준다.
   * (NaiStyleRestore 카드가 항목별 진행 상태를 보여주는 데 쓴다.)
   */
  function handleRestoreEnqueue(jobs: NaiStyleRestoreJob[]): NaiQueueItem[] | null {
    if (busy || queueRef.current?.hasActive) {
      setMessage({ text: "지금은 생성 중이다. 끝난 뒤 다시 시도해 주세요.", kind: "error" });
      return null;
    }
    if (!getActiveNaiKey()) {
      setMessage({ text: "NAI 토큰을 먼저 입력해 주세요.", kind: "error" });
      return null;
    }
    saveNaiKey(apiKey, keyMode);

    const queueJobs: NaiQueueJob[] = jobs.map((j) => ({
      prompt: j.request.prompt,
      negativePrompt: j.request.negativePrompt,
      characterPrompts: j.request.characterPrompts.map((c) => ({ ...c, center: c.center ?? { x: 0.5, y: 0.5 }, enabled: true })),
      seed: j.request.seed,
      slotLabel: "",
      restore: j.request,
    }));

    // Anlas 보호 — 예약 전에 묶음 전체를 미리 확인한다. 복구는 항상 i2i라
    // 0 보호가 켜져 있으면 막힌다 (nais3 requestSpendingBlocker와 동일).
    for (const job of queueJobs) {
      const { charge, spending } = restoreJobGuard(job);
      job.guardCharge = charge;
      job.spendingRequest = spending;
    }
    if (spendingGuard) {
      const first = queueJobs[0];
      if (first?.spendingRequest) {
        const blocker = requestSpendingBlocker(first.spendingRequest, {
          characterCount: 0,
          vibeCount: 0,
          unencodedVibes: 0,
        });
        if (blocker) {
          setMessage({ text: `Anlas 0 보호: ${blocker}`, kind: "error" });
          return null;
        }
      }
    }
    {
      const blocked = guardBlockForCharges(
        queueJobs.map((j) => j.guardCharge as AnlasCharge),
      );
      if (blocked) {
        setMessage({ text: blocked, kind: "error" });
        return null;
      }
    }

    setBusy(true);
    setMessage(null);
    setPreviewPng(null);
    setProgress(null);
    setGenStartAt(Date.now());
    genStartRef.current = Date.now();

    let firstImageSet = false;
    const queue = new NaiGenerationQueue({
      onChange: (items) => setQueueItems(items),
      onItemDone: (item, image) => {
        setResults((prev) => [...prev, image]);
        if (!firstImageSet) {
          firstImageSet = true;
          void imageDimensions(image.dataUrl).then((dims) => {
            setCurrentImage({
              dataUrl: image.dataUrl,
              base64: image.dataUrl.replace(/^data:[^,]+,/, ""),
              width: dims.width,
              height: dims.height,
              name: image.filename,
            });
          });
        }
        const started = genStartRef.current;
        if (started) {
          const d = Date.now() - started;
          if (d > 500 && d < 600000) {
            setAvgDurationMs((prev) => {
              const next = prev == null ? d : Math.round(prev * 0.7 + d * 0.3);
              try {
                localStorage.setItem("canvas-atelier-nai-gen-avg-ms", String(next));
              } catch {
                // 무시한다.
              }
              return next;
            });
          }
        }
        const doneJob = queue.jobFor(item.id);
        const req = doneJob.restore;
        if (!req) return;
        const metadata: NaiHistoryMetadata = {
          prompt: doneJob.prompt,
          negativePrompt: doneJob.negativePrompt,
          model: req.model,
          width: req.width,
          height: req.height,
          steps: req.steps,
          scale: req.cfgScale,
          sampler: req.sampler,
          ucPreset: req.ucPreset,
          qualityToggle: false,
          cfgRescale: req.cfgRescale,
          noiseSchedule: req.noiseSchedule,
          variety: req.variety,
          transparentBackground: req.transparentBackground ?? false,
          effort: req.effort,
          characterPrompts: doneJob.characterPrompts,
          useCoords: req.useCoords,
          sourceStrength: req.source.strength,
          sourceNoise: req.source.noise,
        };
        void recordHistory(image, doneJob, "i2i", metadata);
      },
      onItemFailed: (item, error) => {
        setMessage({ text: `시드 ${item.seed} 그림체 복구 실패: ${error}`, kind: "error" });
      },
      onGuardHalt: handleQueueGuardHalt,
    });
    queueRef.current = queue;
    const created = queue.enqueue(queueJobs);

    const generateOne = async (
      job: NaiQueueJob,
      signal: AbortSignal,
      onProgress: (stepIx: number, totalSteps: number, previewDataUrl?: string) => void,
    ): Promise<NaiGeneratedImage> => {
      const req = job.restore;
      if (!req) throw new NaiError("config", "그림체 복구 요청이 없다.");
      genStartRef.current = Date.now();
      setGenStartAt(Date.now());
      const effModel =
        req.effort === "medium" && req.model === "nai-diffusion-5-full"
          ? NAI_V5_FULL_MEDIUM
          : req.model;
      const totalSteps = effectiveSteps(effModel, req.steps);
      // 메타데이터 프롬프트는 최종 병합본이라 와일드카드·주석 처리를 하지 않는다.
      const opts = {
        apiKey: getActiveNaiKey(),
        model: req.model,
        prompt: req.prompt,
        negativePrompt: req.negativePrompt,
        width: req.width,
        height: req.height,
        steps: req.steps,
        scale: req.cfgScale,
        seed: job.seed,
        sampler: req.sampler,
        count: 1,
        ucPreset: req.ucPreset,
        qualityToggle: false,
        cfgRescale: req.cfgRescale,
        noiseSchedule: req.noiseSchedule,
        variety: req.variety,
        transparentBackground: req.transparentBackground ?? false,
        effort: req.effort,
        characterPrompts: job.characterPrompts,
        useCoords: req.useCoords,
        source: {
          imageBase64: req.source.imageBase64,
          strength: req.source.strength,
          noise: req.source.noise,
        },
      };
      if (streamingEnabled) {
        return generateNaiImageStream(opts, {
          signal,
          onProgress: (stepIx, preview) => {
            const previewDataUrl = preview
              ? `data:image/png;base64,${bytesToBase64(preview)}`
              : undefined;
            onProgress(stepIx, totalSteps, previewDataUrl);
          },
        });
      }
      const images = await generateNaiImage(opts);
      if (images.length === 0) throw new NaiError("empty", "NovelAI 응답에 이미지가 없었다.");
      return images[0];
    };

    const batchSpentRef = { current: 0 };
    void queue
      .run(
        generateOne,
        (stepIx, total, previewDataUrl) => {
          setProgress({ stepIx, totalSteps: total });
          if (previewDataUrl) setPreviewPng(previewDataUrl);
        },
        makeQueueGuardCheck(batchSpentRef),
      )
      .then(() => {
        const done = created.filter((i) => i.state === "done").length;
        const failed = created.filter((i) => i.state === "failed").length;
        const cancelled = created.filter((i) => i.state === "cancelled").length;
        if (done > 0) {
          setMessage({
            text: `그림체 복구 ${done}장을 만들었다.${failed > 0 ? ` 실패 ${failed}장.` : ""}${cancelled > 0 ? ` 취소 ${cancelled}장.` : ""}`,
            kind: "ok",
          });
        } else if (failed > 0) {
          setMessage({ text: `${failed}장 그림체 복구에 실패했다.`, kind: "error" });
        }
      })
      .finally(() => {
        setBusy(false);
        setProgress(null);
        setPreviewPng(null);
        setGenStartAt(null);
        genStartRef.current = null;
        queueRef.current = null;
        void refreshSubscription();
      });
    return created;
  }

  /**
   * 씬 — 지금 생성 폼 설정을 출연 1개분의 기준 요청으로 만든다.
   * nais3 buildCastRequest와 동일 (출연이 있으면 그 출연의 캐릭터·레퍼런스로,
   * 없으면 지금 폼에서 켠 것들로. 프리셋 캐릭터 바인드는 nais3에서도 생성 시
   * 읽지 않으므로 적용하지 않는다).
   */
  function buildSceneCastRequest(
    cast: NaiSceneCast | null,
    baseSeed: number,
  ): {
    request: NaiSceneBaseRequest;
    vibes: NaiVibeInput[];
    characterReferences: NaiCharRefInput[];
    source: NaiSourceInput | null;
  } {
    const castCharacters = cast
      ? characters.filter((c) => cast.characterIds.includes(c.id))
      : characters.filter((c) => c.enabled);
    const castVibes = cast ? vibes.filter((v) => cast.vibeIds.includes(v.id)) : enabledVibes;
    const castRefs = cast ? charRefs.filter((r) => cast.charRefIds.includes(r.id)) : enabledRefs;
    return {
      request: {
        prompt: effectivePrompt,
        negativePrompt,
        promptParts: splitEnabled ? promptParts : undefined,
        width,
        height,
        source: source ? { width: source.width, height: source.height } : null,
        characterPrompts: castCharacters.map((c) => ({
          prompt: c.prompt,
          negativePrompt: c.negativePrompt,
          enabled: true,
          center: c.center,
        })),
        seed: baseSeed,
      },
      vibes: castVibes.map((v) => ({
        strength: v.strength,
        encodedVibeBase64: vibeEncodingFor(v, model) ?? undefined,
        imageBase64: v.imageBase64,
        informationExtracted: v.infoExtracted,
      })),
      characterReferences: castRefs.map((c) => ({
        referenceType: c.refType,
        strength: c.strength,
        fidelity: c.fidelity,
        imageBase64: c.imageBase64,
        preferSameOutfit: c.preferSameOutfit,
        v5Strength: c.v5Strength,
      })),
      source: source
        ? {
            imageBase64: source.imageBase64,
            maskBase64: source.maskBase64,
            strength: i2iStrength,
            noise: i2iNoise,
          }
        : null,
    };
  }

  /**
   * 씬 큐 실행 — handleRestoreEnqueue와 같은 구조.
   * 장마다 씬이 적용된 프롬프트·해상도·레퍼런스로 생성하고, 완성될 때마다
   * 기록 + 씬 이미지로 저장한다. `deducted`가 true면 취소된 항목의 예약을
   * 씬으로 되돌린다 (nais3 restoreReservations와 동일).
   */
  async function runSceneQueue(
    jobs: NaiQueueJob[],
    deducted: boolean,
    label: string,
  ): Promise<NaiQueueItem[]> {
    const kind: "t2i" | "i2i" | "inpaint" = source?.maskBase64
      ? "inpaint"
      : source
        ? "i2i"
        : "t2i";
    const totalSteps = effectiveSteps(effModel, shownSteps);

    setBusy(true);
    setMessage(null);
    setResults([]);
    setPreviewPng(null);
    setProgress(null);
    setGenStartAt(Date.now());
    genStartRef.current = Date.now();
    resetSequentialCounters();

    // 기록용 바이브·레퍼런스 스냅샷 — 캐스트별로 한 번만 만든다 (큐 콜백은 동기라 여기서 준비).
    // 입력값으로 현재 항목을 찾아 이름·썸네일을 붙인다. 못 찾은 항목은 빼고,
    // 인코딩이 없는 바이브(씬 1장 생성은 전송 시점에 인코딩한다)는 기록에서 뺀다.
    const sceneSnapshots = new Map<
      string,
      { vibes?: NaiHistoryVibe[]; charRefs?: NaiHistoryCharRef[] }
    >();
    for (const job of jobs) {
      const req = job.scene;
      if (!req || sceneSnapshots.has(req.castId)) continue;
      const vibeItems = matchVibeItems(req.vibes, vibes);
      const keptVibeInputs = req.vibes.filter((_, i) => vibeItems[i] !== null);
      const keptVibeItems = vibeItems.filter((v): v is NaiVibeItem => v !== null);
      const builtVibes = buildHistoryVibes(keptVibeInputs, keptVibeItems, model);
      const refItems = matchCharRefItems(req.characterReferences, charRefs);
      const keptRefInputs = req.characterReferences.filter((_, i) => refItems[i] !== null);
      const keptRefItems = refItems.filter((r): r is NaiCharRefItem => r !== null);
      const builtRefs = await buildHistoryCharRefs(keptRefInputs, keptRefItems);
      sceneSnapshots.set(req.castId, {
        // 쓴 게 없으면 [] (불러올 때 전부 끈다). 못 찾은 것만 있으면 모름(undefined).
        vibes:
          req.vibes.length === 0 ? [] : builtVibes.length > 0 ? builtVibes : undefined,
        charRefs:
          req.characterReferences.length === 0
            ? []
            : builtRefs.length > 0
              ? builtRefs
              : undefined,
      });
    }

    let firstImageSet = false;
    const queue = new NaiGenerationQueue({
      onChange: (items) => setQueueItems(items),
      onItemDone: (item, image) => {
        setResults((prev) => [...prev, image]);
        if (!firstImageSet) {
          firstImageSet = true;
          void imageDimensions(image.dataUrl).then((dims) => {
            setCurrentImage({
              dataUrl: image.dataUrl,
              base64: image.dataUrl.replace(/^data:[^,]+,/, ""),
              width: dims.width,
              height: dims.height,
              name: image.filename,
            });
          });
        }
        const started = genStartRef.current;
        if (started) {
          const d = Date.now() - started;
          if (d > 500 && d < 600000) {
            setAvgDurationMs((prev) => {
              const next = prev == null ? d : Math.round(prev * 0.7 + d * 0.3);
              try {
                localStorage.setItem("canvas-atelier-nai-gen-avg-ms", String(next));
              } catch {
                // 무시한다.
              }
              return next;
            });
          }
        }
        const doneJob = queue.jobFor(item.id);
        const sceneReq = doneJob.scene;
        const sceneSnap = sceneReq ? sceneSnapshots.get(sceneReq.castId) : undefined;
        const metadata: NaiHistoryMetadata = {
          prompt: doneJob.prompt,
          negativePrompt: doneJob.negativePrompt,
          model,
          width: sceneReq ? sceneReq.width : width,
          height: sceneReq ? sceneReq.height : height,
          steps,
          scale,
          sampler,
          ucPreset,
          qualityToggle,
          cfgRescale,
          noiseSchedule,
          variety,
          transparentBackground,
          effort,
          characterPrompts: doneJob.characterPrompts,
          useCoords,
          ...(sceneReq?.source
            ? { sourceStrength: sceneReq.source.strength, sourceNoise: sceneReq.source.noise }
            : {}),
          ...(sceneSnap?.vibes === undefined ? {} : { vibes: sceneSnap.vibes }),
          ...(sceneSnap?.charRefs === undefined ? {} : { charRefs: sceneSnap.charRefs }),
        };
        void recordHistory(image, doneJob, kind, metadata);
        if (sceneReq) {
          void addSceneImage({
            sceneId: sceneReq.sceneId,
            image,
            kind,
            metadata,
          });
        }
      },
      onItemFailed: (item, error) => {
        setMessage({ text: `시드 ${item.seed} 생성 실패: ${error}`, kind: "error" });
      },
      onGuardHalt: handleQueueGuardHalt,
    });
    queueRef.current = queue;
    const created = queue.enqueue(jobs);

    const generateOne = async (
      job: NaiQueueJob,
      signal: AbortSignal,
      onProgress: (stepIx: number, totalSteps: number, previewDataUrl?: string) => void,
    ): Promise<NaiGeneratedImage> => {
      const sceneReq = job.scene;
      if (!sceneReq) throw new NaiError("config", "씬 요청이 없다.");
      genStartRef.current = Date.now();
      setGenStartAt(Date.now());
      const processText = (text: string) =>
        processWildcards(removeComments(text), fragmentSource(fragments));
      const opts = {
        apiKey: getActiveNaiKey(),
        model,
        prompt: processText(job.prompt),
        negativePrompt: processText(job.negativePrompt),
        width: sceneReq.width,
        height: sceneReq.height,
        steps,
        scale,
        seed: job.seed,
        sampler,
        count: 1,
        ucPreset,
        qualityToggle,
        cfgRescale,
        noiseSchedule,
        variety,
        transparentBackground,
        effort,
        characterPrompts: job.characterPrompts.map((c) => ({
          ...c,
          prompt: processText(c.prompt),
          negativePrompt: processText(c.negativePrompt),
        })),
        useCoords,
        vibes: sceneReq.vibes,
        characterReferences: sceneReq.characterReferences,
        source: sceneReq.source,
      };
      if (streamingEnabled) {
        return generateNaiImageStream(opts, {
          signal,
          onProgress: (stepIx, preview) => {
            const previewDataUrl = preview
              ? `data:image/png;base64,${bytesToBase64(preview)}`
              : undefined;
            onProgress(stepIx, totalSteps, previewDataUrl);
          },
        });
      }
      const images = await generateNaiImage(opts);
      if (images.length === 0) throw new NaiError("empty", "NovelAI 응답에 이미지가 없었다.");
      return images[0];
    };

    try {
      const batchSpentRef = { current: 0 };
      await queue.run(
        generateOne,
        (stepIx, total, previewDataUrl) => {
          setProgress({ stepIx, totalSteps: total });
          if (previewDataUrl) setPreviewPng(previewDataUrl);
        },
        makeQueueGuardCheck(batchSpentRef),
      );
      const done = created.filter((i) => i.state === "done").length;
      const failed = created.filter((i) => i.state === "failed").length;
      const cancelled = created.filter((i) => i.state === "cancelled").length;
      if (done > 0) {
        setMessage({
          text: `${label} ${done}장을 만들었다.${failed > 0 ? ` 실패 ${failed}장.` : ""}${cancelled > 0 ? ` 취소 ${cancelled}장.` : ""}`,
          kind: "ok",
        });
      } else if (failed > 0) {
        setMessage({ text: `${label} ${failed}장 생성에 실패했다.`, kind: "error" });
      }
      // 취소된 항목의 예약은 씬으로 되돌린다 (예약을 차감한 일괄 생성만).
      if (deducted && cancelled > 0) {
        const toRestore: { sceneId: string; castId: string }[] = [];
        for (const item of created) {
          if (item.state !== "cancelled") continue;
          try {
            const job = queue.jobFor(item.id);
            if (job.scene) toRestore.push({ sceneId: job.scene.sceneId, castId: job.scene.castId });
          } catch {
            // 작업이 없으면 건너뛴다.
          }
        }
        if (toRestore.length > 0) await restoreSceneReservations(toRestore);
      }
    } finally {
      setBusy(false);
      setProgress(null);
      setPreviewPng(null);
      setGenStartAt(null);
      genStartRef.current = null;
      queueRef.current = null;
      setSceneRefresh((n) => n + 1);
      void refreshSubscription();
    }
    return created;
  }

  /**
   * 씬 예약 일괄 생성 — 모든 프리셋의 예약을 프리셋 순서대로 전부 큐에 넣는다.
   * nais3 generateReserved와 동일 (출연-major 순서, 씬마다 시드 오프셋 리셋,
   * 슬롯이 있으면 조합마다 펼친다). 들어간 순서대로 큐 항목을 돌려준다.
   * 생성 중이면 null을 돌려준다.
   */
  async function handleSceneEnqueueAll(): Promise<NaiQueueItem[] | null> {
    if (busy || queueRef.current?.hasActive) {
      setMessage({ text: "지금은 생성 중이다. 끝난 뒤 다시 시도해 주세요.", kind: "error" });
      return null;
    }
    if (!getActiveNaiKey()) {
      setMessage({ text: "NAI 토큰을 먼저 입력해 주세요.", kind: "error" });
      return null;
    }
    const allScenes = (await listAllScenes()).filter((s) => s.reserveCount > 0);
    if (allScenes.length === 0) {
      setMessage({ text: "예약된 장이 없다. 카드의 +를 눌러 예약해 주세요.", kind: "error" });
      return null;
    }
    const casts = loadSceneCasts();
    const baseSeed = seed < 0 ? randomSeed() : seed;
    if (!seedLocked) setSeed(baseSeed);

    // 레퍼런스 제한 — V5 인페인트 + 레퍼런스는 함께 쓸 수 없다 (Medium + 레퍼런스는 High로 자동 전환된다).
    const usedCastIds = new Set<string>();
    for (const scene of allScenes) {
      for (const castId of Object.keys(scene.reserves)) usedCastIds.add(castId);
    }
    const usedRefs = casts
      .filter((c) => usedCastIds.has(c.id))
      .flatMap((c) => c.charRefIds);
    if (usedRefs.length > 0 && !refsAllowedNow) {
      setMessage({
        text:
          source?.maskBase64 && isV5Model(effModel)
            ? "V5에서는 인페인트와 레퍼런스(Precise Reference)를 함께 쓸 수 없습니다."
            : "이 모델에서는 레퍼런스를 쓸 수 없습니다.",
        kind: "error",
      });
      return null;
    }

    // 바이브 인코딩 — 이번 예약에서 쓰는 미인코딩 건만 한 번에 (2 Anlas씩).
    const usedVibeIds = new Set<string>([
      ...enabledVibes.map((v) => v.id),
      ...casts.filter((c) => usedCastIds.has(c.id)).flatMap((c) => c.vibeIds),
    ]);
    // Anlas 보호 — 인코딩 전에 미리 확인한다 (인코딩비도 Anlas라, 막히면 인코딩부터 안 한다).
    if (spendingGuard || anlasGuardEnabled(guard)) {
      const usedRefItems = charRefs.filter((r) => usedRefs.includes(r.id));
      const toEncode = vibes.filter(
        (v) => usedVibeIds.has(v.id) && !vibeEncodingFor(v, model) && v.imageBase64,
      );
      if (spendingGuard) {
        const blocker = requestSpendingBlocker(
          {
            model: effModel,
            width,
            height,
            steps: effectiveSteps(effModel, shownSteps),
            hasSource: Boolean(source),
          },
          {
            characterCount: sentReferenceCount(
              usedRefItems.map((r) => r.refType),
              effModel,
              Boolean(source?.maskBase64),
            ),
            vibeCount: usedVibeIds.size,
            unencodedVibes: toEncode.length,
          },
        );
        if (blocker) {
          setMessage({ text: `Anlas 0 보호: ${blocker}`, kind: "error" });
          return null;
        }
      }
      if (toEncode.length > 0) {
        const blocked = guardBlockForCharges([
          { cost: toEncode.length * 2, reasons: ["vibeEncoding"] },
        ]);
        if (blocked) {
          setMessage({ text: blocked, kind: "error" });
          return null;
        }
      }
    }
    try {
      for (const target of vibes.filter(
        (v) => usedVibeIds.has(v.id) && !vibeEncodingFor(v, model) && v.imageBase64,
      )) {
        const encoded = await encodeNaiVibe(
          getActiveNaiKey(),
          target.imageBase64,
          target.infoExtracted ?? 0.7,
          model,
        );
        setVibes((current) => {
          const next = current.map((x) =>
            x.id === target.id ? withVibeEncoding(x, model, encoded) : x,
          );
          saveVibes(next);
          return next;
        });
      }
    } catch (e) {
      if (e instanceof NaiError) {
        setMessage({ text: e.message, kind: "error" });
        return null;
      }
      throw e;
    }

    saveNaiKey(apiKey, keyMode);
    const castRequests = [{ castId: "", ...buildSceneCastRequest(null, baseSeed) }].concat(
      casts.map((cast) => ({ castId: cast.id, ...buildSceneCastRequest(cast, baseSeed) })),
    );
    let planned: ReturnType<typeof planSceneReservations>;
    try {
      planned = planSceneReservations(
        allScenes,
        castRequests.map(({ castId, request }) => ({ castId, request })),
        seedLocked,
        randomSeed,
      );
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : String(e), kind: "error" });
      return null;
    }

    // 슬롯 조합 펼치기 — nais3 expandSlotReservations와 동일.
    // 한 예약(=1장)은 조합마다 1장씩, 같은 시드를 쓴다.
    const slotSource = slotLineSource(slots);
    const jobs: NaiQueueJob[] = [];
    try {
      for (const req of planned.requests) {
        const texts = [
          req.prompt,
          req.negativePrompt,
          ...req.characterPrompts.flatMap((c) => [c.prompt, c.negativePrompt]),
        ];
        const { slots: defs, missing } = findSlotDefinitions(texts, slotSource);
        if (missing.length > 0) {
          throw new NaiError(
            "config",
            `슬롯 ${missing.map((name) => `"${name}"`).join(", ")}에 체크된 항목이 없습니다. 슬롯 목록에서 만들거나 항목을 체크하세요.`,
          );
        }
        const castReq = castRequests.find((c) => c.castId === req.castId);
        if (!castReq) continue;
        for (const expansion of expandSlotCombinations(texts, slotSource, defs)) {
          const [filledPrompt, filledNegative, ...filledChars] = expansion.texts;
          jobs.push({
            prompt: filledPrompt,
            negativePrompt: filledNegative,
            characterPrompts: req.characterPrompts.map((c, i) => ({
              ...c,
              prompt: filledChars[i * 2] ?? c.prompt,
              negativePrompt: filledChars[i * 2 + 1] ?? c.negativePrompt,
            })),
            seed: req.seed,
            slotLabel: expansion.slotLabel,
            scene: {
              sceneId: req.sceneId,
              castId: req.castId,
              width: req.width,
              height: req.height,
              vibes: castReq.vibes,
              characterReferences: castReq.characterReferences,
              source: castReq.source,
            },
          });
        }
      }
    } catch (e) {
      if (e instanceof NaiError) {
        setMessage({ text: e.message, kind: "error" });
        return null;
      }
      throw e;
    }
    if (jobs.length > MAX_SLOT_QUEUE) {
      setMessage({
        text: `예약 ${jobs.length}장은 한 번에 예약할 수 있는 ${MAX_SLOT_QUEUE}장을 넘습니다.`,
        kind: "error",
      });
      return null;
    }

    // Anlas 보호 — 예약을 차감하기 전에 생성 요금 전체를 미리 확인한다.
    // (인코딩비는 이미 확인했고, 여기서 세는 요금에는 인코딩비가 들어가지 않는다.)
    for (const job of jobs) {
      const { charge, spending } = sceneJobGuard(job);
      job.guardCharge = charge;
      job.spendingRequest = spending;
    }
    {
      const blocked = guardBlockForCharges(jobs.map((j) => j.guardCharge as AnlasCharge));
      if (blocked) {
        setMessage({ text: blocked, kind: "error" });
        return null;
      }
    }

    // 예약을 차감한다 (큐에 넣는 순간 — nais3 enqueueReservedScenes와 동일).
    for (const [sceneId, reserves] of planned.remaining) {
      await setSceneReserves(sceneId, reserves);
    }
    setSceneRefresh((n) => n + 1);
    setMessage({ text: `${jobs.length}장을 큐에 넣는다.`, kind: "ok" });
    return runSceneQueue(jobs, true, "씬 생성");
  }

  /**
   * 이 씬 1장 바로 생성 — 예약 없이, 현재 선택된 출연으로 (NAIS2식).
   * 생성 중이면 아무것도 하지 않는다.
   */
  async function handleSceneGenerateOne(sceneId: string, castId: string): Promise<void> {
    if (busy || queueRef.current?.hasActive) {
      setMessage({ text: "지금은 생성 중이다. 끝난 뒤 다시 시도해 주세요.", kind: "error" });
      return;
    }
    if (!getActiveNaiKey()) {
      setMessage({ text: "NAI 토큰을 먼저 입력해 주세요.", kind: "error" });
      return;
    }
    const scene = (await listAllScenes()).find((s) => s.id === sceneId);
    if (!scene) {
      setMessage({ text: "씬을 찾을 수 없다.", kind: "error" });
      return;
    }
    const casts = loadSceneCasts();
    const cast = castId ? (casts.find((c) => c.id === castId) ?? null) : null;
    if (cast && cast.charRefIds.length > 0 && !refsAllowedNow) {
      setMessage({
        text:
          source?.maskBase64 && isV5Model(effModel)
            ? "V5에서는 인페인트와 레퍼런스(Precise Reference)를 함께 쓸 수 없습니다."
            : "이 모델에서는 레퍼런스를 쓸 수 없습니다.",
        kind: "error",
      });
      return;
    }
    const baseSeed = seed < 0 ? randomSeed() : seed;
    if (!seedLocked) setSeed(baseSeed);
    saveNaiKey(apiKey, keyMode);
    const { request, vibes: castVibes, characterReferences, source: castSource } =
      buildSceneCastRequest(cast, baseSeed);
    const planned = applySceneRequest(request, scene);
    const job: NaiQueueJob = {
      prompt: planned.prompt,
      negativePrompt: planned.negativePrompt,
      characterPrompts: planned.characterPrompts,
      seed: sceneSeedFor(0, seedLocked, baseSeed),
      slotLabel: "",
      scene: {
        sceneId: scene.id,
        castId: cast?.id ?? "",
        width: planned.width,
        height: planned.height,
        vibes: castVibes,
        characterReferences,
        source: castSource,
      },
    };
    // Anlas 보호 — 보내기 전에 미리 확인한다 (미인코딩 바이브 비용 포함).
    {
      const { charge, spending } = sceneJobGuard(job);
      job.guardCharge = charge;
      job.spendingRequest = spending;
      if (spendingGuard) {
        const blocker = requestSpendingBlocker(spending, {
          characterCount: sentReferenceCount(
            characterReferences.map((r) => r.referenceType),
            effModel,
            Boolean(castSource?.maskBase64),
          ),
          vibeCount: castVibes.length,
          unencodedVibes: castVibes.filter((v) => !v.encodedVibeBase64).length,
        });
        if (blocker) {
          setMessage({ text: `Anlas 0 보호: ${blocker}`, kind: "error" });
          return;
        }
      }
      const blocked = guardBlockForCharges([charge]);
      if (blocked) {
        setMessage({ text: blocked, kind: "error" });
        return;
      }
    }
    await runSceneQueue([job], false, "씬 1장");
  }

  async function handleSaveAll() {
    if (results.length === 0) return;
    setSaving(true);
    try {
      let saved = 0;
      let lastMethod = "";
      for (const r of results) {
        const res = await saveImageBlob(r.blob, r.filename, saveFolder || undefined);
        lastMethod = saveMethodLabel(res);
        saved++;
      }
      setMessage({ text: `${saved}장을 저장했다. ${lastMethod}`, kind: "ok" });
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") {
        setMessage({ text: "저장을 취소했다.", kind: "error" });
      } else {
        setMessage({ text: "저장에 실패했다. 다운로드로 다시 시도해 주세요.", kind: "error" });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveOne(r: NaiGeneratedImage) {
    setSaving(true);
    try {
      const res = await saveImageBlob(r.blob, r.filename, saveFolder || undefined);
      setMessage({ text: saveMethodLabel(res), kind: "ok" });
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") {
        setMessage({ text: "저장을 취소했다.", kind: "error" });
      } else {
        setMessage({ text: "저장에 실패했다.", kind: "error" });
      }
    } finally {
      setSaving(false);
    }
  }

  /** 만든 이미지의 프롬프트 태그를 캔버스의 이미지 노드로 보낸다 (images[]는 빈 배열 유지). */
  async function handleSendTags(r: NaiGeneratedImage) {
    const tags = promptToTags(effectivePrompt);
    if (tags.length === 0) {
      setMessage({ text: "보낼 태그가 없다. 프롬프트에 쉼표로 태그를 적어 주세요.", kind: "error" });
      return;
    }
    // Tauri 창은 window.opener가 없어서 Tauri 이벤트로 보낸다.
    if (isTauri()) {
      try {
        const { emit } = await import("@tauri-apps/api/event");
        await emit(NAI_TAGS_MESSAGE, { tags, prompt, filename: r.filename });
        setMessage({ text: `태그 ${tags.length}개를 캔버스 이미지 노드로 보냈다.`, kind: "ok" });
      } catch {
        setMessage({ text: "태그를 보내지 못했다. 다시 시도해 주세요.", kind: "error" });
      }
      return;
    }
    if (!window.opener) {
      setMessage({ text: "캔버스 창이 열려 있지 않다. 캔버스에서 'NAI 열기'로 다시 열어 주세요.", kind: "error" });
      return;
    }
    window.opener.postMessage(
      { type: NAI_TAGS_MESSAGE, tags, prompt, filename: r.filename },
      window.location.origin,
    );
    setMessage({ text: `태그 ${tags.length}개를 캔버스 이미지 노드로 보냈다.`, kind: "ok" });
  }

  /** NAI 창을 닫는다. Tauri면 창 API로, 웹이면 window.close()로 닫는다. */
  async function closeNaiWindow() {
    if (isTauri()) {
      try {
        const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
        await getCurrentWebviewWindow().close();
        return;
      } catch {
        // 떨어지면 아래 window.close()로 시도한다.
      }
    }
    window.close();
  }

  function openInDirector(r: NaiGeneratedImage) {
    void imageDimensions(r.dataUrl).then((dims) => {
      setCurrentImage({
        dataUrl: r.dataUrl,
        base64: r.dataUrl.replace(/^data:[^,]+,/, ""),
        width: dims.width,
        height: dims.height,
        name: r.filename,
      });
      setTab("director");
    });
  }

  const sizeValue = `${width}×${height}`;
  const allSizes = [...NAI_SIZES, ...customSizes];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", fontFamily: "sans-serif", fontSize: 13, background: "var(--nai-paper)", color: "var(--nai-ink)" }}>
      <header style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderBottom: "1px solid var(--nai-line)" }}>
        <h1 style={{ fontSize: 16, margin: 0 }}>NAI</h1>
        <span style={{ color: "var(--nai-muted)", fontSize: 12 }}>캔버스 아틀리에 — 이미지 생성 + Director 도구</span>
        <span style={{ flex: 1 }} />
        <button
          onClick={handleThemeToggle}
          data-nai-theme-toggle
          title={themeId === "dark" ? "라이트 테마로 바꾸기" : "다크 테마로 바꾸기"}
        >
          {themeId === "dark" ? "☀ 라이트" : "🌙 다크"}
        </button>
        <button onClick={() => void closeNaiWindow()}>닫기</button>
      </header>

      <div style={{ display: "flex", gap: 4, padding: "8px 12px 0" }}>
        {(
          [
            ["generate", "이미지 생성"],
            ["director", "Director 도구"],
            ["convert", "포맷 변환"],
            ["history", "기록"],
            ["library", "라이브러리"],
            ["scene", "씬"],
          ] as [NaiTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            style={{
              padding: "6px 12px",
              borderRadius: 4,
              border: tab === id ? "2px solid var(--nai-accent)" : "1px solid var(--nai-line)",
              background: tab === id ? "var(--nai-accent-soft)" : "var(--nai-surface)",
              cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {message && (
        <p
          style={{
            margin: "8px 12px 0",
            padding: 8,
            background: message.kind === "error" ? "var(--nai-err-bg)" : "var(--nai-ok-bg)",
            color: message.kind === "error" ? "var(--nai-err-ink)" : "var(--nai-ok-ink)",
            fontSize: 12,
          }}
        >
          {message.text}
        </p>
      )}

      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {tab === "generate" && (
          <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
            <div
              data-nai-col="prompt"
              style={{ width: 360, flexShrink: 0, overflowY: "auto", padding: 12, borderRight: "1px solid var(--nai-line)" }}
            >
            <h2 style={{ fontSize: 14, marginTop: 0 }}>NAI API 키 (직접 입력)</h2>
            <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0" }}>
              각자 자기 NovelAI 토큰을 직접 넣어서 쓴다. 공용 백엔드·공유 키 없음. 키는 서버로 안
              보낸다. 토큰은 NovelAI 계정 설정에서 받는 영구 액세스 토큰이다.
            </p>
            <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
              NAI 토큰
              <input
                type="password"
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setKeySaved(false);
                }}
                placeholder="NovelAI 영구 액세스 토큰"
                autoComplete="off"
                style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
              />
            </label>
            <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "2px 0 4px" }}>
              {keySaved ? `저장된 키 있음 (${maskNaiKey(apiKey)})` : "저장된 키 없음"}
            </p>
            <div style={{ fontSize: 12, marginBottom: 4 }}>
              키 저장 방식:
              {(["browser", "session", "none"] as KeyStorageMode[]).map((m) => (
                <label key={m} style={{ display: "block", marginTop: 2 }}>
                  <input
                    type="radio"
                    name="nai-key-mode"
                    checked={keyMode === m}
                    onChange={() => setKeyMode(m)}
                  />{" "}
                  {m === "browser" ? "브라우저에 저장" : m === "session" ? "이번 세션만" : "매번 입력 (저장 안 함)"}
                </label>
              ))}
            </div>
            <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
              <button onClick={handleSaveKey}>키 저장</button>
              <button onClick={handleClearKey} disabled={!keySaved && !apiKey}>
                키 지우기
              </button>
              <button onClick={() => void refreshSubscription()} disabled={subLoading}>
                구독 새로고침
              </button>
            </div>
            <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0 12px" }}>
              구독:{" "}
              {subLoading
                ? "불러오는 중..."
                : subscription
                  ? `${subscription.tier} · Anlas ${subscription.anlasFixed + subscription.anlasPurchased}${subscription.usage ? ` · Opus 게이지 ${Math.max(0, Math.round(subscription.usage.percent))}%${subscription.usage.isNegative ? " (바닥남 — V5는 Anlas로)" : ""} · ${formatOpusUsageRefill(subscription.usage)}` : ""}${subscription.expired ? " · 만료됨" : ""}`
                  : subError
                    ? "구독 정보를 불러오지 못했다. 웹 브라우저에서는 NovelAI 직접 호출이 막혀 있을 수 있다 (exe에서는 된다)."
                    : "키를 저장하면 구독 정보(Anlas 잔액·Opus 게이지)를 불러온다."}
            </p>
            {/* Anlas 보호 (nais3 무료 범위 지킴이 + Anlas 0 보호와 동일). 기본 켜짐. */}
            <div
              style={{
                fontSize: 12,
                border: "1px solid var(--nai-line)",
                borderRadius: 4,
                padding: 8,
                margin: "4px 0 12px",
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Anlas 보호</div>
              <label style={{ display: "block", marginTop: 2 }}>
                <input
                  type="checkbox"
                  checked={guard.blockPaid}
                  onChange={(e) => changeGuard({ blockPaid: e.target.checked })}
                />{" "}
                무료가 아니면 생성하지 않기
              </label>
              <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "2px 0 4px 22px" }}>
                Anlas가 드는 요청(생성·바이브 인코딩·업스케일·디렉터 툴)은 보내지 않고 이유를 알려
                줍니다.
              </p>
              <label style={{ display: "block", marginTop: 2 }}>
                <input
                  type="checkbox"
                  checked={spendingGuard}
                  onChange={(e) => changeSpendingGuard(e.target.checked)}
                />{" "}
                Anlas 0 보호
              </label>
              <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "2px 0 4px 22px" }}>
                무료로 확인되지 않는 생성은 보내지 않습니다 (Opus, 1024×1024 이하, 28스텝 이하,
                i2i·캐릭터 레퍼런스·새 바이브 인코딩 없음). V5 게이지가 바닥나면 남은 예약도 멈춥니다.
              </p>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
                <span
                  style={{
                    color:
                      guard.dailyCapEnabled && spentToday !== null && spentToday >= guard.dailyCap
                        ? "var(--nai-danger-ink)"
                        : "var(--nai-muted)",
                  }}
                >
                  하루 Anlas 상한: 오늘 {spentToday ?? "-"} / {guard.dailyCap} Anlas
                </span>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={capText}
                  onChange={(e) => setCapText(e.target.value)}
                  onBlur={() => {
                    const next = normalizeDailyAnlasCap(capText);
                    setCapText(String(next));
                    if (next !== guard.dailyCap) changeGuard({ dailyCap: next });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  aria-label="하루 Anlas 상한 값"
                  style={{ width: 80, padding: 4, textAlign: "right" }}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={guard.dailyCapEnabled}
                    onChange={(e) => changeGuard({ dailyCapEnabled: e.target.checked })}
                  />{" "}
                  상한 적용
                </label>
              </div>
              <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "2px 0 0" }}>
                오늘(자정부터) 쓴 Anlas에 이번 요청을 더해 상한을 넘으면 보내지 않고 남은 예약을
                멈춥니다.
              </p>
            </div>
            <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0 12px" }}>
              주의: NovelAI는 브라우저 직접 호출(CORS)을 허용하지 않아서, 웹 브라우저에서는 생성이
              막힐 수 있다. 막히면 안내가 뜬다. 저장 폴더:{" "}
              {saveFolder ? saveFolder : "(미지정 — 저장할 때 물어본다)"}
            </p>

            <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
              모델
              <select
                value={model}
                onChange={(e) => handleModelChange(e.target.value as NaiModelId)}
                style={{ display: "block", width: "100%", marginTop: 2, padding: 4 }}
              >
                {NAI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            {hasEffortToggle(model) && (
              <div style={{ fontSize: 12, marginBottom: 4 }}>
                Effort
                <div style={{ display: "flex", gap: 4, marginTop: 2 }}>
                  {(["medium", "high"] as NaiEffort[]).map((level) => {
                    // NAI 공식: 참조가 있으면 Medium을 쓸 수 없다 — 참조를 모두 끄면 다시 쓸 수 있다.
                    const mediumDisabled = level === "medium" && enabledRefs.length > 0;
                    return (
                      <button
                        key={level}
                        onClick={() => setEffort(level)}
                        disabled={mediumDisabled}
                        title={
                          mediumDisabled
                            ? "캐릭터 참조가 켜져 있어 Medium을 쓸 수 없습니다. 참조를 모두 끄면 다시 쓸 수 있습니다."
                            : level === "medium"
                              ? "Medium effort는 steps 14·샘플러·UC Heavy로 고정되고, 사용자 네거티브는 보내지 않으며 CFG Rescale이 없다."
                              : "High effort (기본 설정 사용)"
                        }
                        style={{
                          flex: 1,
                          padding: "6px 12px",
                          borderRadius: 4,
                          border: effort === level ? "2px solid #333" : "1px solid #bbb",
                          background: effort === level ? "var(--nai-surface-2)" : "var(--nai-surface)",
                          cursor: mediumDisabled ? "not-allowed" : "pointer",
                          opacity: mediumDisabled ? 0.5 : 1,
                        }}
                      >
                        {level === "medium" ? "Medium" : "High"}
                      </button>
                    );
                  })}
                </div>
                {medium && (
                  <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0 0" }}>
                    Medium effort는 steps 14·샘플러·UC Heavy로 고정되고, 사용자 네거티브는 보내지
                    않으며 CFG Rescale이 없다. High 설정은 그대로 저장돼 있다.
                  </p>
                )}
                {enabledRefs.length > 0 && (
                  <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0 0" }}>
                    캐릭터 참조가 켜져 있어 Medium을 쓸 수 없습니다. 참조를 모두 끄면 다시 쓸 수
                    있습니다.
                  </p>
                )}
              </div>
            )}
            <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
              크기
              <select
                value={sizeValue}
                onChange={(e) => {
                  const found = allSizes.find((s) => `${s.width}×${s.height}` === e.target.value);
                  if (found) {
                    setWidth(found.width);
                    setHeight(found.height);
                  }
                }}
                style={{ display: "block", width: "100%", marginTop: 2, padding: 4 }}
              >
                {NAI_SIZES.map((s) => (
                  <option key={s.label} value={`${s.width}×${s.height}`}>
                    {s.label}
                  </option>
                ))}
                {customSizes.length > 0 && (
                  <optgroup label="커스텀">
                    {customSizes.map((s) => (
                      <option key={s.label} value={`${s.width}×${s.height}`}>
                        {s.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {!allSizes.some((s) => `${s.width}×${s.height}` === sizeValue) && (
                  <option value={sizeValue}>{sizeValue}</option>
                )}
              </select>
            </label>
            <div style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 12, marginBottom: 4 }}>
              <input
                value={customW}
                onChange={(e) => {
                  setCustomW(e.target.value.replace(/[^0-9]/g, ""));
                  setLastEditedDimension("width");
                }}
                placeholder="가로"
                inputMode="numeric"
                style={{ width: 70, padding: 4, textAlign: "center" }}
              />
              <span>×</span>
              <input
                value={customH}
                onChange={(e) => {
                  setCustomH(e.target.value.replace(/[^0-9]/g, ""));
                  setLastEditedDimension("height");
                }}
                onKeyDown={(e) => e.key === "Enter" && handleAddCustomSize()}
                placeholder="세로"
                inputMode="numeric"
                style={{ width: 70, padding: 4, textAlign: "center" }}
              />
              <button onClick={handleAddCustomSize} title="64 배수·3MP 제한에 맞게 조정해서 추가한다">
                커스텀 추가
              </button>
            </div>
            {customSizes.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, fontSize: 12, marginBottom: 4 }}>
                {customSizes.map((s, i) => (
                  <span
                    key={s.label}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 2,
                      border: "1px solid #bbb",
                      borderRadius: 4,
                      padding: "2px 4px",
                      background: `${s.width}×${s.height}` === sizeValue ? "var(--nai-surface-2)" : "var(--nai-surface)",
                    }}
                  >
                    <button
                      onClick={() => {
                        setWidth(s.width);
                        setHeight(s.height);
                      }}
                      style={{ border: "none", background: "none", cursor: "pointer", padding: 0 }}
                    >
                      {s.label}
                    </button>
                    <button
                      onClick={() => handleRemoveCustomSize(i)}
                      title="커스텀 해상도 삭제"
                      style={{ border: "none", background: "none", cursor: "pointer", padding: 0, color: "var(--nai-danger-ink)" }}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            {/* 원본 이미지 (img2img/인페인트) — 프롬프트 프리셋 바 위 */}
            {source ? (
              <NaiSourceBanner
                source={source}
                strength={i2iStrength}
                noise={i2iNoise}
                onStrengthChange={setI2iStrength}
                onNoiseChange={setI2iNoise}
                onEditMask={handleEditMask}
                onClear={handleClearSource}
              />
            ) : (
              <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 8 }}>
                <button onClick={() => sourceFileRef.current?.click()}>
                  원본 이미지로 생성 (img2img)
                </button>
                <input
                  ref={sourceFileRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    void handleAddSourceFile(e.target.files?.[0] ?? null);
                    e.target.value = "";
                  }}
                />
                <span style={{ fontSize: 12, color: "var(--nai-muted)" }}>
                  원본을 넣으면 그 그림을 바탕으로 다시 그린다. 마스크를 그리면 인페인트가 된다.
                </span>
              </div>
            )}
            {/* 프롬프트 프리셋 — 포지티브 프롬프트 위 (nais3와 동일) */}
            <PromptPresetBar
              presets={presets}
              activeId={activePresetId}
              onApply={applyPreset}
              onCreate={createPreset}
              onRename={(id, name) =>
                updatePresets(presets.map((p) => (p.id === id ? { ...p, name } : p)))
              }
              onDuplicate={duplicatePreset}
              onDelete={(id) => {
                const next = presets.filter((p) => p.id !== id);
                updatePresets(next);
                if (activePresetId === id) {
                  setActivePresetId(null);
                  saveActivePresetId(null);
                }
              }}
              onMove={movePreset}
            />
            <div style={{ marginBottom: 4 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <button
                  onClick={() => setPosCollapsed((v) => !v)}
                  title={posCollapsed ? "펼치기" : "접기"}
                  style={{ border: "none", background: "none", cursor: "pointer", fontSize: 12, padding: "0 2px" }}
                >
                  {posCollapsed ? "▸" : "▾"}
                </button>
                <span style={{ fontWeight: 600 }}>프롬프트 (태그는 쉼표로 구분)</span>
                <TokenBadge tokens={posTokens} limit={tokenLimit} />
                <SyntaxHelp />
                <span style={{ flex: 1 }} />
                <label style={{ display: "flex", alignItems: "center", gap: 2, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={splitEnabled}
                    onChange={(e) => handleSplitToggle(e.target.checked)}
                  />
                  3분할
                </label>
                <button
                  title="순차 카운터 처음부터 (<*이름>을 첫 줄부터 쓴다)"
                  onClick={() => {
                    resetSequentialCounters();
                    setMessage({ text: "순차 카운터를 처음부터로 돌렸다.", kind: "ok" });
                  }}
                  style={{ padding: "2px 6px", fontSize: 12 }}
                >
                  ↺
                </button>
              </div>
              {!posCollapsed &&
                (splitEnabled ? (
                  <SplitPromptFields
                    parts={promptParts}
                    onChange={patchPromptParts}
                    additionalRef={additionalRef}
                  />
                ) : (
                  <textarea
                    ref={promptRef}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    rows={4}
                    placeholder="예: 1girl, long hair, standing in a forest"
                    style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
                  />
                ))}
            </div>
            {/* 도구 행: 캐릭터 / 조각 / 슬롯 (바이브·레퍼런스는 3단계에서) */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6, marginBottom: 4 }}>
              <button
                onClick={() => setCharOpen(true)}
                style={{ padding: "6px 4px", fontSize: 12, cursor: "pointer" }}
              >
                캐릭터
                {characters.filter((c) => c.enabled && c.prompt.trim()).length > 0 &&
                  ` (${characters.filter((c) => c.enabled && c.prompt.trim()).length})`}
              </button>
              <button
                onClick={() => setFragOpen(true)}
                style={{ padding: "6px 4px", fontSize: 12, cursor: "pointer" }}
              >
                조각{fragments.length > 0 && ` (${fragments.length})`}
              </button>
              <button
                onClick={() => setSlotOpen(true)}
                style={{ padding: "6px 4px", fontSize: 12, cursor: "pointer" }}
              >
                슬롯{slots.length > 0 && ` (${slots.length})`}
              </button>
              <button
                onClick={() => setVibeOpen(true)}
                disabled={!capabilities.vibes}
                title={
                  capabilities.vibes
                    ? "바이브 트랜스퍼"
                    : "V5에서는 바이브를 쓸 수 없다"
                }
                style={{
                  padding: "6px 4px",
                  fontSize: 12,
                  cursor: capabilities.vibes ? "pointer" : "not-allowed",
                  opacity: capabilities.vibes ? 1 : 0.5,
                }}
              >
                바이브
                {enabledVibes.length > 0 && ` (${enabledVibes.length})`}
              </button>
              <button
                onClick={() => setRefOpen(true)}
                disabled={!refsAllowedNow}
                title={
                  refsAllowedNow
                    ? "캐릭터 레퍼런스"
                    : source?.maskBase64 && isV5
                      ? "V5 인페인트에서는 레퍼런스를 쓸 수 없다"
                      : "이 모델에서는 레퍼런스를 쓸 수 없다"
                }
                style={{
                  padding: "6px 4px",
                  fontSize: 12,
                  cursor: refsAllowedNow ? "pointer" : "not-allowed",
                  opacity: refsAllowedNow ? 1 : 0.5,
                }}
              >
                레퍼런스
                {enabledRefs.length > 0 && ` (${enabledRefs.length})`}
              </button>
            </div>
            <div style={{ marginBottom: 4 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <button
                  onClick={() => setNegCollapsed((v) => !v)}
                  title={negCollapsed ? "펼치기" : "접기"}
                  style={{ border: "none", background: "none", cursor: "pointer", fontSize: 12, padding: "0 2px" }}
                >
                  {negCollapsed ? "▸" : "▾"}
                </button>
                <span style={{ fontWeight: 600 }}>네거티브 프롬프트</span>
                {!medium && <TokenBadge tokens={negTokens} limit={tokenLimit} />}
                {medium && (
                  <span style={{ fontSize: 11, color: "var(--nai-faint)" }}>
                    Medium effort에서는 사용자 네거티브를 보내지 않는다
                  </span>
                )}
              </div>
              {!negCollapsed && (
                <textarea
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  rows={2}
                  placeholder="예: lowres, bad anatomy, blurry"
                  style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
                />
              )}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
              <label>
                스텝
                <input
                  type="number"
                  value={shownSteps}
                  min={1}
                  max={50}
                  disabled={medium}
                  title={medium ? "Medium effort에서는 14로 고정된다." : undefined}
                  onChange={(e) => setSteps(Number(e.target.value))}
                  style={{ width: 60, marginLeft: 4, padding: 4 }}
                />
              </label>
              <label>
                스케일
                <input
                  type="number"
                  value={scale}
                  min={1}
                  max={20}
                  step={0.5}
                  onChange={(e) => setScale(Number(e.target.value))}
                  style={{ width: 60, marginLeft: 4, padding: 4 }}
                />
              </label>
              <label>
                Rescale{medium ? " —" : ` ${cfgRescale}`}
                <input
                  type="number"
                  value={medium ? 0 : cfgRescale}
                  min={0}
                  max={1}
                  step={0.02}
                  disabled={medium}
                  title={medium ? "Medium effort에서는 CFG Rescale이 없다." : undefined}
                  onChange={(e) => setCfgRescale(Math.round(Number(e.target.value) * 100) / 100)}
                  style={{ width: 60, marginLeft: 4, padding: 4 }}
                />
              </label>
              <label>
                시드
                <input
                  type="number"
                  value={seed < 0 ? "" : String(seed)}
                  placeholder="랜덤"
                  min={0}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setSeed(e.target.value === "" || Number.isNaN(n) ? -1 : n);
                  }}
                  style={{ width: 110, marginLeft: 4, padding: 4 }}
                />
                <button
                  onClick={handleSeedLockToggle}
                  title={seedLocked ? "시드 잠금 해제" : "시드 잠금 (잠그면 같은 시드를 계속 쓴다)"}
                  style={{ marginLeft: 4, padding: "4px 8px" }}
                >
                  {seedLocked ? "🔒" : "🔓"}
                </button>
                <button
                  onClick={() => setSeed(-1)}
                  title="랜덤 시드"
                  style={{ marginLeft: 4, padding: "4px 8px" }}
                >
                  🎲
                </button>
              </label>
              <label>
                샘플러
                <select
                  value={shownSampler}
                  disabled={medium}
                  title={medium ? "Medium effort에서는 Euler Ancestral로 고정된다." : undefined}
                  onChange={(e) => setSampler(e.target.value)}
                  style={{ width: 170, marginLeft: 4, padding: 4 }}
                >
                  {NAI_SAMPLERS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              {!isV5 && (
                <label>
                  노이즈 스케줄
                  <select
                    value={noiseSchedule}
                    onChange={(e) => setNoiseSchedule(e.target.value)}
                    style={{ width: 150, marginLeft: 4, padding: 4 }}
                  >
                    {NAI_NOISE_SCHEDULES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                UC 프리셋
                <select
                  value={String(shownUcPreset)}
                  disabled={medium}
                  title={medium ? "Medium effort에서는 Heavy로 고정된다." : undefined}
                  onChange={(e) => setUcPreset(Number(e.target.value) as UcPresetIndex)}
                  style={{ width: 130, marginLeft: 4, padding: 4 }}
                >
                  {UC_PRESET_OPTIONS.map((o) => (
                    <option key={o.value} value={String(o.value)}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={qualityToggle}
                  onChange={(e) => setQualityToggle(e.target.checked)}
                  style={{ marginLeft: 4 }}
                />{" "}
                품질 태그
              </label>
              {!isV5 && (
                <label>
                  <input
                    type="checkbox"
                    checked={variety}
                    onChange={(e) => setVariety(e.target.checked)}
                    style={{ marginLeft: 4 }}
                  />{" "}
                  Variety+
                </label>
              )}
              {isV5 && (
                <label>
                  <input
                    type="checkbox"
                    checked={transparentBackground}
                    onChange={(e) => setTransparentBackground(e.target.checked)}
                    style={{ marginLeft: 4 }}
                  />{" "}
                  투명 배경 (V5)
                </label>
              )}
              <label>
                장수
                <input
                  type="number"
                  value={count}
                  min={1}
                  max={4}
                  onChange={(e) => setCount(Number(e.target.value))}
                  style={{ width: 50, marginLeft: 4, padding: 4 }}
                />
              </label>
            </div>
            <div style={{ fontSize: 12, color: "var(--nai-muted)", marginTop: 8 }}>
              <label>
                <input
                  type="checkbox"
                  checked={streamingEnabled}
                  onChange={(e) => {
                    setStreamingEnabled(e.target.checked);
                    try {
                      localStorage.setItem(
                        "canvas-atelier-nai-streaming",
                        e.target.checked ? "1" : "0",
                      );
                    } catch {
                      // 무시한다.
                    }
                  }}
                />{" "}
                스트리밍 미리보기 (생성 중 진행률·이미지 표시, 끄면 완성 후 한 번에 받는다)
              </label>
              <p style={{ margin: "4px 0" }}>
                {formatAnlasEstimate(anlasEstimate, plannedJobCount)}
                {plannedJobCount > 1 ? ` · ${plannedJobCount}장` : ""}
                {subscription
                  ? ""
                  : " · 구독 정보를 불러오면 Opus 무료 여부가 반영된다"}
              </p>
              {guardPaidReasons.length > 0 && (
                <p style={{ margin: "4px 0", fontSize: 12, color: "var(--nai-danger-ink)" }}>
                  무료가 아니라 생성하지 않습니다: {formatAnlasPaidReasons(guardPaidReasons)}
                </p>
              )}
            </div>
            <button onClick={handleGenerate} disabled={busy} style={{ marginTop: 8 }}>
              {busy ? "생성 중..." : source?.maskBase64 ? "인페인트 생성" : source ? "img2img 생성" : "이미지 생성"}
            </button>
            </div>
            <div
              data-nai-col="preview"
              style={{ flex: 1, minWidth: 0, overflowY: "auto", padding: 12 }}
            >
            {(busy || queueItems.length > 0) && (
              <div
                style={{
                  marginTop: 12,
                  border: "1px solid #ccc",
                  borderRadius: 4,
                  padding: 8,
                }}
              >
                {progress ? (
                  <div>
                    <div
                      style={{ height: 6, background: "var(--nai-surface-2)", borderRadius: 3, overflow: "hidden" }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${Math.min(100, Math.round((progress.stepIx / Math.max(1, progress.totalSteps)) * 100))}%`,
                          background: "var(--nai-ink)",
                          borderRadius: 3,
                        }}
                      />
                    </div>
                    <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0" }}>
                      {progress.stepIx}/{progress.totalSteps} 스텝
                      {etaText ? ` · ${etaText}` : ""}
                    </p>
                  </div>
                ) : busy ? (
                  <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "4px 0" }}>
                    준비 중... (바이브 인코딩·연결)
                  </p>
                ) : null}
                {previewPng && (
                  <img
                    src={previewPng}
                    alt="생성 중 미리보기"
                    style={{ width: 220, display: "block", marginTop: 8 }}
                  />
                )}
                {queueItems.length > 0 && (
                  <ul style={{ fontSize: 12, margin: "8px 0", paddingLeft: 18 }}>
                    {queueItems.map((item) => (
                      <li key={item.id}>
                        시드 {item.seed}
                        {item.slotLabel ? ` · ${item.slotLabel}` : ""} —{" "}
                        {item.state === "pending"
                          ? "대기 중"
                          : item.state === "generating"
                            ? "생성 중"
                            : item.state === "done"
                              ? "완료"
                              : item.state === "failed"
                                ? "실패"
                                : "취소됨"}
                        {item.retrying ? " (재시도 대기 중)" : ""}
                        {item.error ? `: ${item.error}` : ""}
                      </li>
                    ))}
                  </ul>
                )}
                {queueItems.some(
                  (i) => i.state === "pending" || i.state === "generating",
                ) && <button onClick={handleCancelGenerate}>취소</button>}
              </div>
            )}

            {results.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <h3 style={{ fontSize: 13, margin: 0 }}>결과 ({results.length}장)</h3>
                  <button onClick={handleSaveAll} disabled={saving}>
                    {saving ? "저장 중..." : "모두 저장"}
                  </button>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                  {results.map((r) => (
                    <div key={r.filename} style={{ width: 220, border: "1px solid #ccc", borderRadius: 4, padding: 6 }}>
                      <img src={r.dataUrl} alt={r.filename} style={{ width: "100%", display: "block" }} />
                      <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: "4px 0" }}>
                        {r.filename} (시드 {r.seed})
                      </p>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        <button onClick={() => void handleSaveOne(r)}>저장</button>
                        <button onClick={() => openInDirector(r)}>Director에서 열기</button>
                        <button onClick={() => handleSendTags(r)}>태그를 이미지 노드로</button>
                        <button
                          onClick={() =>
                            void handleSendToRef("vibe", [
                              { name: stripExtension(r.filename), dataUrl: r.dataUrl },
                            ])
                          }
                        >
                          바이브로 보내기
                        </button>
                        <button
                          onClick={() =>
                            void handleSendToRef("charref", [
                              { name: stripExtension(r.filename), dataUrl: r.dataUrl },
                            ])
                          }
                        >
                          레퍼런스로 보내기
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <p style={{ fontSize: 12, color: "var(--nai-muted)" }}>
                  “태그를 이미지 노드로”는 프롬프트 태그만 캔버스 이미지 노드에 넣는다. 실제
                  이미지는 Rplay 스토리 엔진에서 넣는다 (images[]는 빈 배열 유지).
                  “바이브로/레퍼런스로 보내기”는 이미지를 바이브·캐릭터 레퍼런스 저장소에
                  바로 넣는다 (1536×1024 안에 맞춘 스냅샷으로 저장, 켜진 상태로 들어감).
                </p>
              </div>
            )}
            {!(busy || queueItems.length > 0) && results.length === 0 && (
              <p style={{ fontSize: 12, color: "var(--nai-muted)" }}>
                왼쪽에서 프롬프트를 적고 생성하면 여기에 결과 이미지가 나온다.
              </p>
            )}
            </div>
            <div
              data-nai-col="history"
              style={{ width: 240, flexShrink: 0, overflowY: "auto", padding: 12, borderLeft: "1px solid var(--nai-line)" }}
            >
              <NaiHistoryPanel
                refreshSignal={historyRefresh}
                onLoad={applyHistoryRecord}
                onSendToRef={(kind, sources) => void handleSendToRef(kind, sources)}
              />
            </div>
          </div>
        )}

        {tab === "director" && (
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12 }}>
          <DirectorTools
            image={currentImage}
            saveFolder={saveFolder}
            onImageChange={setCurrentImage}
            onAppendToPrompt={(text) => {
              setPrompt((prev) => (prev ? `${prev}, ${text}` : text));
              setMessage({ text: "아티스트 태그를 생성 프롬프트에 추가했다.", kind: "ok" });
            }}
            naiToken={apiKey}
            isOpus={subscription?.tier === "opus"}
            queueItems={queueItems}
            onEnqueueRestore={handleRestoreEnqueue}
            checkDirectorGuard={checkDirectorGuard}
          />
          </div>
        )}

        {tab === "convert" && (
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12 }}>
            <FormatConverter image={currentImage} saveFolder={saveFolder} />
          </div>
        )}

        {tab === "history" && (
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12 }}>
            <NaiHistoryPanel
              refreshSignal={historyRefresh}
              onLoad={applyHistoryRecord}
              onSendToRef={(kind, sources) => void handleSendToRef(kind, sources)}
            />
          </div>
        )}

        {tab === "library" && (
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12 }}>
            <NaiLibraryPanel
              refreshSignal={libraryRefresh}
              onLoad={applyHistoryRecord}
              onOpenInDirector={(image) => openInDirector(image)}
              onSendToRef={(kind, sources) => void handleSendToRef(kind, sources)}
            />
          </div>
        )}

        {tab === "scene" && (
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12 }}>
            <NaiScenePanel
              characters={characters}
              vibes={vibes}
              charRefs={charRefs}
              batchCount={count}
              busy={busy}
              refreshSignal={sceneRefresh}
              onGenerateReserved={() => void handleSceneEnqueueAll()}
              onGenerateOne={(sceneId, castId) => void handleSceneGenerateOne(sceneId, castId)}
              onOpenInDirector={(image) => openInDirector(image)}
              onSendToRef={(kind, sources) => void handleSendToRef(kind, sources)}
            />
          </div>
        )}
      </div>

      <CharacterOverlay
        open={charOpen}
        onClose={() => setCharOpen(false)}
        characters={characters}
        onChange={setCharacters}
        useCoords={useCoords}
        onUseCoordsChange={setUseCoords}
        maxCharacters={maxCharactersForModel(model)}
      />
      <FragmentOverlay
        open={fragOpen}
        onClose={() => setFragOpen(false)}
        fragments={fragments}
        onChange={setFragments}
        onInsert={(text) => {
          insertIntoPrompt(text);
          setFragOpen(false);
        }}
      />
      <SlotDialog
        open={slotOpen}
        onClose={() => setSlotOpen(false)}
        slots={slots}
        onChange={setSlots}
        onInsert={(text) => {
          insertIntoPrompt(text);
          setSlotOpen(false);
        }}
      />
      <VibeOverlay
        open={vibeOpen}
        onClose={() => setVibeOpen(false)}
        items={vibes}
        onChange={setVibes}
        model={model}
      />
      <CharRefOverlay
        open={refOpen}
        onClose={() => setRefOpen(false)}
        items={charRefs}
        onChange={handleCharRefsChange}
        model={model}
      />
      <NaiMaskEditor
        open={maskEditor !== null}
        imageBase64={maskEditor?.imageBase64 ?? ""}
        width={maskEditor?.width ?? 0}
        height={maskEditor?.height ?? 0}
        initialMaskBase64={maskEditor?.initialMask}
        onConfirm={handleConfirmMask}
        onCancel={() => setMaskEditor(null)}
      />
    </div>
  );
}
