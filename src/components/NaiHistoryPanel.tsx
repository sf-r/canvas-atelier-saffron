// 생성 기록 패널 — nais3-personal history-panel.tsx와 같은 역할.
// 썸네일 격자, 클릭하면 메타데이터를 생성 폼에 불러온다.
// 호버 삭제(기록만 삭제, 파일은 그대로), 모두 지우기.

import { useEffect, useState } from "react";
import {
  clearNaiHistory,
  deleteNaiHistoryItem,
  listNaiHistory,
  type NaiHistoryRecord,
} from "../lib/naiHistory";

function kindLabel(kind: NaiHistoryRecord["kind"]): string {
  return kind === "t2i" ? "텍스트" : kind === "i2i" ? "img2img" : "인페인트";
}

export default function NaiHistoryPanel({
  onLoad,
  refreshSignal,
}: {
  /** 기록 클릭 — 메타데이터를 폼에 불러온다. */
  onLoad: (record: NaiHistoryRecord) => void;
  /** 바뀔 때마다 목록을 다시 읽는다 (새 생성 완료 시). */
  refreshSignal: number;
}) {
  const [records, setRecords] = useState<NaiHistoryRecord[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);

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
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {records.map((r) => (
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
              <div style={{ display: "flex", gap: 4 }}>
                <button onClick={() => onLoad(r)}>불러오기</button>
                <button onClick={() => void handleDelete(r.id)}>기록에서 삭제</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
