import { http } from './http';

export interface ManagerProduct {
  code: string;
  name: string;
  spec: string;
  unit: string;
  enabled: boolean;
  label: string;
}

export interface ManagerRouteStep {
  i: number;
  process: string;
  processCode: string;
  dispatched: number;
  qualified: number;
  tasks: number;
  open: boolean;
  state: string;
  smalls: string[];
}

export interface ManagerSchedule {
  id: string;
  no: string;
  order: string;
  orderKey: string;
  wsCode: string;
  ws: string;
  product: string;
  productName: string;
  qty: number;
  due: string;
  dueIso: string;
  priority: string;
  status: string;
  statusCode: string;
  receiver: string;
  receivedBy: string;
  receivedAt: string;
  completedBy: string;
  completedAt: string;
  completeType: string;
  completeReason: string;
  orderSource: string;
  noOrderReason: string;
  remark: string;
  withdrawReason: string;
  returnReason: string;
  bindDifferenceReason: string;
  changed: boolean;
  taskCount: number;
  qualified: number;
  hasTasks: boolean;
  hasOpenTasks: boolean;
  routeSteps: ManagerRouteStep[];
  createdAt: string;
  issuedAt: string;
}

export interface ManagerOrder {
  id: string;
  key: string;
  no: string;
  rowId: string;
  product: string;
  productName: string;
  wsCode: string;
  ws: string;
  workshopName: string;
  qty: number;
  completedQty: number;
  remainingQty: number;
  due: string;
  dueIso: string;
  status: string;
  closed: boolean;
  source: string;
  syncedAt: string;
  scheduledQty: number;
  draftQty: number;
  remain: number;
}

export interface ManagerSyncLog {
  at: string;
  result: string;
  message: string;
}

export interface ManagerSync {
  status: string;
  at: string;
  message: string;
  logs: ManagerSyncLog[];
}

export interface ManagerException {
  id: string;
  no: string;
  wsCode: string;
  ws: string;
  scheduleId: string;
  scheduleNo: string;
  taskId: string;
  taskNo: string;
  orderNo: string;
  product: string;
  productName: string;
  type: string;
  code: string;
  date: string;
  createdAt: string;
  occurredAt: string;
  duration: number;
  process: string;
  impact: number;
  note: string;
  status: string;
  by: string;
  closer: string;
  closedAt: string;
  closeNote: string;
}

export interface ManagerMetrics {
  openExc: number;
  pendingSched: number;
  activeSched: number;
  draftSched: number;
  totalSched: number;
  inProgressSched: number;
}

export interface ManagerOrderRisk {
  no: string;
  product: string;
  ws: string;
  qty: number;
  qualified: number;
  remain: number;
  pct: number;
  daysLeft: number;
  risk: string;
  detail: string;
  due: string;
}

export interface ManagerDashboard {
  plan: number;
  qualified: number;
  wip: number;
  defect: number;
  planRate: number;
  order: ManagerOrder | null;
  orderQualified: number;
  orderRate: number;
  orderRemain: number;
  risk: string;
  riskDetail: string;
  orderRisks: ManagerOrderRisk[];
  bottleneck: { ws: string; process: string; wip: number; std: number } | null;
  hourRate: number | null;
  hourQty: number;
  hourStd: number;
  hourLabel: string | number;
  hourIsCurrent: boolean;
  defectRate: number;
}

export interface ManagerOverview {
  user: { id: string; name: string; employeeNo: string; roleCode: string };
  bizDate: string;
  now: string;
  leaders: Record<string, string>;
  products: ManagerProduct[];
  schedules: ManagerSchedule[];
  orders: ManagerOrder[];
  sync: ManagerSync;
  exceptions: ManagerException[];
  metrics: ManagerMetrics;
  taskStatusCounts: Record<string, number>;
  dashboard: ManagerDashboard;
}

export interface ManagerSchedulePayload {
  kingdeeOrderNo?: string;
  kingdeeLineKey?: string;
  workshopCode: string;
  materialCode: string;
  qty: number;
  due: string;
  priority?: string;
  noOrderReason?: string;
  remark?: string;
}

export const managerApi = {
  overview: () => http.get<ManagerOverview>('/manager/overview'),
  createSchedule: (payload: ManagerSchedulePayload) =>
    http.post<ManagerOverview>('/manager/schedules', payload),
  updateSchedule: (id: string, payload: ManagerSchedulePayload) =>
    http.put<ManagerOverview>(`/manager/schedules/${id}`, payload),
  deleteSchedule: (id: string) =>
    http.delete<ManagerOverview>(`/manager/schedules/${id}`),
  issueSchedule: (id: string) =>
    http.post<ManagerOverview>(`/manager/schedules/${id}/issue`),
  withdrawSchedule: (id: string, reason: string) =>
    http.post<ManagerOverview>(`/manager/schedules/${id}/withdraw`, { reason }),
  forceCompleteSchedule: (id: string, reason: string) =>
    http.post<ManagerOverview>(`/manager/schedules/${id}/force-complete`, { reason }),
  rebindSchedule: (id: string, kingdeeLineKey: string, diffReason: string) =>
    http.post<ManagerOverview>(`/manager/schedules/${id}/rebind`, { kingdeeLineKey, diffReason }),
  closeException: (id: string, note: string) =>
    http.post<ManagerOverview>(`/manager/exceptions/${id}/close`, { note }),
  refreshKingdee: () => http.post<unknown>('/kingdee/sync'),
};