// JSON 가져오기/내보내기 대화상자 (로컬 전용).
// 내보내기: 검증 결과를 보여주고, 오류가 있으면 내보내기 버튼을 막는다.
// 가져오기: 파싱 결과를 보여주고, 지금 캔버스로 바꿀지 확인한다.

import type { ImportResult, ValidationResult } from "../lib/jsonIo";

interface ExportProps {
  mode: "export";
  validation: ValidationResult;
  nodeCount: number;
  connectionCount: number;
  onExport: () => void;
  onClose: () => void;
}

interface ImportProps {
  mode: "import";
  result: ImportResult;
  hasCurrentCanvas: boolean;
  onApply: () => void;
  onClose: () => void;
}

type Props = ExportProps | ImportProps;

const overlay: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.4)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 50,
};

const box: React.CSSProperties = {
  background: "#fff",
  width: 720,
  maxWidth: "94vw",
  maxHeight: "88vh",
  overflowY: "auto",
  padding: 16,
  borderRadius: 8,
  fontSize: 13,
};

export default function JsonIoDialog(props: Props) {
  if (props.mode === "export") {
    const { validation, nodeCount, connectionCount, onExport, onClose } = props;
    const blocked = validation.errors.length > 0;
    return (
      <div style={overlay} onClick={onClose}>
        <div style={box} onClick={(e) => e.stopPropagation()}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ fontSize: 16, margin: 0 }}>JSON 내보내기 — export v2</h2>
            <button onClick={onClose}>닫기</button>
          </div>
          <p style={{ margin: "8px 0" }}>
            노드 {nodeCount}개 · 연결 {connectionCount}개 · 오류 {validation.errors.length}개 ·
            경고 {validation.warnings.length}개
          </p>
          {blocked ? (
            <p style={{ color: "#a00", fontWeight: 700 }}>
              오류가 {validation.errors.length}개 있어 내보낼 수 없다. 아래 문제를 고친 뒤 다시
              눌러 주세요.
            </p>
          ) : (
            <p style={{ color: "#2a662a" }}>
              오류가 없다. 내보내면 Rplay 홈페이지에 바로 가져갈 수 있는 export v2 JSON이
              저장된다. (이미지 노드는 태그 + 연결만 나가고 images[]는 빈 배열이다.)
            </p>
          )}
          {validation.errors.length > 0 && (
            <div>
              <h3 style={{ fontSize: 14, margin: "12px 0 4px", color: "#a00" }}>
                오류 ({validation.errors.length}개) — 고쳐야 내보낼 수 있다
              </h3>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {validation.errors.map((issue, i) => (
                  <li key={i} style={{ marginBottom: 4 }}>
                    <strong>{issue.nodeName}</strong>: {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {validation.warnings.length > 0 && (
            <div>
              <h3 style={{ fontSize: 14, margin: "12px 0 4px" }}>
                경고 ({validation.warnings.length}개) — 내보내기는 되지만 확인이 필요하다
              </h3>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {validation.warnings.map((issue, i) => (
                  <li key={i} style={{ marginBottom: 4 }}>
                    <strong>{issue.nodeName}</strong>: {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p style={{ color: "#666", fontSize: 12 }}>
            참고: 스토리 선택지 연결의 포트 정보(입력 인덱스 9, 출력 라벨)는 가이드에
            없어서 추정값으로 내보낸다. 트리거 조건은 이 앱에 편집기가 없어서
            기본값(equal + 처음 값)으로 나가니, Rplay 편집기에서 조건 값을 채워야 한다.
            스탠딩 이미지 태그는 export v2에 들어갈 곳이 없어서 가져오기 때 복원되지
            않는다.
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button onClick={onExport} disabled={blocked}>
              JSON으로 저장
            </button>
            <button onClick={onClose}>닫기</button>
          </div>
        </div>
      </div>
    );
  }

  const { result, hasCurrentCanvas, onApply, onClose } = props;
  return (
    <div style={overlay} onClick={onClose}>
      <div style={box} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ fontSize: 16, margin: 0 }}>JSON 가져오기 결과</h2>
          <button onClick={onClose}>닫기</button>
        </div>
        <p style={{ margin: "8px 0" }}>
          노드 {result.nodes.length}개 · 연결 {result.connections.length}개를 가져왔다.
        </p>
        {hasCurrentCanvas && (
          <p style={{ color: "#a00" }}>
            "지금 캔버스로 바꾸기"를 누르면 지금 캔버스 내용이 지워지고 가져온 내용으로
            바뀐다. (되돌릴 수 없으니, 필요하면 먼저 지금 캔버스를 내보내 두세요.)
          </p>
        )}
        <p style={{ color: "#666", fontSize: 12 }}>
          스토리 노드의 중요 정보/전체 스토리는 통째로 자기만의 부분으로 들어간다. 오른쪽
          공통 패널은 바뀌지 않는다. 이미지 노드의 images[]는 파일이 아니라 해시라서
          가져오지 않고 태그만 유지한다.
        </p>
        {result.skipped.length > 0 && (
          <div>
            <h3 style={{ fontSize: 14, margin: "12px 0 4px" }}>
              가져오지 못한 것 ({result.skipped.length}개)
            </h3>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {result.skipped.map((s, i) => (
                <li key={i} style={{ marginBottom: 4 }}>
                  {s}
                </li>
              ))}
            </ul>
          </div>
        )}
        {result.warnings.length > 0 && (
          <div>
            <h3 style={{ fontSize: 14, margin: "12px 0 4px" }}>
              주의할 점 ({result.warnings.length}개)
            </h3>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {result.warnings.map((s, i) => (
                <li key={i} style={{ marginBottom: 4 }}>
                  {s}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button onClick={onApply} disabled={result.nodes.length === 0}>
            지금 캔버스로 바꾸기
          </button>
          <button onClick={onClose}>취소</button>
        </div>
      </div>
    </div>
  );
}
