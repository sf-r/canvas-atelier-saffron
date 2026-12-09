// 기록·라이브러리 공용 검색 바 — nais3-personal의 image-filter-bar.tsx와 같은 역할.
// nais3는 Electron main의 FTS5 색인 + search:facets IPC로 패싯을 받지만,
// 이 팝업은 IndexedDB라 FTS5가 없어 naiSearch.ts의 인메모리 매처 + 로컬 패싯 집계를 쓴다.
// 검색어 문법(artist:/char:/seed:/model:/kind:/-제외/"구문")과 필터 종류는 nais3와 동일.
// 필터는 부모가 들고 있고 localStorage에 저장한다 (탭을 옮겨도 조건이 남는다).

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  cleanSearchFilter,
  countFilterSelections,
  hasActiveSearchFilter,
  localDateRangeToUtc,
  recentLocalDays,
  SEARCH_KIND_GROUPS,
  SEARCH_MODELS,
  searchModelLabel,
  utcBoundToLocalDate,
  NAI_SEARCH_KIND_LABELS,
  type NaiImageSearchFilter,
  type NaiSearchFacets,
} from "../lib/naiSearch";

const QUERY_DEBOUNCE_MS = 200;

function without<T>(values: readonly T[] | undefined, value: T): T[] {
  return (values ?? []).filter((v) => v !== value);
}

function toggled<T>(values: readonly T[] | undefined, value: T): T[] {
  return values?.includes(value) ? without(values, value) : [...(values ?? []), value];
}

export default function NaiImageSearchBar({
  scope,
  filter,
  onChange,
  facets,
  total,
  unfilteredTotal,
}: {
  scope: "history" | "library";
  filter: NaiImageSearchFilter;
  onChange: (filter: NaiImageSearchFilter) => void;
  /** 필터 팝오버에 보일 집계. 아직 없으면 표준 모델·종류만 보인다. */
  facets: NaiSearchFacets | null;
  /** 필터 적용 후 장수 */
  total: number;
  /** 필터 전 전체 장수 */
  unfilteredTotal: number;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filter.query ?? "");
  const composing = useRef(false);
  const committed = useRef(filter.query ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterRef = useRef(filter);
  const inputRef = useRef<HTMLInputElement>(null);
  const [artistDraft, setArtistDraft] = useState("");
  const [characterDraft, setCharacterDraft] = useState("");
  const [seedDraft, setSeedDraft] = useState("");

  useLayoutEffect(() => {
    filterRef.current = filter;
  }, [filter]);

  // 열리면 검색창에 포커스
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // 밖에서 검색어가 바뀌면(초기화 등) 입력란도 따라간다
  useEffect(() => {
    const query = filter.query ?? "";
    if (query !== committed.current) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      committed.current = query;
      setDraft(query);
    }
  }, [filter.query]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // 팝오버를 열 때·칩으로 시드를 뺐을 때 입력란을 필터 값에 맞춘다
  useEffect(() => {
    if (open) setSeedDraft(typeof filter.seed === "number" ? String(filter.seed) : "");
  }, [open, filter.seed]);

  const cancelPendingQuery = (): void => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const commitQuery = (value: string): void => {
    cancelPendingQuery();
    if (value === committed.current) return;
    committed.current = value;
    onChange(cleanSearchFilter({ ...filterRef.current, query: value }));
  };

  const scheduleQuery = (value: string): void => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => commitQuery(value), QUERY_DEBOUNCE_MS);
  };

  const update = (patch: Partial<NaiImageSearchFilter>): void => {
    onChange(cleanSearchFilter({ ...filterRef.current, query: committed.current, ...patch }));
  };

  const reset = (): void => {
    cancelPendingQuery();
    setDraft("");
    committed.current = "";
    onChange({});
  };

  const active = hasActiveSearchFilter(filter);
  const selections = countFilterSelections(filter);
  const conditionCount = (filter.query?.trim() ? 1 : 0) + selections;

  const modelCounts = new Map((facets?.models ?? []).map((m) => [m.value, m.count]));
  const kindCounts = new Map((facets?.kinds ?? []).map((k) => [k.value, k.count]));
  // 표준 모델 + 집계에만 있는 모델 (알 수 없는 id는 그대로 보인다)
  const modelIds = [
    ...SEARCH_MODELS.map((m) => m.id),
    ...(facets?.models ?? [])
      .map((m) => m.value)
      .filter((id) => !SEARCH_MODELS.some((m) => m.id === id)),
  ];
  const fromDate = utcBoundToLocalDate(filter.dateFromUtc);
  const toDate = utcBoundToLocalDate(filter.dateToUtc);
  const setDates = (from: string, to: string): void =>
    update(localDateRangeToUtc(from || null, to || null));

  const addArtist = (): void => {
    const name = artistDraft.trim().replace(/^artist:\s*/i, "");
    if (name && !filter.artists?.includes(name)) {
      update({ artists: [...(filter.artists ?? []), name] });
    }
    setArtistDraft("");
  };
  const addCharacter = (): void => {
    const name = characterDraft.trim();
    if (name && !filter.characters?.includes(name)) {
      update({ characters: [...(filter.characters ?? []), name] });
    }
    setCharacterDraft("");
  };
  // 바뀐 때만 반영한다 — 칸을 지나가기만 해도 목록을 처음부터 다시 불러오지 않게
  const commitSeed = (): void => {
    const value = seedDraft.trim();
    const current = filter.seed ?? null;
    if (!value) {
      if (current !== null) update({ seed: undefined });
      return;
    }
    const seed = Number(value);
    if (Number.isInteger(seed) && seed >= 0 && seed <= 4294967295 && seed !== current) {
      update({ seed });
    }
  };

  // 칩은 값만 들고, 지울 때 붙일 patch는 클릭 때 적용한다
  const chips: { key: string; label: string; patch: Partial<NaiImageSearchFilter> }[] = [
    ...(filter.models ?? []).map((id) => ({
      key: `model-${id}`,
      label: searchModelLabel(id),
      patch: { models: without(filter.models, id) },
    })),
    ...(filter.kinds ?? []).map((kind) => ({
      key: `kind-${kind}`,
      label: NAI_SEARCH_KIND_LABELS[kind],
      patch: { kinds: without(filter.kinds, kind) },
    })),
    ...(filter.artists ?? []).map((name) => ({
      key: `artist-${name}`,
      label: `artist:${name}`,
      patch: { artists: without(filter.artists, name) },
    })),
    ...(filter.characters ?? []).map((name) => ({
      key: `char-${name}`,
      label: `char:${name}`,
      patch: { characters: without(filter.characters, name) },
    })),
    ...(typeof filter.seed === "number"
      ? [{ key: "seed", label: `seed:${filter.seed}`, patch: { seed: undefined } }]
      : []),
    ...(filter.dateFromUtc || filter.dateToUtc
      ? [
          {
            key: "date",
            label: `${fromDate || "…"} – ${toDate || "…"}`,
            patch: { dateFromUtc: null, dateToUtc: null },
          },
        ]
      : []),
  ];

  const chipStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
    border: "1px solid var(--nai-line)",
    borderRadius: 999,
    padding: "2px 4px 2px 8px",
    fontSize: 11,
    background: "var(--nai-surface-muted)",
    color: "var(--nai-muted)",
    maxWidth: 180,
  };
  const toggleChipStyle = (pressed: boolean): React.CSSProperties => ({
    border: pressed
      ? "1px solid var(--nai-accent)"
      : "1px solid var(--nai-line)",
    borderRadius: 999,
    padding: "2px 8px",
    fontSize: 11.5,
    background: pressed ? "var(--nai-accent)" : "transparent",
    color: pressed ? "var(--nai-on-accent)" : "var(--nai-muted)",
    cursor: "pointer",
  });

  return (
    <div style={{ position: "relative" }}>
      <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          title="이미지 검색"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            height: 24,
            borderRadius: 999,
            border: active
              ? "1px solid var(--nai-accent)"
              : "1px solid var(--nai-line)",
            padding: "0 10px",
            fontSize: 11.5,
            fontWeight: 500,
            background: active ? "var(--nai-accent)" : "transparent",
            color: active ? "var(--nai-on-accent)" : "var(--nai-text)",
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          🔍 검색
          {active && conditionCount > 0 && (
            <span
              style={{
                minWidth: 15,
                height: 15,
                borderRadius: 999,
                background: "var(--nai-on-accent)",
                color: "var(--nai-accent)",
                fontSize: 9.5,
                fontWeight: 600,
                lineHeight: "15px",
                textAlign: "center",
                padding: "0 3px",
              }}
            >
              {conditionCount}
            </span>
          )}
        </button>
        {active && (
          <span style={{ fontSize: 11, color: "var(--nai-muted)" }}>
            {total.toLocaleString()} / {unfilteredTotal.toLocaleString()}장
          </span>
        )}
      </div>

      {open && (
        <div
          role="search"
          aria-label="이미지 검색"
          style={{
            position: "absolute",
            zIndex: 20,
            top: "100%",
            left: 0,
            marginTop: 4,
            width: 360,
            maxWidth: "90vw",
            display: "flex",
            flexDirection: "column",
            gap: 6,
            border: "1px solid var(--nai-line)",
            borderRadius: 8,
            background: "var(--nai-surface)",
            padding: 8,
            boxShadow: "var(--nai-shadow)",
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || e.defaultPrevented) return;
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input
              ref={inputRef}
              type="search"
              value={draft}
              aria-label="이미지 검색"
              placeholder="검색 — artist: / char: / seed: / model: / kind: 도 된다"
              spellCheck={false}
              style={{
                flex: 1,
                minWidth: 0,
                height: 28,
                borderRadius: 6,
                border: "1px solid var(--nai-line)",
                background: "var(--nai-surface-muted)",
                padding: "0 8px",
                fontSize: 12.5,
                color: "var(--nai-text)",
                outline: "none",
              }}
              onChange={(e) => {
                setDraft(e.target.value);
                if (!composing.current) scheduleQuery(e.target.value);
              }}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={(e) => {
                composing.current = false;
                scheduleQuery(e.currentTarget.value);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") commitQuery(e.currentTarget.value);
                if (e.key === "Escape" && draft) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDraft("");
                  commitQuery("");
                }
              }}
            />
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="검색 닫기"
              title="검색 닫기"
              style={{ padding: "2px 8px" }}
            >
              ✕
            </button>
          </div>

          {chips.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
              {chips.map((chip) => (
                <span key={chip.key} style={chipStyle}>
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {chip.label}
                  </span>
                  <button
                    type="button"
                    aria-label={`${chip.label} 필터 빼기`}
                    title={`${chip.label} 필터 빼기`}
                    onClick={() => update(chip.patch)}
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 999,
                      border: "none",
                      background: "transparent",
                      color: "var(--nai-muted)",
                      cursor: "pointer",
                      fontSize: 10,
                      lineHeight: 1,
                      padding: 0,
                    }}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: "60vh", overflowY: "auto" }}>
            <div>
              <p style={{ fontSize: 11, fontWeight: 600, color: "var(--nai-muted)", margin: "0 0 4px" }}>모델</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {modelIds.map((id) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={filter.models?.includes(id) ?? false}
                    style={toggleChipStyle(filter.models?.includes(id) ?? false)}
                    onClick={() => update({ models: toggled(filter.models, id) })}
                  >
                    {searchModelLabel(id)}
                    {modelCounts.get(id) !== undefined && (
                      <span style={{ fontSize: 10, opacity: 0.8 }}> {modelCounts.get(id)}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p style={{ fontSize: 11, fontWeight: 600, color: "var(--nai-muted)", margin: "0 0 4px" }}>종류</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {SEARCH_KIND_GROUPS.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={filter.kinds?.includes(kind) ?? false}
                    style={toggleChipStyle(filter.kinds?.includes(kind) ?? false)}
                    onClick={() => update({ kinds: toggled(filter.kinds, kind) })}
                  >
                    {NAI_SEARCH_KIND_LABELS[kind]}
                    {kindCounts.get(kind) !== undefined && (
                      <span style={{ fontSize: 10, opacity: 0.8 }}> {kindCounts.get(kind)}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p style={{ fontSize: 11, fontWeight: 600, color: "var(--nai-muted)", margin: "0 0 4px" }}>작가</p>
              <input
                value={artistDraft}
                aria-label="작가"
                placeholder="artist:… (Enter로 추가)"
                spellCheck={false}
                style={{
                  width: "100%",
                  height: 28,
                  borderRadius: 6,
                  border: "1px solid var(--nai-line)",
                  background: "var(--nai-surface-muted)",
                  padding: "0 8px",
                  fontSize: 12,
                  color: "var(--nai-text)",
                  outline: "none",
                  boxSizing: "border-box",
                }}
                onChange={(e) => setArtistDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    addArtist();
                  }
                }}
                onBlur={() => {
                  if (artistDraft.trim()) addArtist();
                }}
              />
              {(facets?.topArtists ?? []).length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
                  {(facets?.topArtists ?? []).map((artist) => (
                    <button
                      key={artist.value}
                      type="button"
                      aria-pressed={filter.artists?.includes(artist.value) ?? false}
                      style={toggleChipStyle(filter.artists?.includes(artist.value) ?? false)}
                      onClick={() => update({ artists: toggled(filter.artists, artist.value) })}
                    >
                      {artist.value} <span style={{ fontSize: 10, opacity: 0.8 }}>{artist.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p style={{ fontSize: 11, fontWeight: 600, color: "var(--nai-muted)", margin: "0 0 4px" }}>캐릭터</p>
              <input
                value={characterDraft}
                aria-label="캐릭터"
                placeholder="캐릭터 프롬프트로 찾기 (Enter로 추가)"
                spellCheck={false}
                style={{
                  width: "100%",
                  height: 28,
                  borderRadius: 6,
                  border: "1px solid var(--nai-line)",
                  background: "var(--nai-surface-muted)",
                  padding: "0 8px",
                  fontSize: 12,
                  color: "var(--nai-text)",
                  outline: "none",
                  boxSizing: "border-box",
                }}
                onChange={(e) => setCharacterDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    addCharacter();
                  }
                }}
                onBlur={() => {
                  if (characterDraft.trim()) addCharacter();
                }}
              />
            </div>

            <div>
              <p style={{ fontSize: 11, fontWeight: 600, color: "var(--nai-muted)", margin: "0 0 4px" }}>시드</p>
              <input
                inputMode="numeric"
                value={seedDraft}
                aria-label="시드"
                style={{
                  width: "100%",
                  height: 28,
                  borderRadius: 6,
                  border: "1px solid var(--nai-line)",
                  background: "var(--nai-surface-muted)",
                  padding: "0 8px",
                  fontSize: 12,
                  fontFamily: "monospace",
                  color: "var(--nai-text)",
                  outline: "none",
                  boxSizing: "border-box",
                }}
                onChange={(e) => setSeedDraft(e.target.value.replace(/\D/g, ""))}
                onBlur={commitSeed}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitSeed();
                }}
              />
            </div>

            <div>
              <p style={{ fontSize: 11, fontWeight: 600, color: "var(--nai-muted)", margin: "0 0 4px" }}>날짜</p>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <input
                  type="date"
                  value={fromDate}
                  max={toDate || undefined}
                  aria-label="시작 날짜"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 28,
                    borderRadius: 6,
                    border: "1px solid var(--nai-line)",
                    background: "var(--nai-surface-muted)",
                    padding: "0 6px",
                    fontSize: 12,
                    color: "var(--nai-text)",
                    outline: "none",
                  }}
                  onChange={(e) => setDates(e.target.value, toDate)}
                />
                <span style={{ color: "var(--nai-muted)" }}>–</span>
                <input
                  type="date"
                  value={toDate}
                  min={fromDate || undefined}
                  aria-label="끝 날짜"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 28,
                    borderRadius: 6,
                    border: "1px solid var(--nai-line)",
                    background: "var(--nai-surface-muted)",
                    padding: "0 6px",
                    fontSize: 12,
                    color: "var(--nai-text)",
                    outline: "none",
                  }}
                  onChange={(e) => setDates(fromDate, e.target.value)}
                />
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
                {(
                  [
                    [1, "오늘"],
                    [7, "최근 7일"],
                    [30, "최근 30일"],
                  ] as const
                ).map(([days, label]) => {
                  const range = recentLocalDays(days);
                  const pressed = fromDate === range.from && toDate === range.to;
                  return (
                    <button
                      key={days}
                      type="button"
                      aria-pressed={pressed}
                      style={toggleChipStyle(pressed)}
                      onClick={() => setDates(range.from, range.to)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {scope === "library" && (
              <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: 0 }}>
                필터가 걸리면 전 폴더에서 찾는다.
              </p>
            )}
            <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: 0 }}>
              검색어에 artist: / char: / seed: / model: / kind: 를 붙이면 그 필드만 찾고, 앞에 -를
              붙이면 빼고 찾는다. "따옴표" 안은 정확히 찾는다.
            </p>

            <button
              type="button"
              onClick={() => {
                reset();
                setOpen(false);
              }}
              style={{
                height: 28,
                borderRadius: 6,
                border: "1px solid var(--nai-line)",
                fontSize: 12,
                color: "var(--nai-muted)",
                background: "transparent",
                cursor: "pointer",
              }}
            >
              필터 초기화
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
