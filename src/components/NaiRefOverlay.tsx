// NAI 바이브·캐릭터 레퍼런스 오버레이 — nais3 ref-overlay.tsx와 동일.
// 팝업용으로 폴더·검색·편집 모드·일괄 적용은 빼고, 핵심(목록·추가·편집·삭제·복제·파라미터)만 둔다
// (2단계 캐릭터/조각/슬롯 오버레이와 같은 전제).
// 저장은 localStorage만 쓴다 (DB 없음). 이미지는 파일 업로드로 추가한다.

import { useRef, useState } from "react";
import {
  PRECISE_REFERENCE_STRENGTH_MAX,
  appendCharRefItemsWithQuota,
  appendVibeItemsWithQuota,
  changeReferenceType,
  charRefBadge,
  charRefTypeOptions,
  makeThumbnail,
  newCharRefItem,
  newVibeItem,
  preciseReferenceStrength,
  preciseReferenceType,
  preferSameOutfitOf,
  readImageFile,
  vibeEncodedModels,
  type NaiCharRefItem,
  type NaiCharRefType,
  type NaiVibeItem,
} from "../lib/naiRefs";
import { referenceTypeForModel } from "../lib/nai";
import { PRECISE_REFERENCE_ANLAS, VIBE_ENCODE_ANLAS } from "../lib/naiRefs";

function ModalShell({
  title,
  onClose,
  children,
  width = 640,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  width?: number;
}) {
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.5)",
        zIndex: 100,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width,
          maxWidth: "92vw",
          maxHeight: "84vh",
          overflowY: "auto",
          background: "var(--nai-surface)",
          borderRadius: 8,
          padding: 16,
          fontSize: 13,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
          <h2 style={{ fontSize: 15, margin: 0, flex: 1 }}>{title}</h2>
          <button onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ParamRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
      <span style={{ width: 90, flexShrink: 0, fontSize: 12, color: "var(--nai-muted)" }}>{label}</span>
      <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 6 }}>{children}</div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <ParamRow label={label}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Math.round(Number(e.target.value) * 100) / 100)}
        style={{ flex: 1 }}
      />
      <span style={{ width: 36, textAlign: "right", fontFamily: "monospace", fontSize: 12 }}>
        {value.toFixed(2)}
      </span>
    </ParamRow>
  );
}

// ---------------------------------------------------------------------------
// 바이브 — 강도/정보 추출량, 모델별 인코딩 표시 (ref-overlay.tsx VibeParams와 동일).
// 인코딩 안 된 바이브는 생성 시 2 Anlas가 들고, 인코딩 뒤에는 캐시된다.
// ---------------------------------------------------------------------------

export function VibeOverlay({
  open,
  onClose,
  items,
  onChange,
  model,
}: {
  open: boolean;
  onClose: () => void;
  items: NaiVibeItem[];
  onChange: (items: NaiVibeItem[]) => void;
  model: string;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  if (!open) return null;

  const update = (id: string, patch: Partial<NaiVibeItem>) =>
    onChange(items.map((v) => (v.id === id ? { ...v, ...patch } : v)));

  async function handleAdd(files: FileList | null) {
    if (!files || files.length === 0) return;
    setAdding(true);
    setError(null);
    try {
      const candidates: NaiVibeItem[] = [];
      for (const file of Array.from(files)) {
        if (!file.type.startsWith("image/")) continue;
        const img = await readImageFile(file);
        const thumb = await makeThumbnail(img.base64);
        candidates.push(newVibeItem(img.name, img.base64, thumb));
      }
      // 저장 공간이 부족하면 들어간 장만 남기고 나머지는 알린다 (조용히 사라지지 않음).
      const r = appendVibeItemsWithQuota(items, candidates);
      onChange(r.items);
      if (r.failed > 0) setError(`${r.failed}장은 저장 공간이 부족해 추가하지 못했다.`);
    } catch {
      setError("이미지를 추가하지 못했다. 다시 시도해 주세요.");
    } finally {
      setAdding(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const enabledCount = items.filter((v) => v.enabled).length;

  return (
    <ModalShell title={`바이브 트랜스퍼${enabledCount > 0 ? ` (${enabledCount})` : ""}`} onClose={onClose}>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        이미지의 화풍·분위기를 가져온다. 켜져 있는 바이브만 전송된다. 인코딩 안 된 바이브는
        생성 시 장당 {VIBE_ENCODE_ANLAS} Anlas가 들고, 인코딩 뒤에는 같은 모델·정보량으로
        다시 쓰인다.
      </p>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <button onClick={() => fileRef.current?.click()} disabled={adding}>
          {adding ? "추가 중..." : "이미지 추가"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => void handleAdd(e.target.files)}
        />
      </div>
      {error && <p style={{ fontSize: 12, color: "var(--nai-danger-ink)" }}>{error}</p>}
      {items.length === 0 && (
        <p style={{ fontSize: 12, color: "var(--nai-faint)" }}>바이브가 없다. 이미지를 추가해 주세요.</p>
      )}
      {items.map((item) => {
        const expanded = expandedId === item.id;
        const encoded = vibeEncodedModels(item).includes(model);
        return (
          <div
            key={item.id}
            style={{
              border: "1px solid #ccc",
              borderRadius: 6,
              padding: 8,
              marginBottom: 8,
              opacity: item.enabled ? 1 : 0.55,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input
                type="checkbox"
                checked={item.enabled}
                onChange={(e) => update(item.id, { enabled: e.target.checked })}
                title="이 바이브를 생성에 쓴다"
              />
              {item.thumbnail ? (
                <img
                  src={item.thumbnail}
                  alt=""
                  style={{ width: 28, height: 28, objectFit: "cover", borderRadius: 4 }}
                />
              ) : (
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 4,
                    background: "var(--nai-surface-2)",
                    display: "inline-block",
                  }}
                />
              )}
              <button
                onClick={() => setExpandedId(expanded ? null : item.id)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  textAlign: "left",
                  border: "none",
                  background: "none",
                  cursor: "pointer",
                  padding: 0,
                  fontSize: 13,
                }}
              >
                {item.name || "(이름 없음)"}
              </button>
              {/* 바이브 인코딩 완료 표시 — 채워진 점=인코딩됨, 빈 점=생성 시 인코딩 예정 */}
              <span
                title={encoded ? "이 모델로 인코딩됨" : "생성 시 인코딩 예정 (2 Anlas)"}
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  flexShrink: 0,
                  background: encoded ? "var(--nai-ok-ink)" : "transparent",
                  border: encoded ? "none" : "1px solid #999",
                }}
              />
              <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--nai-faint)" }}>
                s{item.strength.toFixed(2)}
              </span>
            </div>
            {expanded && (
              <div style={{ marginTop: 8 }}>
                {item.thumbnail && (
                  <img
                    src={item.thumbnail}
                    alt=""
                    style={{
                      maxHeight: 160,
                      width: "100%",
                      objectFit: "contain",
                      border: "1px solid #ddd",
                      borderRadius: 4,
                      marginBottom: 6,
                    }}
                  />
                )}
                <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                  <input
                    value={item.name}
                    placeholder="이름 (선택)"
                    onChange={(e) => update(item.id, { name: e.target.value })}
                    style={{ flex: 1, padding: 4, fontSize: 12 }}
                  />
                  <button
                    onClick={() => {
                      const copy: NaiVibeItem = {
                        ...item,
                        id: `vibe-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
                        name: `${item.name} 복사`,
                      };
                      onChange([...items, copy]);
                    }}
                  >
                    복제
                  </button>
                  <button
                    onClick={() => onChange(items.filter((v) => v.id !== item.id))}
                    style={{ color: "var(--nai-danger-ink)" }}
                  >
                    삭제
                  </button>
                </div>
                <SliderRow
                  label={`강도 ${item.strength.toFixed(2)}`}
                  value={item.strength}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => update(item.id, { strength: v })}
                />
                <SliderRow
                  label={`정보 ${item.infoExtracted.toFixed(2)}`}
                  value={item.infoExtracted}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => update(item.id, { infoExtracted: v, encoded: {} })}
                />
                {!encoded && (
                  <p style={{ fontSize: 11, color: "var(--nai-faint)", margin: "4px 0 0" }}>
                    이 모델로 아직 인코딩되지 않았다 — 생성 시 인코딩한다 ({VIBE_ENCODE_ANLAS}{" "}
                    Anlas, 이후에는 캐시됨). 정보량을 바꾸면 다시 인코딩한다.
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// 캐릭터 레퍼런스 — V5 Precise Reference / V4.5 (ref-overlay.tsx CharRefParams와 동일).
// V5: 종류 4가지·강도 0~5·같은 의상 우선, Fidelity 없음.
// V4.5: 종류 5가지·강도 0~1·충실도 0~1.
// ---------------------------------------------------------------------------

export function CharRefOverlay({
  open,
  onClose,
  items,
  onChange,
  model,
}: {
  open: boolean;
  onClose: () => void;
  items: NaiCharRefItem[];
  onChange: (items: NaiCharRefItem[]) => void;
  model: string;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  if (!open) return null;

  const v5 = model.startsWith("nai-diffusion-5-");
  const update = (id: string, patch: Partial<NaiCharRefItem>) =>
    onChange(items.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  async function handleAdd(files: FileList | null) {
    if (!files || files.length === 0) return;
    setAdding(true);
    setError(null);
    try {
      const candidates: NaiCharRefItem[] = [];
      for (const file of Array.from(files)) {
        if (!file.type.startsWith("image/")) continue;
        const img = await readImageFile(file);
        const thumb = await makeThumbnail(img.base64);
        // 원본 그대로 저장한다 — 전송 직전에 현재 모델 형식(canvas/bucket)으로 가공한다
        // (nais3 prepareCharRefs와 동일).
        candidates.push(newCharRefItem(img.name, img.base64, thumb));
      }
      // 저장 공간이 부족하면 들어간 장만 남기고 나머지는 알린다 (조용히 사라지지 않음).
      const r = appendCharRefItemsWithQuota(items, candidates);
      onChange(r.items);
      if (r.failed > 0) setError(`${r.failed}장은 저장 공간이 부족해 추가하지 못했다.`);
    } catch {
      setError("이미지를 추가하지 못했다. 다시 시도해 주세요.");
    } finally {
      setAdding(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const enabledCount = items.filter((c) => c.enabled).length;

  return (
    <ModalShell
      title={`캐릭터 레퍼런스${enabledCount > 0 ? ` (${enabledCount})` : ""}`}
      onClose={onClose}
    >
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        {v5
          ? `V5 Precise Reference — 종류·강도(0~5)·같은 의상 우선. 장당 ${PRECISE_REFERENCE_ANLAS} Anlas. 인페인트와 함께 쓸 수 없다.`
          : "캐릭터·화풍을 참조한다. 켜져 있는 레퍼런스만 전송된다."}
      </p>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <button onClick={() => fileRef.current?.click()} disabled={adding}>
          {adding ? "추가 중..." : "이미지 추가"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => void handleAdd(e.target.files)}
        />
      </div>
      {error && <p style={{ fontSize: 12, color: "var(--nai-danger-ink)" }}>{error}</p>}
      {items.length === 0 && (
        <p style={{ fontSize: 12, color: "var(--nai-faint)" }}>레퍼런스가 없다. 이미지를 추가해 주세요.</p>
      )}
      {items.map((item) => {
        const expanded = expandedId === item.id;
        // 종류 선택: 이 모델이 고를 수 없는 종류(미지원 Outfit·예전 Delta)도 현재 값이면 보이게 둔다
        // (nais3 CharRefParams와 동일).
        const displayType = v5 ? preciseReferenceType(item.refType) : item.refType;
        const typeOptions = charRefTypeOptions(v5);
        if (!typeOptions.some((o) => o.value === displayType)) {
          const fallbackLabel =
            displayType === "character&style"
              ? "Character & Style"
              : displayType === "costume"
                ? v5
                  ? "Outfit (의상)"
                  : "Costume"
                : displayType === "delta"
                  ? "Delta"
                  : displayType === "character"
                    ? "Character"
                    : "Style";
          typeOptions.push({ value: displayType, label: fallbackLabel });
        }
        // 이 모델이 받지 않는 종류(예: V4.5의 Outfit)는 전송에서 빠진다.
        const skipped = referenceTypeForModel(item.refType, model) === null;
        const outfit = v5 ? preferSameOutfitOf(item.refType, item.preferSameOutfit) : null;
        return (
          <div
            key={item.id}
            style={{
              border: "1px solid #ccc",
              borderRadius: 6,
              padding: 8,
              marginBottom: 8,
              opacity: item.enabled ? 1 : 0.55,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input
                type="checkbox"
                checked={item.enabled}
                onChange={(e) => update(item.id, { enabled: e.target.checked })}
                title="이 레퍼런스를 생성에 쓴다"
              />
              {item.thumbnail ? (
                <img
                  src={item.thumbnail}
                  alt=""
                  style={{ width: 28, height: 28, objectFit: "cover", borderRadius: 4 }}
                />
              ) : (
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 4,
                    background: "var(--nai-surface-2)",
                    display: "inline-block",
                  }}
                />
              )}
              <button
                onClick={() => setExpandedId(expanded ? null : item.id)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  textAlign: "left",
                  border: "none",
                  background: "none",
                  cursor: "pointer",
                  padding: 0,
                  fontSize: 13,
                }}
              >
                {item.name || "(이름 없음)"}
              </button>
              <span style={{ fontFamily: "monospace", fontSize: 11, color: "var(--nai-faint)" }}>
                {charRefBadge(item, v5)}
              </span>
            </div>
            {expanded && (
              <div style={{ marginTop: 8 }}>
                {item.thumbnail && (
                  <img
                    src={item.thumbnail}
                    alt=""
                    style={{
                      maxHeight: 160,
                      width: "100%",
                      objectFit: "contain",
                      border: "1px solid #ddd",
                      borderRadius: 4,
                      marginBottom: 6,
                    }}
                  />
                )}
                <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                  <input
                    value={item.name}
                    placeholder="이름 (선택)"
                    onChange={(e) => update(item.id, { name: e.target.value })}
                    style={{ flex: 1, padding: 4, fontSize: 12 }}
                  />
                  <button
                    onClick={() => {
                      const copy: NaiCharRefItem = {
                        ...item,
                        id: `cref-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
                        name: `${item.name} 복사`,
                      };
                      onChange([...items, copy]);
                    }}
                  >
                    복제
                  </button>
                  <button
                    onClick={() => onChange(items.filter((c) => c.id !== item.id))}
                    style={{ color: "var(--nai-danger-ink)" }}
                  >
                    삭제
                  </button>
                </div>
                <ParamRow label="종류">
                  <select
                    value={displayType}
                    onChange={(e) => {
                      const next = e.target.value as NaiCharRefType;
                      // 종류를 바꾸면서 "같은 의상 우선" 상태를 유지한다 (nais3와 동일).
                      // preferSameOutfit이 없는 반환은 저장값을 건드리지 않는다는 뜻이라
                      // undefined를 패치에 넣지 않는다.
                      const patch = changeReferenceType(
                        displayType,
                        item.preferSameOutfit,
                        next,
                      );
                      update(
                        item.id,
                        patch.preferSameOutfit === undefined
                          ? { refType: patch.refType }
                          : patch,
                      );
                    }}
                    style={{ flex: 1, padding: 4, fontSize: 12 }}
                  >
                    {typeOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </ParamRow>
                {skipped && (
                  <p style={{ fontSize: 11, color: "var(--nai-danger-ink)", margin: "0 0 4px" }}>
                    이 모델에서는 Outfit 레퍼런스를 보내지 않는다.
                  </p>
                )}
                {v5 ? (
                  <>
                    <SliderRow
                      label={`강도 ${preciseReferenceStrength(item).toFixed(2)}`}
                      value={preciseReferenceStrength(item)}
                      min={0}
                      max={PRECISE_REFERENCE_STRENGTH_MAX}
                      step={0.05}
                      onChange={(v) => update(item.id, { v5Strength: v })}
                    />
                    {outfit !== null && (
                      <ParamRow label="같은 의상 우선">
                        <input
                          type="checkbox"
                          checked={outfit}
                          onChange={(e) => update(item.id, { preferSameOutfit: e.target.checked })}
                        />
                      </ParamRow>
                    )}
                    <p style={{ fontSize: 11, color: "var(--nai-faint)", margin: "4px 0 0" }}>
                      V5에는 Fidelity가 없다. 종류가 Character면 같은 의상 우선 기본값은 끔,
                      Character &amp; Style이면 기본값은 켬이다.
                    </p>
                  </>
                ) : (
                  <>
                    <SliderRow
                      label={`강도 ${item.strength.toFixed(2)}`}
                      value={item.strength}
                      min={0}
                      max={1}
                      step={0.05}
                      onChange={(v) => update(item.id, { strength: v })}
                    />
                    <SliderRow
                      label={`충실도 ${item.fidelity.toFixed(2)}`}
                      value={item.fidelity}
                      min={0}
                      max={1}
                      step={0.05}
                      onChange={(v) => update(item.id, { fidelity: v })}
                    />
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </ModalShell>
  );
}
