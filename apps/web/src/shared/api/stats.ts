import { http } from './http';

export interface StatsEditLog {
  from: number;
  to: number;
  reason: string;
  why: string;
  at: string;
  by: string;
  source: string;
}

export interface StatsReport {
  id: string;
  no: string;
  date: string;
  wsCode: string;
  ws: string;
  taskId: string;
  taskNo: string;
  scheduleId: string;
  scheduleNo: string;
  orderNo: string;
  ownerId: string;
  ownerName: string;
  owner: string;
  productCode: string;
  productName: string;
  productLabel: string;
  processName: string;
  hourlyTotal: number;
  total: number;
  defect: number;
  defectHold: number;
  occupied: number;
  floor: number;
  qualified: number;
  hours: number;
  oweQty: number;
  owe: string;
  oweReason: string;
  status: string;
  statusLabel: string;
  source: string;
  diff: string;
  hasPhoto: boolean;
  photoRequired: boolean;
  photoCount: number;
  photoChecked: boolean;
  photoCheckedBy: string;
  photoCheckedAt: string;
  exCode: string;
  exMin: number;
  exProc: string;
  returnedReason: string;
  returnedBy: string;
  returnedAt: string;
  returnedRole: string;
  reviewedBy: string;
  reviewedAt: string;
  submittedAt: string;
  editLog: StatsEditLog[];
}

export interface StatsTask {
  id: string;
  taskNo: string;
  scheduleId: string;
  scheduleNo: string;
  orderNo: string;
  wsCode: string;
  ws: string;
  productCode: string;
  productName: string;
  productLabel: string;
  processName: string;
  smallProc: string | null;
  owner: string;
  assigneeName: string;
  qty: number;
  plannedQty: number;
  reported: number;
  reportedQty: number;
  defectQty: number;
  defectHold: number;
  defectTotal: number;
  qualified: number;
  wip: number;
  reworkQty: number;
  scrapQty: number;
  oweQty: number;
  oweReason: string;
  isOverProduced: boolean;
  isInsert: boolean;
  status: string;
  statusLabel: string;
}

export interface StatsSchedule {
  id: string;
  scheduleNo: string;
  no: string;
  wsCode: string;
  ws: string;
  date: string;
  productCode: string;
  productName: string;
  productLabel: string;
  qty: number;
  orderNo: string;
  status: string;
  statusLabel: string;
}

export interface StatsSegView {
  label: string;
  start: string;
  end: string;
  durationMin: number;
  open: boolean;
}

export interface StatsAttendance {
  userId: string;
  date: string;
  wsCode: string;
  ws: string;
  name: string;
  no: string;
  employeeNo: string;
  role: string;
  roleLabel: string;
  status: string;
  statusLabel: string;
  start: string;
  end: string;
  rest: number;
  effMin: number;
  effH: number;
  taskH: number;
  segs: string;
  brks: string;
  segments: StatsSegView[];
  breaks: StatsSegView[];
}

export interface StatsException {
  id: string;
  no: string;
  exNo: string;
  date: string;
  type: string;
  exCode: string;
  codeName: string;
  taskId: string;
  taskNo: string;
  scheduleId: string;
  scheduleNo: string;
  orderNo: string;
  wsCode: string;
  ws: string;
  product: string;
  process: string;
  impact: number;
  duration: number;
  note: string;
  status: string;
  statusLabel: string;
  marker: string;
  closer: string;
  closedAt: string;
}

export interface StatsDailyRow {
  scheduleNo: string;
  date: string;
  ws: string;
  product: string;
  orderNo: string;
  planned: number;
  reported: number;
  defects: number;
  completed: number;
  pendingQualified: number;
  rate: string;
  status: string;
}

export interface StatsReportLedgerRow {
  reportNo: string;
  date: string;
  taskNo: string;
  ws: string;
  owner: string;
  product: string;
  process: string;
  total: number;
  defect: number;
  defectHold: number;
  qualified: number;
  hours: number;
  diff: string;
  owe: string;
  exCode: string;
  status: string;
}

export interface StatsMaterialRow {
  flowNo: string;
  date: string;
  time: string;
  dir: string;
  ws: string;
  product: string;
  route: string;
  qty: number;
  taskNo: string;
  scheduleNo: string;
  orderNo: string;
  applicant: string;
  confirmBy: string;
  status: string;
  wms: string;
  batch: string;
  note: string;
}

export interface StatsWipRow {
  taskNo: string;
  ws: string;
  scheduleNo: string;
  orderNo: string;
  product: string;
  process: string;
  need: number;
  total: number;
  defect: number;
  qualified: number;
  wip: number;
  repair: number;
  scrap: number;
  owner: string;
  status: string;
}

export interface StatsQualityRow {
  kind: string;
  docNo: string;
  date: string;
  ws: string;
  taskNo: string;
  scheduleNo: string;
  product: string;
  process: string;
  qty: number;
  badOrPass: string;
  status: string;
  judge: string;
  dest: string;
  related: string;
  person: string;
  note: string;
}

export interface StatsExceptionRow extends StatsException {
  // 异常台账列与异常视图一致
}

export interface StatsChangeRow {
  source: string;
  docNo: string;
  date: string;
  ws: string;
  taskNo: string;
  reportNo: string;
  oldValue: number;
  newValue: number;
  reason: string;
  status: string;
  operator: string;
  at: string;
}

export interface StatsMetrics {
  pending: number;
  pendingLeader: number;
  reviewed: number;
  reported: number;
  qualified: number;
  reviewedQualified: number;
  unreviewedQualified: number;
  unreviewedReports: number;
  defects: number;
  openEx: number;
  openTasks: number;
  todo: number;
  pendingAll: number;
}

export interface StatsOverview {
  date: string;
  now: string;
  user: { id: string; name: string; employeeNo: string; roleCode: string };
  metrics: StatsMetrics;
  reports: StatsReport[];
  tasks: StatsTask[];
  schedules: StatsSchedule[];
  attendance: StatsAttendance[];
  exceptions: StatsException[];
  ledgers: {
    daily: StatsDailyRow[];
    report: StatsReportLedgerRow[];
    material: StatsMaterialRow[];
    wip: StatsWipRow[];
    quality: StatsQualityRow[];
    exception: StatsException[];
    change: StatsChangeRow[];
  };
}

export const statsApi = {
  overview: () => http.get<StatsOverview>('/stats/overview'),
  review: (id: string) => http.post<StatsOverview>(`/stats/reports/${id}/review`),
  batchReview: (ids: string[]) =>
    http.post<StatsOverview>('/stats/reports/batch-review', { ids }),
  returnReport: (id: string, reason: string) =>
    http.post<StatsOverview>(`/stats/reports/${id}/return`, { reason }),
  editReport: (id: string, toTotalQty: number, reason: string) =>
    http.post<StatsOverview>(`/stats/reports/${id}/edit`, { toTotalQty, reason }),
  logExport: (payload: {
    exportType: string;
    fileName: string;
    sheetCount: number;
    rowCount: number;
    filterJson?: Record<string, unknown>;
  }) => http.post<{ id: string }>('/stats/exports', payload),
};