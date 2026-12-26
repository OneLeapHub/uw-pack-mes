import { http } from './http';

export type DecisionKind = 'repair' | 'scrap' | 'return';

export interface QualityDefect {
  id: string;
  no: string;
  task: string;
  owner: string;
  qty: number;
  code: string;
  note: string;
  status: '待品质接收' | '已判返修' | '已判报废' | '已退回';
  received: boolean;
  checkQty: number | null;
  checkNote: string;
  receivedBy: string;
  receivedAt: string;
  createdAt: string;
  date: string;
  waitMin: number;
  decision: '' | '返修' | '报废' | '退回';
  to: string;
  fs: string;
  judgeQty: number;
  judgeBy: string;
  judgeAt: string;
  reportNo: string;
  reportLocked: boolean;
  reportStatus: string;
  ws: string;
  product: string;
  process: string;
  smallProc: string;
  order: string;
}

export interface QualityAttempt {
  round: number;
  kind: string;
  result: '合格' | '不合格';
  reason: string;
  disposal: string;
  by: string;
  date: string;
  at: string;
}

export interface QualityInspection {
  id: string;
  no: string;
  date: string;
  task: string;
  ws: string;
  product: string;
  process: string;
  smallProc: string;
  machine: string;
  batch: string;
  sampleQty: number;
  inspector: string;
  note: string;
  createdAt: string;
  updatedAt: string;
  status: '首检合格' | '复检合格' | '待复检';
  recheckCount: number;
  attempts: QualityAttempt[];
}

export interface QualityTask {
  id: string;
  taskNo: string;
  ws: '超焊' | '板包' | string;
  product: string;
  process: string;
  smallProc: string;
  order: string;
  schedule: string;
  status: string;
  rawStatus: string;
}

export interface QualityLastInspection {
  no: string;
  recheck: boolean;
  round: number;
  result: 'qualified' | 'unqualified';
}

export interface QualityOverview {
  date: string;
  bizDate: string;
  now: string;
  defects: QualityDefect[];
  inspections: QualityInspection[];
  tasks: QualityTask[];
  lastInspection?: QualityLastInspection;
  lastJudge?: {
    qty: number;
    delta: number;
    decision: DecisionKind;
    reportSynced?: boolean;
    taskDefectQty?: number;
    holdQty?: number;
  };
}

export const qualityApi = {
  overview: () => http.get<QualityOverview>('/quality/overview'),
  receiveDefect: (no: string, payload: { checkQty: number; checkNote: string }) =>
    http.post<QualityOverview>(`/quality/defects/${encodeURIComponent(no)}/receive`, payload),
  judgeDefect: (no: string, payload: { decision: DecisionKind; dest?: string; fs?: string }) =>
    http.post<QualityOverview>(`/quality/defects/${encodeURIComponent(no)}/judge`, payload),
  createInspection: (payload: {
    task: string;
    sampleQty?: number | string;
    result: string;
    reason?: string;
    disposal?: string;
  }) => http.post<QualityOverview>('/quality/inspections', payload),
};