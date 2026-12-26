import { http } from './http';

export interface LeaderShift {
  status: string;
  statusLabel: string;
  clockInAt: string;
  clockOutAt: string;
  effectiveHours: number;
  restMinutes: number;
  segmentsText: string;
  detail: string;
}

export interface LeaderTeamMember {
  id: string;
  employeeNo: string;
  name: string;
  roleCode: string;
  roleLabel: string;
  shift: LeaderShift;
  currentTask: { id: string; taskNo: string; status: string; statusLabel: string } | null;
  todayReportedQty: number;
}

export interface LeaderMachine {
  id: string;
  code: string;
  name: string;
  lineType: string;
}

export interface LeaderSmallProc {
  name: string;
  norm: string;
  taskNo: string;
  qty: number;
}

export interface LeaderRouteStep {
  processId: string;
  processCode: string;
  name: string;
  standardCapacity: number;
  defaultMachineId: string | null;
  locked: boolean;
  left: number;
  dispatched: number;
  qualified: number;
  taskCount: number;
  state: string;
  stateLabel: string;
  smalls: LeaderSmallProc[];
  recentSmalls: string[];
}

export interface LeaderSchedule {
  id: string;
  scheduleNo: string;
  productId: string;
  materialCode: string;
  productName: string;
  spec: string;
  qty: number;
  dueDate: string;
  dueDateIso: string;
  orderNo: string;
  priority: number;
  priorityLabel: string;
  issuedAt: string;
  receivedAt: string;
  status: string;
  statusLabel: string;
  route: LeaderRouteStep[];
  taskCount: number;
  wip: number;
  openTaskCount: number;
  pendingLeaderCount: number;
  pendingStatsCount: number;
  completeBlockReason: string | null;
}

export interface LeaderTask {
  id: string;
  taskNo: string;
  scheduleId: string;
  scheduleNo: string;
  assigneeId: string;
  assigneeName: string;
  productCode: string;
  productName: string;
  processId: string;
  processCode: string;
  processName: string;
  smallProc: string | null;
  smallProcNorm: string | null;
  procLabel: string;
  machineLineId: string | null;
  machineCode: string | null;
  machineName: string | null;
  plannedQty: number;
  reportedQty: number;
  defectQty: number;
  qualifiedQty: number;
  wip: number;
  status: string;
  statusLabel: string;
  completionType: string;
  oweQty: number;
  oweReason: string;
  isInsert: boolean;
  planTime: string;
  note: string;
  shortageQty: number;
  canWithdraw: boolean;
  startedAt: string | null;
  endedAt: string | null;
  completedAt: string | null;
}

export interface LeaderPendingReport {
  id: string;
  reportNo: string;
  taskId: string;
  taskNo: string;
  ownerUserId: string;
  ownerName: string;
  totalQty: number;
  defectQty: number;
  qualifiedQty: number;
  workHours: number;
  diffReason: string;
  oweReason: string;
  exceptionText: string;
  status: string;
  statusLabel: string;
  submittedAt: string;
}

export interface LeaderOverview {
  date: string;
  now: string;
  user: {
    id: string;
    name: string;
    employeeNo: string;
    roleCode: string;
    workshopCode: string;
    workshopName: string;
  };
  pendingSchedules: LeaderSchedule[];
  acceptedSchedules: LeaderSchedule[];
  tasks: LeaderTask[];
  team: LeaderTeamMember[];
  pendingReports: LeaderPendingReport[];
  machines: LeaderMachine[];
}

export interface DispatchTaskPayload {
  scheduleId: string;
  assigneeId: string;
  processId: string;
  machineLineId: string;
  plannedQty: number;
  planTime?: string;
  note?: string;
  isInsert?: boolean;
  smallProc?: string;
}

export const leaderApi = {
  overview: () => http.get<LeaderOverview>('/leader/overview'),
  receiveSchedule: (id: string) => http.post<LeaderOverview>(`/leader/schedules/${id}/receive`),
  completeSchedule: (id: string) => http.post<LeaderOverview>(`/leader/schedules/${id}/complete`),
  withdrawTask: (id: string) => http.post<LeaderOverview>(`/leader/tasks/${id}/withdraw`),
  dispatchTask: (payload: DispatchTaskPayload) => http.post<LeaderOverview>('/leader/dispatch', payload),
  confirmReport: (id: string) => http.post<LeaderOverview>(`/leader/reports/${id}/confirm`),
  returnReport: (id: string, reason: string) =>
    http.post<LeaderOverview>(`/leader/reports/${id}/return`, { reason }),
};