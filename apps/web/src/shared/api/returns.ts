import { http } from './http';

export interface ReturnCompletionLog {
  id: string;
  no: string;
  qty: number;
  status: string;
  wmsStatus: string;
  wmsLabel: string;
}

export interface ReturnEligibleTask {
  id: string;
  taskNo: string;
  wsCode: string;
  ws: string;
  orderNo: string;
  product: string;
  process: string;
  assigneeName: string;
  completedQty: number;
  returnedQty: number;
  availableQty: number;
  wmsRequired: boolean;
  completionLogs: ReturnCompletionLog[];
}

export interface ReturnDefectCode {
  id: string;
  code: string;
  name: string;
  type: string;
}

export interface ReturnWorker {
  id: string;
  name: string;
  employeeNo: string;
  workshopCode: string;
}

export interface ReturnRework {
  id: string;
  no: string;
  assigneeName: string;
  status: string;
  statusLabel: string;
  assignedAt: string;
  startedAt: string;
  completedAt: string;
}

export interface ReturnException {
  id: string;
  no: string;
  status: string;
  statusLabel: string;
}

export interface ReturnOrderView {
  id: string;
  no: string;
  taskId: string;
  taskNo: string;
  wsCode: string;
  ws: string;
  orderNo: string;
  scheduleNo: string;
  product: string;
  qty: number;
  reason: string;
  defectCode: string;
  date: string;
  createdAt: string;
  createdBy: string;
  status: '待确认' | '已确认' | '已取消';
  statusCode: string;
  originalLogNo: string;
  originalWmsStatus: string;
  originalWmsLabel: string;
  wmsOfflineRequired: boolean;
  wmsOfflineResult: string;
  wmsOfflineNote: string;
  confirmedBy: string;
  confirmedAt: string;
  rework: ReturnRework | null;
  exception: ReturnException | null;
  canConfirm: boolean;
  canCancel: boolean;
  canRework: boolean;
}

export interface ReturnsStats {
  pendingConfirm: number;
  confirmed: number;
  cancelled: number;
  pendingRework: number;
  reworkTodo: number;
  reworkDone: number;
}

export interface ReturnsOverview {
  date: string;
  now: string;
  user: {
    id: string;
    name: string;
    roleCode: string;
    roleLabel: string;
    workshopCode: string;
    workshopName: string;
  };
  stats: ReturnsStats;
  returns: ReturnOrderView[];
  eligibleTasks: ReturnEligibleTask[];
  defectCodes: ReturnDefectCode[];
  workers: ReturnWorker[];
  lastCreated?: { id: string; returnNo: string; exceptionNo: string };
  lastConfirmed?: { id: string; no: string; qty: number; wmsOfflineRequired: boolean; wmsOfflineResult: string };
  lastRework?: { id: string; no: string; returnNo: string; assigneeName: string };
  lastCancelled?: { id: string; no: string; qty: number; action: 'withdraw' | 'reject' };
  lastReworkCancelled?: { id: string; no: string; returnNo: string; status: string };
}

export const returnsApi = {
  overview: () => http.get<ReturnsOverview>('/returns/overview'),
  create: (payload: {
    taskId: string;
    qty: number | string;
    reason: string;
    defectCodeId?: string;
    originalLogisticsId?: string;
  }) => http.post<ReturnsOverview>('/returns', payload),
  confirm: (id: string, payload: { wmsOfflineResult?: string; wmsOfflineNote?: string }) =>
    http.post<ReturnsOverview>(`/returns/${encodeURIComponent(id)}/confirm`, payload),
  cancel: (id: string, payload: { reason: string }) =>
    http.post<ReturnsOverview>(`/returns/${encodeURIComponent(id)}/cancel`, payload),
  rework: (id: string, payload: { assigneeId: string; remark?: string }) =>
    http.post<ReturnsOverview>(`/returns/${encodeURIComponent(id)}/rework`, payload),
  cancelRework: (reworkId: string, payload: { reason: string }) =>
    http.post<ReturnsOverview>(`/returns/rework/${encodeURIComponent(reworkId)}/cancel`, payload),
};