import { useState } from "react";
import { NODE_TYPE_LIST } from "./lib/nodeTypes";
import { DEFAULT_SETTINGS } from "./lib/settings";

// 뼈대 화면: 레이아웃 자리만 있다. 드래그·연결·토큰 계산 실구현은 아직 없다.
export default function App() {
  const [naiOpen, setNaiOpen] = useState(false);
  const [imageSaveFolder, setImageSaveFolder] = useState(
    DEFAULT_SETTINGS.imageSaveFolder,
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        fontFamily: "sans-serif",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 16px",
          borderBottom: "1px solid #ccc",
        }}
      >
        <h1 style={{ fontSize: 18, margin: 0 }}>
          캔버스 아틀리에 (by saffron) v0.0.1
        </h1>
        <button onClick={() => setNaiOpen(true)}>NAI 열기</button>
      </header>

      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <aside
          style={{ width: 180, borderRight: "1px solid #ccc", padding: 12 }}
        >
          <h2 style={{ fontSize: 14, marginTop: 0 }}>노드 팔레트</h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {NODE_TYPE_LIST.map((t) => (
              <li key={t.id} style={{ padding: "4px 0" }}>
                {t.label} ({t.id})
              </li>
            ))}
          </ul>
        </aside>

        <main style={{ flex: 1, padding: 16 }}>
          <p>캔버스 영역 (준비 중)</p>
          <p style={{ color: "#666" }}>
            노드 배치, 연결, 토큰 계산은 다음 단계에서 구현한다.
          </p>
          <div
            style={{
              marginTop: 16,
              padding: 12,
              border: "1px dashed #999",
            }}
          >
            <h3 style={{ fontSize: 14, marginTop: 0 }}>이미지 저장 폴더</h3>
            <p style={{ margin: "4px 0" }}>
              현재: {imageSaveFolder ? imageSaveFolder : "(미지정)"}
            </p>
            <button
              onClick={() => {
                // 플레이스홀더: 폴더 선택은 나중에 Tauri 다이얼로그로 연동한다.
                // 지금은 값을 바꾸지 않는다.
                setImageSaveFolder(imageSaveFolder);
                alert("폴더 선택 (준비 중)");
              }}
            >
              폴더 선택 (준비 중)
            </button>
            <p style={{ color: "#666", fontSize: 12 }}>
              생성된 이미지는 지정한 본인 컴퓨터 폴더에 자동 저장된다.
              서버 업로드가 아니다.
            </p>
          </div>
        </main>

        <aside
          style={{ width: 260, borderLeft: "1px solid #ccc", padding: 12 }}
        >
          <h2 style={{ fontSize: 14, marginTop: 0 }}>
            공통 스토리 패널 (준비 중)
          </h2>
          <p style={{ color: "#666", fontSize: 13 }}>
            중요 정보 + 전체 스토리 공통 부분을 여기에 둔다. 각 노드 맨 앞에
            붙는다.
          </p>
          <button disabled>적용하기 (준비 중)</button>
        </aside>
      </div>

      {naiOpen && (
        <div
          style={{
            position: "fixed",
            top: 60,
            right: 16,
            width: 360,
            height: 480,
            border: "1px solid #333",
            background: "#fff",
            padding: 16,
            boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
          }}
        >
          <h2 style={{ fontSize: 16, marginTop: 0 }}>
            NAI 팝업 (준비 중)
          </h2>
          <p style={{ color: "#666" }}>
            이미지 생성 + 디렉터 도구 자리. 나중에 별도 팝업 창으로 연다.
          </p>
          <button onClick={() => setNaiOpen(false)}>닫기</button>
        </div>
      )}
    </div>
  );
}
