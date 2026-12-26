import { http } from './http';

export type WarehouseWmsState = '待生成' | '待录入' | '已录入' | '差异';
export type WarehouseBatchExportState = 'not_exported' | 'current' | 'expired' | 'dirty';

export interface WarehouseLog {
  id: string;
  no: string;
  direction: string;
  dir: string;
  product: string;
  productName: string;
  from: string;
  to: string;
  fromCode: string;
  toCode: string;
  qty: number;
  task: string;
  orderNo: string;
  ws: string;
  taskShort: string;
  taskFull: string;
  owner: string;
  status: string;
  statusCode: string;
  createdAt: string;
  submittedAt: string;
  confirmBy: string;
  confirmAt: string;
  rejectReason: string;
  rejectedBy: string;
  rejectedAt: string;
  voidReason: string;
  voidBy: string;
  voidAt: string;
  wms: WarehouseWmsState;
  wmsStatus: string;
  wmsNote: string;
  batch: string;
  batchId: string | null;
  batchDate: string;
  batchBizDate: string;
  note: string;
  workshopCode: string;
}

export interface WarehouseBatch {
  id: string;
  no: string;
  date: string;
  bizDate: string;
  createdAt: string;
  createdBy: string;
  status: 'pending_entry' | 'entered' | 'difference';
  statusLabel: '待录入' | '已录入' | '差异';
  total: number;
  entered: number;
  diff: number;
  pending: number;
  isCurrent: boolean;
  exportState: WarehouseBatchExportState;
  exportedAt: string;
}

export interface WarehouseFlow {
  code: string;
  name: string;
  type: string;
  in: number;
  out: number;
  net: number;
}

export interface WarehouseDailyExport {
  has: boolean;
  dirty: boolean;
  at: string;
  by: string;
  count: number;
  batches: number;
  filename: string;
}

export interface WarehouseOverview {
  user: { id: string; name: string; employeeNo: string; roleCode: string };
  date: string;
  bizDate: string;
  now: string;
  logs: WarehouseLog[];
  batches: WarehouseBatch[];
  currentBatchNo: string;
  nextBatchNo: string;
  dailyExport: WarehouseDailyExport;
  dailyRowsCount: number;
  masterCount: number;
  flows: WarehouseFlow[];
}

export interface WarehouseSheet {
  name: string;
  head: string[];
  rows: (string | number)[][];
}

export interface WarehouseExportResult {
  exportType: 'daily' | 'history';
  fileName: string;
  sheets: WarehouseSheet[];
  sheetCount: number;
  sourceRows: number;
  sheetRows: number;
  batchCount: number;
  exportedAt: string;
  exportedBy: string;
  overview: WarehouseOverview;
}

export const warehouseApi = {
  overview: () => http.get<WarehouseOverview>('/warehouse/overview'),
  confirm: (id: string) => http.post<WarehouseOverview>(`/warehouse/logistics/${id}/confirm`),
  reject: (id: string, reason: string) =>
    http.post<WarehouseOverview>(`/warehouse/logistics/${id}/reject`, { reason }),
  voidLog: (id: string, reason: string) =>
    http.post<WarehouseOverview>(`/warehouse/logistics/${id}/void`, { reason }),
  difference: (id: string, reason: string) =>
    http.post<WarehouseOverview>(`/warehouse/logistics/${id}/difference`, { reason }),
  markEntered: (id: string) =>
    http.post<WarehouseOverview>(`/warehouse/logistics/${id}/mark-entered`),
  markEnteredBulk: (ids: string[]) =>
    http.post<WarehouseOverview>('/warehouse/logistics/mark-entered-bulk', { ids }),
  generateBatch: () => http.post<WarehouseOverview>('/warehouse/batches/generate'),
  exportXlsx: (exportType: 'daily' | 'history') =>
    http.post<WarehouseExportResult>('/warehouse/exports', { exportType }),
};