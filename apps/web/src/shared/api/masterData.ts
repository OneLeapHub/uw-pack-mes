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
};