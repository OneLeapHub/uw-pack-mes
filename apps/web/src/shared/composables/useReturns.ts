import type { ReturnEligibleTask, ReturnOrderView } from '@/shared/api/returns';

/** 可退原任务下拉文案（品质 PC 发起退货） */
export function rtTaskLabel(t: ReturnEligibleTask): string {
  const wms = t.wmsRequired ? ' · 原物流已入WMS' : '';
  return `${t.taskNo} · ${t.ws} · ${t.product} · 可退 ${t.availableQty} 件${wms}`;
}

/** 退货单当前推进阶段 */
export function rtStage(r: ReturnOrderView): string {
  if (r.status === '已取消') return '已取消';
  if (r.status === '待确认') return '待仓储确认';
  if (!r.rework) return '待班组派返工';
  if (r.rework.status === 'cancelled') return '返工已取消 · 待重派';
  if (r.rework.status === 'completed') return '返工已完成';
  if (r.rework.status === 'in_progress') return '返工进行中';
  if (r.rework.status === 'pending_receive') return '返工待接收';
  return `返工${r.rework.statusLabel}`;
}

/** 退货单推进阶段胶囊色 */
export function rtStagePill(r: ReturnOrderView): string {
  if (r.status === '已取消') return 'p-gray';
  if (r.status === '待确认') return 'p-amber';
  if (!r.rework) return 'p-blue';
  if (r.rework.status === 'cancelled') return 'p-amber';
  if (r.rework.status === 'completed') return 'p-green';
  if (r.rework.status === 'in_progress') return 'p-purple';
  return 'p-blue';
}

/** 退货单列表原始单号/物流摘要 */
export function rtOriginLine(r: ReturnOrderView): string {
  const parts: string[] = [];
  if (r.originalLogNo) parts.push(`原物流 ${r.originalLogNo}（${r.originalWmsLabel || '—'}）`);
  if (r.defectCode) parts.push(r.defectCode);
  if (r.exception) parts.push(`异常 ${r.exception.no} ${r.exception.statusLabel}`);
  return parts.join(' · ');
}

/** 退货单流转详情（仓储确认/返工/异常） */
export function rtFlowLine(r: ReturnOrderView): string {
  const parts: string[] = [];
  if (r.status === '已确认') {
    parts.push(`确认 ${r.confirmedBy || '—'} ${r.confirmedAt || ''}`.trim());
    if (r.wmsOfflineRequired) {
      parts.push(`线下冲减 ${r.wmsOfflineResult || '—'} / ${r.wmsOfflineNote || '—'}`);
    }
  }
  if (r.rework) {
    parts.push(
      `返工 ${r.rework.no} · ${r.rework.assigneeName} · ${r.rework.statusLabel}` +
        (r.rework.completedAt ? ` ${r.rework.completedAt}` : r.rework.startedAt ? ` ${r.rework.startedAt}` : ''),
    );
  }
  return parts.join(' · ');
}