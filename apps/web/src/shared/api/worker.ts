import { http } from './http';

export type AttendanceStatus = 'not_started' | 'working' | 'resting' | 'off_duty';

export interface WorkerDefectView {
  id: string;
  defectNo: string;
  taskId: string;
  taskNo: string;
  qty: number;
  code: string;
  codeId: string;
  note: string;
  hourSlot: string | null;
  status: string;
  statusLabel: string;
  received: boolean;
  receivedQty: number | null;
  receiveNote: string;
  judgeResult: string | null;
  disposition: string;
  returnReason: string;
  source: string;
  createdAt: string | null;
}

export interface WorkerHourRow {
  slot: string;
  hour: number;
  qty: number;
}

export interface WorkerSlotView {
  slot: string;
  hour: number;
  qty: number | null;
  workedMin: number;
}

export interface WorkerTask {
  id: string;
  taskNo: string;
  status: 'pending_receive' | 'in_progress' | 'pending_report' | 'returned_todo' | 'completed' | 'cancelled';
  statusLabel: string;
  workshopCode: string;
  workshopName: string;
  scheduleNo?: string;
  lineName?: string;
  productCode: string;
  productName: string;
  processCode: string;
  processName: string;
  smallProc: string | null;
  procLabel: string;
  machineCode: string | null;
  machineName: string | null;
  plannedQty: number;
  reportedQty: number;
  defectQty: number;
  returnedHoldQty: number;
  oweQty: number;
  oweReason: string | null;
  isOverProduced: boolean;
  isInsert: boolean;
  startedAt: string | null;
  endedAt: string | null;
  completedAt: string | null;
  elapsedMin: number | null;
  hours: WorkerHourRow[];
  slots: WorkerSlotView[];
  missingSlots: string[];
  reportNo: string | null;
  reportId: string | null;
  reportStatus: string | null;
  reportStatusLabel: string | null;
  reportSource: string | null;
  returnedReason: string | null;
  returnedRole: string | null;
  returnedRoleLabel: string | null;
  returnedAt: string | null;
  photoRequired: boolean;
  photoCount: number | null;
  reportReviewed: boolean;
  completionOccupied: number;
  defectAvailable: number;
  inboundable: number;
  canAddDefect: boolean;
  note: string | null;
  defects: WorkerDefectView[];
}

export interface WorkerLogisticsView {
  id: string;
  logNo: string;
  direction: string;
  dirLabel: string;
  fromCode: string | null;
  fromName: string | null;
  toCode: string | null;
  toName: string | null;
  qty: number;
  status: string;
  statusLabel: string;
  rejectReason: string | null;
  taskId: string | null;
  taskNo: string;
  productName: string | null;
  submittedAt: string | null;
  confirmedAt: string | null;
  wmsStatus: string;
  canResubmit: boolean;
}

export interface WorkerReworkView {
  id: string;
  reworkNo: string;
  returnOrderId: string;
  returnNo?: string;
  originalTaskNo?: string;
  productName: string;
  qty: number;
  status: string;
  statusLabel: string;
  reason?: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface WorkerOverview {
  date: string;
  now: string;
  clockMin: number;
  user: {
    id: string;
    name: string;
    employeeNo: string;
    workshopCode: string;
    workshopName: string;
  };
  rules: {
    completionDir: string;
    completionTargetName: string;
    warehouses: Array<{ code: string; name: string; type: string }>;
    products: Array<{ code: string; name: string }>;
  };
  attendance: {
    status: AttendanceStatus;
    statusLabel: string;
    clockInAt: string | null;
    clockOutAt: string | null;
    workSeconds: number;
    restSeconds: number;
  };
  tasks: WorkerTask[];
  defectReports: WorkerDefectView[];
  defectCodes: Array<{ id: string; code: string; name: string }>;
  logistics: WorkerLogisticsView[];
  reworkTasks: WorkerReworkView[];
}

export interface HourlyDefectInput {
  defectNo?: string;
  code: string;
  qty: number;
  note?: string;
}

export const workerApi = {
  overview: () => http.get<WorkerOverview>('/worker/overview'),
  attendance: (action: 'start' | 'rest' | 'resume' | 'end') =>
    http.post<WorkerOverview>('/worker/attendance', { action }),
  startTask: (id: string) => http.post<WorkerOverview>(`/worker/tasks/${id}/start`),
  finishTask: (id: string) => http.post<WorkerOverview>(`/worker/tasks/${id}/finish`),
  saveHourly: (
    id: string,
    body: { slot: string; qty: number; note?: string; defectOn?: boolean; defects?: HourlyDefectInput[] },
  ) => http.put<WorkerOverview>(`/worker/tasks/${id}/hourly`, body),
  deleteHourly: (id: string, slot: string) =>
    http.delete<WorkerOverview>(`/worker/tasks/${id}/hourly/${encodeURIComponent(slot)}`),
  submitTotal: (id: string, body: { totalQty: number; oweReason?: string; photoCount?: number; photoDataUrl?: string }) =>
    http.post<WorkerOverview>(`/worker/tasks/${id}/submit`, body),
  createDefect: (body: { taskId: string; code: string; qty: number; note?: string }) =>
    http.post<WorkerOverview>('/worker/defects', body),
  withdrawDefect: (id: string) => http.post<WorkerOverview>(`/worker/defects/${id}/withdraw`),
  editDefect: (id: string, body: { code: string; qty: number; note?: string }) =>
    http.put<WorkerOverview>(`/worker/defects/${id}`, body),
  resubmitDefect: (id: string) => http.post<WorkerOverview>(`/worker/defects/${id}/resubmit`),
  createLogistics: (body: {
    dir: string;
    taskId?: string;
    fromCode?: string;
    toCode?: string;
    productCode?: string;
    qty: number;
    note?: string;
  }) => http.post<WorkerOverview>('/worker/logistics', body),
  resubmitLogistics: (id: string, body: { qty: number; note?: string }) =>
    http.post<WorkerOverview>(`/worker/logistics/${id}/resubmit`, body),
  startRework: (id: string) => http.post<WorkerOverview>(`/worker/rework/${id}/start`),
  finishRework: (id: string) => http.post<WorkerOverview>(`/worker/rework/${id}/finish`),
};