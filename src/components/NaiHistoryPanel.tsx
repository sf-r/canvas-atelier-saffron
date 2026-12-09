// 생성 기록 패널 — nais3-personal history-panel.tsx와 같은 역할.
// 썸네일 격자, 클릭하면 메타데이터를 생성 폼에 불러온다.
// 호버 삭제(기록만 삭제, 파일은 그대로), 모두 지우기.

import { useEffect, useMemo, useState } from "react";
import {
  clearNaiHistory,
  deleteNaiHistoryItem,
  listNaiHistory,
  type NaiHistoryRecord,
} from "../lib/naiHistory";
import {
  cleanSearchFilter,
  computeSearchFacets,
  hasActiveSearchFilter,
  matchesHistoryFilter,
  searchDocumentFromHistory,
  type NaiImageSearchFilter,
} from "../lib/naiSearch";
import {
  stripExtension,
  type NaiRefKind,
  type NaiRefSendSource,
} from "../lib/naiRefs";
import NaiImageSearchBar from "./NaiImageSearchBar";

function kindLabel(kind: NaiHistoryRecord["kind"]): string {
  return kind === "t2i" ? "텍스트" : kind === "i2i" ? "img2img" : "인페인트";
}

const FILTER_KEY = "nai-search-filter-history";

function loadFilter(): NaiImageSearchFilter {
  try {
    const raw = localStorage.getItem(FILTER_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as NaiImageSearchFilter;
    return cleanSearchFilter(parsed && typeof parsed === "object" ? parsed : {});
  } catch {
    return {};
  }
}

export default function NaiHistoryPanel({
  onLoad,
  onSendToRef,
  refreshSignal,
}: {
  /** 기록 클릭 — 메타데이터를 폼에 불러온다. */
  onLoad: (record: NaiHistoryRecord) => void;
  /** 참조로 보내기 — 이미지를 바이브/캐릭터 레퍼런스 저장소로 바로 보낸다. */
  onSendToRef: (kind: NaiRefKind, sources: NaiRefSendSource[]) => void;
  /** 바뀔 때마다 목록을 다시 읽는다 (새 생성 완료 시). */
  refreshSignal: number;
}) {
  const [records, setRecords] = useState<NaiHistoryRecord[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [filter, setFilter] = useState<NaiImageSearchFilter>(loadFilter);

  const filtered = useMemo(
    () => records.filter((r) => matchesHistoryFilter(r, filter)),
    [records, filter],
  );
  const facets = useMemo(
    () => computeSearchFacets(records.map((r) => searchDocumentFromHistory(r))),
    [records],
  );
  const filtering = hasActiveSearchFilter(filter);

  function handleFilterChange(next: NaiImageSearchFilter) {
    setFilter(next);
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(next));
    } catch {
      // 저장 실패는 무시 (검색 자체는 동작한다)
    }
  }

  useEffect(() => {
    let alive = true;
    void listNaiHistory().then((items) => {
      if (alive) setRecords(items);
    });
    return () => {
      alive = false;
    };
  }, [refreshSignal]);

  async function handleDelete(id: string) {
    await deleteNaiHistoryItem(id);
    setRecords((current) => current.filter((r) => r.id !== id));
  }

  async function handleClearAll() {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    await clearNaiHistory();
    setRecords([]);
    setConfirmClear(false);
  }

  return (
    <div>
      <div style={{ display: "flex", gap: 4, alignItems: "center", marginBottom: 8 }}>
        <h2 style={{ fontSize: 14, margin: 0 }}>기록 ({records.length}장)</h2>
        <span style={{ flex: 1 }} />
        <NaiImageSearchBar
          scope="history"
          filter={filter}
          onChange={handleFilterChange}
          facets={facets}
          total={filtered.length}
          unfilteredTotal={records.length}
        />
        {records.length > 0 && (
          <button onClick={() => void handleClearAll()}>
            {confirmClear ? "정말 모두 지울까? (파일은 그대로)" : "모두 지우기"}
          </button>
        )}
      </div>
      <p style={{ fontSize: 12, color: "var(--nai-muted)", margin: "0 0 8px" }}>
        클릭하면 프롬프트·파라미터·시드를 생성 폼에 불러온다. 삭제해도 저장한 파일은 그대로
        남는다.
      </p>
      {records.length === 0 ? (
        <p style={{ fontSize: 12, color: "var(--nai-muted)" }}>아직 기록이 없다. 이미지를 만들면 여기에 남는다.</p>
      ) : filtering && filtered.length === 0 ? (
        <p style={{ fontSize: 12, color: "var(--nai-muted)" }}>
          검색 결과가 없다. 필터를 지우면 전체가 보인다.
        </p>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {filtered.map((r) => (
            <div
              key={r.id}
              style={{ width: 180, border: "1px solid #ccc", borderRadius: 4, padding: 6, position: "relative" }}
            >
              <button
                onClick={() => onLoad(r)}
                title="클릭하면 이 설정으로 생성 폼을 채운다"
                style={{ display: "block", width: "100%", padding: 0, border: "none", background: "none", cursor: "pointer" }}
              >
                <img src={r.thumbnail} alt={r.filename} style={{ width: "100%", display: "block" }} />
              </button>
              <p style={{ fontSize: 11, color: "var(--nai-muted)", margin: "4px 0" }}>
                {kindLabel(r.kind)} · 시드 {r.seed}
                <br />
                {new Date(r.createdAt).toLocaleString()}
              </p>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                <button onClick={() => onLoad(r)}>불러오기</button>
                <button
                  onClick={() =>
                    onSendToRef("vibe", [
                      { name: stripExtension(r.filename), dataUrl: r.thumbnail },
                    ])
                  }
                  title="기록에는 썸네일(240px)만 있어 화질이 낮다"
                >
                  바이브로 보내기
                </button>
                <button
                  onClick={() =>
                    onSendToRef("charref", [
                      { name: stripExtension(r.filename), dataUrl: r.thumbnail },
                    ])
                  }
                  title="기록에는 썸네일(240px)만 있어 화질이 낮다"
                >
                  레퍼런스로 보내기
                </button>
                <button onClick={() => void handleDelete(r.id)}>기록에서 삭제</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
