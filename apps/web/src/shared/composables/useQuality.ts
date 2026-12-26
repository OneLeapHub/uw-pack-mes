import type { QualityAttempt, QualityDefect, QualityInspection, QualityTask } from '@/shared/api/quality';

export const QC_DISPOSALS = ['调机整改', '停线整改', '返工重做', '更换首样', '其他'];
export const QC_REWORK_DESTS = ['返修区', '超焊返修工位', '板包返修工位'];
export const QC_WS_LIST = ['超焊', '板包'];

const QC_ICON_PATHS: Record<string, string> = {
  todo: '<rect x="5" y="4" width="14" height="16" rx="2.5"/><path d="M8.6 9h6.8M8.6 12.3h6.8M8.6 15.6h4.2"/>',
  inspect: '<circle cx="10.7" cy="10.7" r="5.6"/><path d="M15 15l4 4"/><path d="M8.5 10.8l1.7 1.7 3-3.1"/>',
  records: '<path d="M5 4.5h14v15H5z"/><path d="M8.3 8.8h7.4M8.3 12.2h7.4M8.3 15.6h4.4"/>',
  search: '<circle cx="11" cy="11" r="5.5"/><path d="M15.3 15.3L19 19"/>',
  empty: '<path d="M4.5 8.5l7.5-4 7.5 4v7l-7.5 4-7.5-4z"/><path d="M4.5 8.5l7.5 4 7.5-4M12 12.5v7"/>',
};

export function qcIconSvg(kind: string): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${QC_ICON_PATHS[kind] ?? ''}</svg>`;
}

export function qcWaitText(mins: number): string {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  if (m <= 0) return '刚刚';
  if (m < 60) return `${m} 分`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

export function qcProcLabel(x: { process?: string; smallProc?: string } | null | undefined): string {
  const p = x && x.process ? String(x.process) : '—';
  const sp = x && x.smallProc ? String(x.smallProc).trim() : '';
  return sp ? `${p} / ${sp}` : p;
}

export function qcTaskMeta(x: { ws?: string; process?: string; smallProc?: string; order?: string } | null | undefined): string {
  if (!x) return '任务信息缺失';
  return `${x.ws || '—'} · ${qcProcLabel(x)} · 工单 ${x.order || '—'}`;
}

export function qcDefaultBatch(task: QualityTask | null | undefined, date: string): string {
  return `${((task && (task.order || task.schedule || task.id)) || '任务')}-${date}`;
}

export function qcInsStatus(i: QualityInspection | null | undefined): '首检合格' | '复检合格' | '待复检' {
  if (!i) return '首检合格';
  const attempts = i.attempts ?? [];
  if (!attempts.length) return i.status || '首检合格';
  const last = attempts[attempts.length - 1];
  if (last.result !== '合格') return '待复检';
  return attempts.length > 1 ? '复检合格' : '首检合格';
}

export function qcInsPillCls(i: QualityInspection): 'done' | 'repair' | 'danger' {
  const st = qcInsStatus(i);
  return st === '首检合格' ? 'done' : st === '复检合格' ? 'repair' : 'danger';
}

export function qcInsLast(i: QualityInspection | null | undefined): QualityAttempt | null {
  const attempts = i?.attempts ?? [];
  return attempts.length ? attempts[attempts.length - 1] : null;
}

export function qcDefectStatusCls(status: string): string {
  if (status === '已判返修') return 'repair';
  if (status === '已判报废') return 'scrap';
  if (status === '已退回') return 'returned';
  return 'done';
}

export function qcDefectPillCls(status: string): string {
  if (status === '已判返修') return 'repair';
  if (status === '已判报废' || status === '已退回') return 'danger';
  if (status === '待品质接收') return 'amber';
  return 'muted';
}

export function qcMatchQuery(hay: Array<string | number | null | undefined>, q: string): boolean {
  const keys = String(q || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!keys.length) return true;
  const text = hay
    .map((x) => (x == null ? '' : String(x)))
    .join(' ')
    .toLowerCase();
  return keys.every((k) => text.includes(k));
}

export function qcDefectQtyText(d: QualityDefect): string {
  const ck = d.checkQty != null ? d.checkQty : d.qty;
  return d.received && d.checkQty != null
    ? `核对 ${ck} 件 / 上报 ${d.qty} 件${d.checkQty !== d.qty ? '（差异已说明）' : '（一致）'}`
    : `上报 ${d.qty} 件`;
}