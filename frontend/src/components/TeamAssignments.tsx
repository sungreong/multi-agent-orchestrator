import { ArrowDown, ArrowUp } from "lucide-react";
import type { AgentCard } from "../types/domain";

export type Assignment = { version_id: string; task: string };

export function sameTeam(rows: Assignment[] | undefined, agents: AgentCard[]) {
  if (!rows || rows.length < 2 || rows.length !== agents.length) return false;
  const ids = new Set(rows.map(row => row.version_id));
  return ids.size === agents.length && agents.every(agent => ids.has(agent.version_id));
}

export function moveAssignment(rows: Assignment[], index: number, offset: number) {
  const next = rows.slice();
  const target = index + offset;
  if (!next[index] || !next[target]) return rows;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function TeamAssignments({ agents, rows, onChange, sequential }: {
  agents: AgentCard[]; rows: Assignment[]; onChange: (rows: Assignment[]) => void; sequential: boolean;
}) {
  return <fieldset className="grid min-w-0 gap-2">
    <legend className="mb-1 font-semibold">{sequential ? "실행 순서와 담당 업무" : "에이전트별 담당 업무"}</legend>
    <p className="text-xs leading-5 text-slate-600">{sequential
      ? "위에서부터 실행합니다. 다음 에이전트는 앞 단계의 답변 중 근거가 충분한 내용만 받습니다."
      : "모두 같은 질문으로 시작합니다. 각자 맡을 업무를 적어 주세요."}</p>
    {rows.map(({ version_id, task }, index) => {
      const agent = agents.find(a => a.version_id === version_id);
      if (!agent) return null;
      const name = agent.name + " · v" + agent.version_number;
      return <div key={version_id} className="grid min-w-0 gap-1 rounded-lg border bg-slate-50 p-2">
        <div className="flex items-center gap-1">
          <label className="min-w-0 flex-1 truncate font-semibold" htmlFor={"task-" + version_id} title={name}>
            {index + 1}. {name}
          </label>
          {sequential && <>
            <button type="button" className="button !p-2" aria-label={name + " 위로"} disabled={index === 0}
              onClick={() => onChange(moveAssignment(rows, index, -1))}><ArrowUp size={16}/></button>
            <button type="button" className="button !p-2" aria-label={name + " 아래로"} disabled={index === rows.length-1}
              onClick={() => onChange(moveAssignment(rows, index, 1))}><ArrowDown size={16}/></button>
          </>}
        </div>
        <input id={"task-" + version_id} className="min-w-0" value={task} maxLength={400}
          placeholder={index === 0 ? "예: 문서에서 변경 조항과 근거 찾기" : "예: 누락된 조건과 예외 검토하기"}
          onChange={e => onChange(rows.map(row => row.version_id === version_id ? { ...row, task: e.target.value } : row))}/>
      </div>;
    })}
    <p className="text-xs text-slate-600">비워 두면 원래 질문을 받습니다. 참여 에이전트나 버전이 바뀌면 분담을 초기화합니다.</p>
  </fieldset>;
}
