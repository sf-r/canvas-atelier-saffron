// 고급 설정 대화상자: 화면 가운데 뜨는 모달.
// MCP update_advanced_settings와 같은 항목들. MCP를 직접 호출하지 않는다.
// 앱 안에만 저장하고 JSON 내보내기(export v2)에 들어간다.

import {
  ADVANCED_SETTING_TEXT,
  DEFAULT_ADVANCED_SETTINGS,
  storyCoreContextLimit,
} from "../lib/advancedSettings";
import type { AdvancedSettings } from "../lib/advancedSettings";

interface Props {
  settings: AdvancedSettings;
  onChange: (next: AdvancedSettings) => void;
  onClose: () => void;
}

const TOGGLES: (keyof AdvancedSettings)[] = [
  "disableDynamicMemory",
  "disableAutoPlotCompression",
  "disableMacroPromptInjections",
  "disableDefaultContentPolicy",
  "disableNarrativeInstructions",
  "disableEmotionImageCue",
  "disableSituationImageCue",
  "disableDefaultOutputSpecification",
];

export default function AdvancedSettingsDialog({ settings, onChange, onClose }: Props) {
  const set = <K extends keyof AdvancedSettings>(key: K, value: AdvancedSettings[K]) =>
    onChange({ ...settings, [key]: value });
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.4)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 50,
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: "#fff",
          width: 560,
          maxWidth: "92vw",
          maxHeight: "84vh",
          overflowY: "auto",
          borderRadius: 8,
          padding: 20,
          boxSizing: "border-box",
          fontFamily: "sans-serif",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ fontSize: 17, margin: 0 }}>고급 설정</h2>
          <button onClick={onClose}>닫기 ✕</button>
        </div>
        <p style={{ fontSize: 13, color: "#555" }}>
          이 설정은 JSON 내보내기에 들어갑니다. 서버로 보내지지 않고, MCP를 직접 호출하지
          않습니다. 입력하면 바로 저장됩니다.
        </p>

        <div style={{ marginTop: 12, padding: "10px 0", borderTop: "1px solid #eee" }}>
          <label style={{ display: "block", fontSize: 14, fontWeight: "bold" }}>
            {ADVANCED_SETTING_TEXT.promptInputExpansionSteps.title}
          </label>
          <p style={{ fontSize: 13, color: "#555", margin: "4px 0" }}>
            {ADVANCED_SETTING_TEXT.promptInputExpansionSteps.description}
          </p>
          <input
            type="number"
            min={0}
            max={10}
            step={1}
            value={settings.promptInputExpansionSteps}
            onChange={(e) => {
              const n = Math.floor(Number(e.target.value) || 0);
              set("promptInputExpansionSteps", Math.min(10, Math.max(0, n)));
            }}
            style={{ width: 80, padding: 4 }}
          />
          <span style={{ fontSize: 13, marginLeft: 8 }}>
            {settings.promptInputExpansionSteps === 0 ? "OFF" : `${settings.promptInputExpansionSteps}단계`}{" "}
            (중요 정보 한도{" "}
            {storyCoreContextLimit(
              settings.promptInputExpansionSteps,
              settings.disableDynamicMemory,
              settings.disableAutoPlotCompression,
              settings.disableMacroPromptInjections,
              settings.disableDefaultContentPolicy,
              settings.disableNarrativeInstructions,
              settings.disableEmotionImageCue,
              settings.disableSituationImageCue,
            )}
            토큰)
          </span>
        </div>

        {TOGGLES.map((key) => (
          <label
            key={key}
            style={{
              display: "block",
              marginTop: 12,
              padding: "10px 0",
              borderTop: "1px solid #eee",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={settings[key] as boolean}
              onChange={(e) => set(key, e.target.checked)}
              style={{ marginRight: 8 }}
            />
            <strong style={{ fontSize: 14 }}>{ADVANCED_SETTING_TEXT[key].title}</strong>
            <span
              style={{ display: "block", fontSize: 13, color: "#555", marginTop: 2, marginLeft: 26 }}
            >
              {ADVANCED_SETTING_TEXT[key].description}
            </span>
          </label>
        ))}

        <div style={{ marginTop: 12, padding: "10px 0", borderTop: "1px solid #eee" }}>
          <strong style={{ fontSize: 14 }}>{ADVANCED_SETTING_TEXT.imageTaggingMethod.title}</strong>
          <p style={{ fontSize: 13, color: "#555", margin: "4px 0" }}>
            {ADVANCED_SETTING_TEXT.imageTaggingMethod.description}
          </p>
          <label style={{ fontSize: 13, marginRight: 12 }}>
            <input
              type="radio"
              name="imageTaggingMethod"
              checked={settings.imageTaggingMethod === 1}
              onChange={() => set("imageTaggingMethod", 1)}
            />{" "}
            1 — 설명 + 최대 3개 태그
          </label>
          <label style={{ fontSize: 13 }}>
            <input
              type="radio"
              name="imageTaggingMethod"
              checked={settings.imageTaggingMethod === 2}
              onChange={() => set("imageTaggingMethod", 2)}
            />{" "}
            2 — 최대 7개 태그
          </label>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginTop: 16,
            paddingTop: 12,
            borderTop: "1px solid #eee",
          }}
        >
          <button onClick={() => onChange({ ...DEFAULT_ADVANCED_SETTINGS })}>
            기본값으로 되돌리기
          </button>
          <button onClick={onClose}>닫기</button>
        </div>
      </div>
    </div>
  );
}
