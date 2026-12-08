// 오른쪽 공통 스토리 패널: 중요 정보 + 전체 스토리 공통 부분.
// 여기를 고쳐도 캔버스의 스토리 노드는 자동으로 안 바뀐다.
// 바꾸려면 아래 "적용하기"를 눌러야 한다. (로컬 전용, 서버 저장 없음)
// 앱을 껐다 켜면 패널이 비워진다 (세션 동안만 저장).

import { countTokens } from "../lib/tokenizer";
import { computeCommonHash } from "../lib/commonPanel";
import type { CommonTemplate } from "../lib/commonPanel";

interface Props {
  template: CommonTemplate;
  storyNodeCount: number;
  outdatedCount: number;
  /** 프롬프트 입력 확장 단계를 적용한 스토리 중요 정보 유효 한도.
   *  없으면 기본값 2000을 쓴다. */
  storyCoreContextLimit?: number;
  onChange: (template: CommonTemplate) => void;
  onApplyClick: () => void;
}

export default function CommonPanel(props: Props) {
  const { template, storyNodeCount, outdatedCount, onChange, onApplyClick } = props;
  const coreCount = countTokens(template.coreContext);
  const textCount = countTokens(template.text);
  const coreLimit = props.storyCoreContextLimit ?? 2000;

  function setField(key: "coreContext" | "text", value: string) {
    const next = { ...template, [key]: value };
    // 해시는 내용에서 다시 계산한다.
    const coreContext = key === "coreContext" ? value : template.coreContext;
    const text = key === "text" ? value : template.text;
    onChange({ ...next, hash: computeCommonHash(coreContext, text) });
  }

  return (
    <div style={{ borderTop: "1px solid #ccc", padding: 12 }}>
      <h2 style={{ fontSize: 14, marginTop: 0 }}>공통 스토리 패널</h2>
      <p style={{ color: "#666", fontSize: 12, margin: "4px 0" }}>
        스토리 노드 {storyNodeCount}개 중 {outdatedCount}개가 지금 공통과 다르다.
        여기를 고쳐도 캔버스 노드는 자동으로 안 바뀐다. 아래 적용하기를 눌러야 한다.
      </p>

      <label style={{ display: "block", fontSize: 12, margin: "10px 0" }}>
        중요 정보 공통 부분
        <span style={{ color: "#666" }}>
          {" "}
          ({coreCount.count} / {coreLimit}tk{coreCount.count > coreLimit ? " — 권장 상한 초과" : ""})
        </span>
        <textarea
          value={template.coreContext}
          rows={5}
          onChange={(e) => setField("coreContext", e.target.value)}
          placeholder="모든 스토리 노드 맨 앞에 붙을 중요 정보 공통 부분"
          style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2 }}
        />
      </label>

      <label style={{ display: "block", fontSize: 12, margin: "10px 0" }}>
        전체 스토리 공통 부분
        <span style={{ color: "#666" }}>
          {" "}
          ({textCount.count} / 30000tk{textCount.count > 30000 ? " — 한도 초과" : ""})
        </span>
        <textarea
          value={template.text}
          rows={5}
          onChange={(e) => setField("text", e.target.value)}
          placeholder="모든 스토리 노드 맨 앞에 붙을 전체 스토리 공통 부분"
          style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 2 }}
        />
      </label>

      <p style={{ color: "#666", fontSize: 12, margin: "4px 0" }}>
        공통 해시: {template.hash} · 새 스토리 노드는 이 공통이 맨 앞에 붙은 채로 만들어진다.
      </p>
      <button onClick={onApplyClick} disabled={storyNodeCount === 0}>
        적용하기
      </button>
      {storyNodeCount === 0 && (
        <p style={{ color: "#666", fontSize: 12 }}>스토리 노드가 없어서 적용할 대상이 없다.</p>
      )}
    </div>
  );
}
