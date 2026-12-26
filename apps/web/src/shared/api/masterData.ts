import { http } from './http';

export interface Workshop {
  id: string;
  code: string;
  name: string;
}

export interface Product {
  id: string;
  materialCode: string;
  name: string;
  spec: string | null;
  unit: string;
  source: string;
  enabled: boolean;
  updatedAt: string;
}

export interface Process {
  id: string;
  processCode: string;
  name: string;
  workshopCode: string;
  defaultMachineId: string | null;
  standardCapacity: number;
  allProducts: boolean;
  enabled: boolean;
  sortNo: number;
  productIds: string[];
}

export interface MachineLine {
  id: string;
  workshopCode: string;
  code: string;
  name: string;
  lineType: string;
  enabled: boolean;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  type: string;
  isVirtual: boolean;
  enabled: boolean;
  note: string | null;
}

export interface DefectCode {
  id: string;
  code: string;
  name: string;
  type: string;
  enabled: boolean;
}

export interface ExceptionCode {
  id: string;
  code: string;
  name: string;
  enabled: boolean;
  sortNo: number;
}

export interface SysUser {
  id: string;
  employeeNo: string;
  name: string;
  roleCode: string;
  roleLabel: string;
  workshopCode: string | null;
  workshopName: string | null;
  allWorkshops: boolean;
  feishuOpenId: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RoleMeta {
  roleCode: string;
  label: string;
  terminal: string;
  scope: string;
  permissions: string[];
}

export interface UserPayload {
  employeeNo?: string;
  name?: string;
  roleCode?: string;
  workshopCode?: string;
  allWorkshops?: boolean;
  feishuOpenId?: string;
}

export interface MasterChangeLog {
  id: string;
  entityType: string;
  entityTypeLabel: string;
  entityNo: string;
  entityName: string | null;
  workshopCode: string | null;
  action: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  summary: string | null;
  operatorName: string | null;
  createdAt: string;
}

export interface OperationLogRow {
  id: string;
  userId: string | null;
  userName: string;
  roleCode: string | null;
  roleLabel: string;
  workshopCode: string | null;
  module: string;
  moduleLabel: string;
  action: string;
  actionLabel: string;
  entityType: string | null;
  entityTypeLabel: string;
  entityId: string | null;
  entityNo: string | null;
  summary: string | null;
  detail: unknown;
  result: string;
  resultLabel: string;
  createdAt: string;
}

export interface KingdeeSyncRun {
  id: string;
  runNo: string;
  triggerType: string;
  triggerLabel: string;
  resource: string;
  resourceLabel: string;
  status: string;
  statusLabel: string;
  totalCount: number;
  successCount: number;
  failedCount: number;
  errorSummary: string | null;
  errors: Record<string, unknown> | null;
  startedAt: string;
  finishedAt: string | null;
  operatorId: string | null;
  createdAt: string;
}

export interface KingdeeWorkOrderRow {
  id: string;
  billNo: string;
  rowId: string;
  bizDate: string | null;
  materialCode: string;
  materialName: string;
  spec: string | null;
  unit: string;
  workshopName: string;
  workshopCode: string | null;
  plannedQty: number;
  completedQty: number;
  docStatus: string;
  docStatusLabel: string;
  bizStatus: string | null;
  bizStatusLabel: string;
  dueDate: string | null;
  planStartAt: string | null;
  planFinishAt: string | null;
  saleOrderNo: string | null;
  srcBillNo: string | null;
  modifyDate: string | null;
  syncedAt: string;
}

export interface KingdeeWorkOrderList {
  total: number;
  page: number;
  pageSize: number;
  list: KingdeeWorkOrderRow[];
  summary: {
    totalAll: number;
    totalMes: number;
    bills: number;
    latestSyncedAt: string | null;
    workshops: { name: string; count: number }[];
    statuses: { code: string; label: string; count: number }[];
  };
}

export interface KingdeeSyncStatus {
  mode: 'hub' | 'mock';
  hubConfigured: boolean;
  autoSyncEnabled: boolean;
  intervalSeconds: number;
  running: boolean;
  lastRun: KingdeeSyncRun | null;
  lastSyncedAt: string | null;
  stats: {
    workOrderLines: number;
    workOrderBills: number;
    mesLines: number;
    kingdeeProducts: number;
  };
  runs: KingdeeSyncRun[];
}

export interface AdminOverview {
  now: string;
  bizDate: string;
  counts: {
    products: { total: number; enabled: number; kingdee: number };
    processes: { total: number; enabled: number };
    machines: { total: number; enabled: number };
    warehouses: { total: number; enabled: number; realEnabled: number };
    defects: { total: number; enabled: number };
    exceptions: { total: number; enabled: number };
    users: { total: number; enabled: number };
    changeLogs: number;
    operationLogs: number;
  };
  kingdee: {
    mode: 'hub' | 'mock';
    autoSyncEnabled: boolean;
    intervalSeconds: number;
    running: boolean;
    lastRun: KingdeeSyncRun | null;
    lastSyncedAt: string | null;
    stats: KingdeeSyncStatus['stats'];
    recentRuns: KingdeeSyncRun[];
  };
  recentChanges: MasterChangeLog[];
  recentOperations: OperationLogRow[];
}

export interface Paged<T> {
  total: number;
  page: number;
  pageSize: number;
  list: T[];
}

export interface BootstrapData {
  workshops: Workshop[];
  products: Product[];
  processes: Process[];
  machines: MachineLine[];
  warehouses: Warehouse[];
  defectCodes: DefectCode[];
  exceptionCodes: ExceptionCode[];
}

export type MasterResource =
  | 'products'
  | 'processes'
  | 'machines'
  | 'warehouses'
  | 'defect-codes'
  | 'exception-codes';

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const masterDataApi = {
  bootstrap: () => http.get<BootstrapData>('/master-data/bootstrap'),
  list: <T>(resource: MasterResource, params: Record<string, string | number | boolean | undefined> = {}) =>
    http.get<T[]>(`/master-data/${resource}${qs(params)}`),
  create: <T>(resource: MasterResource, body: Record<string, unknown>) => http.post<T>(`/master-data/${resource}`, body),
  update: <T>(resource: MasterResource, id: string, body: Record<string, unknown>) =>
    http.patch<T>(`/master-data/${resource}/${id}`, body),
  enable: (resource: MasterResource, id: string) => http.post<void>(`/master-data/${resource}/${id}/enable`),
  disable: (resource: MasterResource, id: string) => http.post<void>(`/master-data/${resource}/${id}/disable`),
  remove: (resource: MasterResource, id: string) => http.delete<{ ok: boolean; id: string }>(`/master-data/${resource}/${id}`),
  overview: () => http.get<AdminOverview>('/master-data/overview'),
  operationLogs: (params: { module?: string; query?: string; page?: number; pageSize?: number } = {}) =>
    http.get<Paged<OperationLogRow>>(`/master-data/operation-logs${qs(params)}`),
  changeLogs: (params: { entityType?: string; query?: string; page?: number; pageSize?: number }) =>
    http.get<Paged<MasterChangeLog>>(`/master-data/change-logs${qs(params)}`),
  exportChangeLogs: (params: { entityType?: string; query?: string }) =>
    http.get<{ total: number; list: MasterChangeLog[] }>(`/master-data/change-logs/export${qs(params)}`),
  logChangeLogExport: (body: {
    fileName: string;
    sheetCount: number;
    rowCount: number;
    filterJson?: Record<string, unknown>;
  }) => http.post<{ id: string }>('/master-data/change-logs/export-log', body),
  roles: () => http.get<RoleMeta[]>('/master-data/roles'),
  users: (params: { roleCode?: string; workshopCode?: string; enabled?: boolean; query?: string } = {}) =>
    http.get<SysUser[]>(`/master-data/users${qs(params)}`),
  createUser: (body: UserPayload) => http.post<SysUser>('/master-data/users', body),
  updateUser: (id: string, body: UserPayload) => http.patch<SysUser>(`/master-data/users/${id}`, body),
  enableUser: (id: string) => http.post<void>(`/master-data/users/${id}/enable`),
  disableUser: (id: string) => http.post<void>(`/master-data/users/${id}/disable`),
  removeUser: (id: string) => http.delete<{ ok: boolean; id: string }>(`/master-data/users/${id}`),
};

export const kingdeeAdminApi = {
  workOrders: (
    params: { query?: string; workshop?: string; status?: string; scope?: 'mes' | 'all'; page?: number; pageSize?: number } = {},
  ) => http.get<KingdeeWorkOrderList>(`/kingdee/work-orders${qs(params)}`),
  syncStatus: () => http.get<KingdeeSyncStatus>('/kingdee/sync-status'),
  syncRuns: (limit = 30) => http.get<KingdeeSyncRun[]>(`/kingdee/sync-runs${qs({ limit })}`),
  sync: () => http.post<KingdeeSyncRun>('/kingdee/sync'),
};