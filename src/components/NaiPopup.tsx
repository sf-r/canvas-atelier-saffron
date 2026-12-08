// NAI 팝업 창 (별도 윈도우, nai.html에서 열린다).
// 이미지 생성 + Director 도구 + 포맷 변환. 캔버스 작업을 하면서 옆에 열어둘 수 있다.
// NAI는 직접 API 키 입력 방식만이다 (공용 백엔드/공유 키 없음).
// 키는 브라우저 로컬에만 두고, 내보내기 JSON에는 절대 들어가지 않는다.

import { useEffect, useState } from "react";
import {
  DEFAULT_NAI_MODEL,
  NAI_MODELS,
  NAI_SIZES,
  NaiError,
  clearNaiKey,
  generateNaiImage,
  getActiveNaiKey,
  loadStoredNaiKey,
  maskNaiKey,
  saveNaiKey,
} from "../lib/nai";
import type { NaiGeneratedImage, NaiModelId } from "../lib/nai";
import { NAI_TAGS_MESSAGE } from "../lib/nai";
import type { KeyStorageMode } from "../lib/aiProviders";
import { loadSettings } from "../lib/settings";
import { isTauri, saveImageBlob, saveMethodLabel } from "../lib/naiSave";
import type { LoadedImage } from "../lib/director";
import { imageDimensions } from "../lib/director";
import DirectorTools from "./DirectorTools";
import FormatConverter from "./FormatConverter";

type NaiTab = "generate" | "director" | "convert";

function promptToTags(prompt: string): string[] {
  return prompt
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t !== "");
}

export default function NaiPopup() {
  const [tab, setTab] = useState<NaiTab>("generate");
  const [model, setModel] = useState<NaiModelId>(DEFAULT_NAI_MODEL);
  const [sizeIdx, setSizeIdx] = useState(0);
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [steps, setSteps] = useState(28);
  const [scale, setScale] = useState(5);
  const [seed, setSeed] = useState(0);
  const [sampler, setSampler] = useState("k_euler_ancestral");
  const [count, setCount] = useState(1);
  const [apiKey, setApiKey] = useState("");
  const [keyMode, setKeyMode] = useState<KeyStorageMode>("browser");
  const [keySaved, setKeySaved] = useState(false);
  const [results, setResults] = useState<NaiGeneratedImage[]>([]);
  const [currentImage, setCurrentImage] = useState<LoadedImage | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const [saveFolder] = useState(() => loadSettings().imageSaveFolder);

  useEffect(() => {
    const stored = loadStoredNaiKey();
    setApiKey(stored?.key ?? getActiveNaiKey());
    setKeyMode(stored?.mode ?? "none");
    setKeySaved(!!stored);
  }, []);

  const size = NAI_SIZES[sizeIdx];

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

  async function handleGenerate() {
    if (!prompt.trim()) {
      setMessage({ text: "프롬프트를 입력해 주세요.", kind: "error" });
      return;
    }
    setBusy(true);
    setMessage(null);
    setResults([]);
    try {
      // 호출 직전 키를 확정한다 ("매번 입력" 방식도 이 호출에서는 쓴다).
      saveNaiKey(apiKey, keyMode);
      const images = await generateNaiImage({
        apiKey: getActiveNaiKey(),
        model,
        prompt,
        negativePrompt,
        width: size.width,
        height: size.height,
        steps,
        scale,
        seed,
        sampler,
        count,
      });
      setResults(images);
      setMessage({ text: `${images.length}장을 만들었다.`, kind: "ok" });
      if (images.length > 0) {
        const dims = await imageDimensions(images[0].dataUrl);
        setCurrentImage({
          dataUrl: images[0].dataUrl,
          base64: images[0].dataUrl.replace(/^data:[^,]+,/, ""),
          width: dims.width,
          height: dims.height,
          name: images[0].filename,
        });
      }
    } catch (e) {
      if (e instanceof NaiError) {
        setMessage({ text: e.message, kind: "error" });
      } else {
        setMessage({ text: "알 수 없는 오류가 났다. 다시 시도해 주세요.", kind: "error" });
      }
    } finally {
      setBusy(false);
    }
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
    const tags = promptToTags(prompt);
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

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", fontFamily: "sans-serif", fontSize: 13 }}>
      <header style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderBottom: "1px solid #ccc" }}>
        <h1 style={{ fontSize: 16, margin: 0 }}>NAI</h1>
        <span style={{ color: "#666", fontSize: 12 }}>캔버스 아틀리에 — 이미지 생성 + Director 도구</span>
        <span style={{ flex: 1 }} />
        <button onClick={() => void closeNaiWindow()}>닫기</button>
      </header>

      <div style={{ display: "flex", gap: 4, padding: "8px 12px 0" }}>
        {(
          [
            ["generate", "이미지 생성"],
            ["director", "Director 도구"],
            ["convert", "포맷 변환"],
          ] as [NaiTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            style={{
              padding: "6px 12px",
              borderRadius: 4,
              border: tab === id ? "2px solid #333" : "1px solid #bbb",
              background: tab === id ? "#eee" : "#fff",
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
            background: message.kind === "error" ? "#fdecea" : "#eaf7ea",
            color: message.kind === "error" ? "#a00" : "#2a662a",
            fontSize: 12,
          }}
        >
          {message.text}
        </p>
      )}

      <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
        {tab === "generate" && (
          <div>
            <h2 style={{ fontSize: 14, marginTop: 0 }}>NAI API 키 (직접 입력)</h2>
            <p style={{ fontSize: 12, color: "#666", margin: "4px 0" }}>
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
            <p style={{ fontSize: 12, color: "#666", margin: "2px 0 4px" }}>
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
            </div>
            <p style={{ fontSize: 12, color: "#666", margin: "4px 0 12px" }}>
              주의: NovelAI는 브라우저 직접 호출(CORS)을 허용하지 않아서, 웹 브라우저에서는 생성이
              막힐 수 있다. 막히면 안내가 뜬다. 저장 폴더:{" "}
              {saveFolder ? saveFolder : "(미지정 — 저장할 때 물어본다)"}
            </p>

            <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
              모델
              <select
                value={model}
                onChange={(e) => setModel(e.target.value as NaiModelId)}
                style={{ display: "block", width: "100%", marginTop: 2, padding: 4 }}
              >
                {NAI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
              크기
              <select
                value={sizeIdx}
                onChange={(e) => setSizeIdx(Number(e.target.value))}
                style={{ display: "block", width: "100%", marginTop: 2, padding: 4 }}
              >
                {NAI_SIZES.map((s, i) => (
                  <option key={s.label} value={i}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
              프롬프트 (태그는 쉼표로 구분)
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={4}
                placeholder="예: 1girl, long hair, standing in a forest"
                style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
              />
            </label>
            <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
              네거티브 프롬프트
              <textarea
                value={negativePrompt}
                onChange={(e) => setNegativePrompt(e.target.value)}
                rows={2}
                placeholder="예: lowres, bad anatomy, blurry"
                style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2, padding: 4 }}
              />
            </label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
              <label>
                스텝
                <input
                  type="number"
                  value={steps}
                  min={1}
                  max={50}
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
                시드 (0=랜덤)
                <input
                  type="number"
                  value={seed}
                  min={0}
                  onChange={(e) => setSeed(Number(e.target.value))}
                  style={{ width: 110, marginLeft: 4, padding: 4 }}
                />
              </label>
              <label>
                샘플러
                <input
                  type="text"
                  value={sampler}
                  onChange={(e) => setSampler(e.target.value)}
                  style={{ width: 150, marginLeft: 4, padding: 4 }}
                />
              </label>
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
            <button onClick={handleGenerate} disabled={busy} style={{ marginTop: 8 }}>
              {busy ? "생성 중..." : "이미지 생성"}
            </button>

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
                      <p style={{ fontSize: 11, color: "#666", margin: "4px 0" }}>
                        {r.filename} (시드 {r.seed})
                      </p>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        <button onClick={() => void handleSaveOne(r)}>저장</button>
                        <button onClick={() => openInDirector(r)}>Director에서 열기</button>
                        <button onClick={() => handleSendTags(r)}>태그를 이미지 노드로</button>
                      </div>
                    </div>
                  ))}
                </div>
                <p style={{ fontSize: 12, color: "#666" }}>
                  “태그를 이미지 노드로”는 프롬프트 태그만 캔버스 이미지 노드에 넣는다. 실제
                  이미지는 Rplay 스토리 엔진에서 넣는다 (images[]는 빈 배열 유지).
                </p>
              </div>
            )}
          </div>
        )}

        {tab === "director" && (
          <DirectorTools
            image={currentImage}
            saveFolder={saveFolder}
            onImageChange={setCurrentImage}
            onAppendToPrompt={(text) => {
              setPrompt((prev) => (prev ? `${prev}, ${text}` : text));
              setMessage({ text: "아티스트 태그를 생성 프롬프트에 추가했다.", kind: "ok" });
            }}
          />
        )}

        {tab === "convert" && <FormatConverter image={currentImage} saveFolder={saveFolder} />}
      </div>
    </div>
  );
}
