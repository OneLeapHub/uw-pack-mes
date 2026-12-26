import { computed, nextTick, ref, watch } from 'vue';
import {
  warehouseApi,
  type WarehouseBatch,
  type WarehouseLog,
  type WarehouseOverview,
  type WarehouseWmsState,
} from '@/shared/api/warehouse';
import { downloadXlsx } from '@/shared/utils/xlsx';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';

export type WhTab = 'confirm' | 'wms';
export type WhFilter = 'all' | 'pendingGen' | 'pendingEnter' | 'entered' | 'diff';
export type WhSheetKind =
  | ''
  | 'confirm'
  | 'reject'
  | 'void'
  | 'diff'
  | 'markEntered'
  | 'genBatch'
  | 'batchPick'
  | 'bulkEntered';

export const WH_REJECT_REASONS = ['数量与实物不符', '流向或仓库有误', '关联任务不符', '重复提交', '资料不清'];
export const WH_VOID_REASONS = ['数量填错', '流向填错', '重复确认', '其他录入错误'];
export const WH_DIFF_REASONS = ['WMS 仓名不一致', 'WMS 数量不一致', 'WMS 无对应仓库', '待线下补录'];

const STATUS_PILL: Record<string, string> = {
  '待确认': 'p-amber',
  '已确认': 'p-green',
  '已驳回': 'p-red',
  '已作废': 'p-gray',
  '已撤回': 'p-gray',
  '待生成': 'p-gray',
  '待录入': 'p-blue',
  '已录入': 'p-green',
  '差异': 'p-red',
};

export function whIconPath(k: string): string {
  const p: Record<string, string> = {
    confirm: '<rect x="4.5" y="4.5" width="15" height="15" rx="2.5"/><path d="M8.3 12.1l2.5 2.5 4.8-5.2"/>',
    enter: '<rect x="5" y="3.5" width="14" height="17" rx="2.2"/><path d="M8.5 8.3h7M8.5 12h7M8.5 15.7h4"/>',
    ledger: '<path d="M4 18.5h16"/><path d="M7.5 15V9M12 15V5.5M16.5 15v-7"/>',
    search: '<circle cx="11" cy="11" r="5.5"/><path d="M15.3 15.3L19 19"/>',
    empty: '<path d="M4.5 8.5l7.5-4 7.5 4v7l-7.5 4-7.5-4z"/><path d="M4.5 8.5l7.5 4 7.5-4M12 12.5v7"/>',
    check: '<path d="M5 12.6l4.3 4.2L19 7"/>',
  };
  return p[k] ?? '';
}

export function whDirCls(dir: string): string {
  if (dir === '退料') return 'return';
  if (dir === '移库') return 'move';
  if (dir === '成品入库' || dir === '完工入库') return 'done';
  return '';
}

export function whStatusPill(st: string): string {
  return STATUS_PILL[st] ?? 'p-gray';
}

export function useWarehouse() {
  const ov = ref<WarehouseOverview | null>(null);
  const loading = ref(true);
  const loadError = ref('');
  const busy = ref(false);
  const toastMsg = ref('');
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  const tab = ref<WhTab>('confirm');
  const filter = ref<WhFilter>('all');
  const queryDraft = ref('');
  const query = ref('');
  const enteredOpen = ref(false);
  const flowOpen = ref(false);
  const voidOpen = ref(false);
  const sel = ref<string[]>([]);
  const selectedBatchNo = ref('');

  const sheet = ref<WhSheetKind>('');
  const targetNo = ref('');
  const reason = ref('');
  const sheetErr = ref('');
  const batchFlash = ref(false);
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  function toast(msg: string): void {
    toastMsg.value = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastMsg.value = ''), 2800);
  }
  function errMsg(e: unknown): string {
    if (e instanceof Error && e.message) return e.message;
    return '操作失败，请稍后重试';
  }

  // ---------- 基础列表与统计 ----------
  // 展示顺序对齐 v0.5 原型：待确认新单在前；未入批待生成新单在前；
  // 已入批流水按批次分组、组内按进入顺序（批次行序）展示，确保批次内 WL-0001 在 WL-0002 之前。
  const logs = computed<WarehouseLog[]>(() => {
    const raw = ov.value?.logs ?? [];
    const byIdDesc = (a: WarehouseLog, b: WarehouseLog) =>
      Number(b.id) - Number(a.id) || b.no.localeCompare(a.no);
    const pending = raw.filter((d) => d.status === '待确认').slice().sort(byIdDesc);
    const rest = raw.filter((d) => d.status !== '待确认');
    const unbatched = rest.filter((d) => !d.batch).slice().sort(byIdDesc);
    const batched = rest.filter((d) => !!d.batch).slice().sort((a, b) => {
      if (a.batch === b.batch) return Number(a.id) - Number(b.id) || a.no.localeCompare(b.no);
      return String(b.batch).localeCompare(String(a.batch));
    });
    return [...pending, ...unbatched, ...batched];
  });
  const pendingLogs = computed(() => logs.value.filter((d) => d.status === '待确认'));
  const rejectedLogs = computed(() => logs.value.filter((d) => d.status === '已驳回'));
  const wmsLogs = computed(() => logs.value.filter((d) => d.status === '已确认'));
  const voidedLogs = computed(() => logs.value.filter((d) => d.status === '已作废'));
  const validBatches = computed<WarehouseBatch[]>(() => ov.value?.batches ?? []);
  const pendingBatches = computed(() => validBatches.value.filter((b) => b.pending > 0));

  function wmsCounts(list: WarehouseLog[]) {
    return {
      all: list.length,
      pendingGen: list.filter((d) => d.wms === '待生成').length,
      pendingEnter: list.filter((d) => d.wms === '待录入').length,
      entered: list.filter((d) => d.wms === '已录入').length,
      diff: list.filter((d) => d.wms === '差异').length,
    };
  }
  const allCounts = computed(() => wmsCounts(wmsLogs.value));
  const globalPendingEnter = computed(() => wmsLogs.value.filter((d) => d.wms === '待录入').length);

  const activeBatch = computed<WarehouseBatch | null>(() => {
    const valid = validBatches.value;
    if (!valid.length) return null;
    if (selectedBatchNo.value) {
      const picked = valid.find((b) => b.no === selectedBatchNo.value);
      if (picked) return picked;
    }
    const curNo = ov.value?.currentBatchNo ?? '';
    const cur = valid.find((b) => b.no === curNo && b.total > 0);
    if (cur) return cur;
    return valid[0] ?? null;
  });

  const scopeRows = computed<WarehouseLog[]>(() => {
    const b = activeBatch.value;
    if (!b) return wmsLogs.value;
    return wmsLogs.value.filter((d) => !d.batch || d.batch === b.no);
  });
  const scopeCounts = computed(() => wmsCounts(scopeRows.value));
  const pendingGenRows = computed(() => scopeRows.value.filter((d) => d.wms === '待生成'));
  /** 生成录入表弹层列出全部待生成（与原型一致，不按当前批次范围截断） */
  const allPendingGen = computed(() => wmsLogs.value.filter((d) => d.wms === '待生成'));
  const pendingInBatch = computed<WarehouseLog[]>(() => {
    const b = activeBatch.value;
    if (!b) return [];
    return wmsLogs.value.filter((d) => d.status === '已确认' && d.batch === b.no && d.wms === '待录入');
  });

  const filteredRows = computed<WarehouseLog[]>(() => {
    const q = query.value.trim().toLowerCase();
    const f = filter.value;
    const arr = scopeRows.value.filter((d) => {
      const st = d.wms;
      if (f === 'pendingGen' && st !== '待生成') return false;
      if (f === 'pendingEnter' && st !== '待录入') return false;
      if (f === 'entered' && st !== '已录入') return false;
      if (f === 'diff' && st !== '差异') return false;
      if (!q) return true;
      const hay = [
        d.no,
        d.dir,
        d.productName,
        d.from,
        d.to,
        d.task || '',
        d.owner,
        d.batch || '',
        d.wmsNote || '',
        d.note || '',
        st,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
    const pri: Record<string, number> = { '待录入': 0, '差异': 1, '待生成': 2, '已录入': 3 };
    return arr
      .map((d, i) => ({ d, i }))
      .sort((a, b) => (pri[a.d.wms] - pri[b.d.wms]) || a.i - b.i)
      .map((x) => x.d);
  });

  const visiblePending = computed<WarehouseLog[]>(() => {
    const b = activeBatch.value;
    if (!b) return [];
    return filteredRows.value.filter((d) => d.wms === '待录入' && d.batch === b.no);
  });
  const selCandidates = computed<WarehouseLog[]>(() => {
    const b = activeBatch.value;
    if (!b) return [];
    return filteredRows.value.filter((d) => d.wms === '待录入' && d.batch === b.no);
  });
  const activeSel = computed<WarehouseLog[]>(() => {
    const candidates = selCandidates.value;
    const set = new Set(sel.value);
    return candidates.filter((d) => set.has(d.no));
  });
  const selN = computed(() => activeSel.value.length);
  // 搜索/筛选/切换批次收窄可见范围时，自动剔除被隐藏的已选项（与原型同步口径）
  watch(
    () => selCandidates.value.map((d) => d.no).join('|'),
    () => {
      const valid = new Set(selCandidates.value.map((d) => d.no));
      const next = sel.value.filter((no) => valid.has(no));
      if (next.length !== sel.value.length) sel.value = next;
    },
    { flush: 'sync' },
  );
  const otherPending = computed(() =>
    Math.max(0, globalPendingEnter.value - pendingInBatch.value.length),
  );
  const isAllNoQuery = computed(() => filter.value === 'all' && !query.value);
  const enteredRows = computed(() => filteredRows.value.filter((d) => d.wms === '已录入'));
  const activeRows = computed(() => filteredRows.value.filter((d) => d.wms !== '已录入'));
  const collapseEntered = computed(() => isAllNoQuery.value && enteredRows.value.length > 0);
  const narrowed = computed(() => visiblePending.value.length < pendingInBatch.value.length);
  const hasFilter = computed(() => filter.value !== 'all' || !!query.value);
  const dailyExport = computed(
    () =>
      ov.value?.dailyExport ?? {
        has: false,
        dirty: false,
        at: '',
        by: '',
        count: 0,
        batches: 0,
        filename: '',
      },
  );
  const masterCount = computed(() => ov.value?.masterCount ?? 0);
  const flows = computed(() => ov.value?.flows ?? []);

  function canSelect(d: WarehouseLog): boolean {
    const b = activeBatch.value;
    return d.wms === '待录入' && !!b && d.batch === b.no;
  }
  function isChecked(no: string): boolean {
    return sel.value.includes(no);
  }

  // ---------- 加载 / 刷新 ----------
  function normalizeAfterOverview(): void {
    if (!ov.value) return;
    if (selectedBatchNo.value && !validBatches.value.some((b) => b.no === selectedBatchNo.value)) {
      selectedBatchNo.value = '';
    }
    const valid = new Set(selCandidates.value.map((d) => d.no));
    const next = sel.value.filter((no) => valid.has(no));
    if (next.length !== sel.value.length) sel.value = next;
  }

  async function load(): Promise<void> {
    loading.value = true;
    loadError.value = '';
    try {
      ov.value = await warehouseApi.overview();
      normalizeAfterOverview();
    } catch (e) {
      loadError.value = errMsg(e);
    } finally {
      loading.value = false;
    }
  }

  function isPollPaused(): boolean {
    return loading.value || busy.value || !!sheet.value;
  }

  async function silentRefresh(): Promise<boolean> {
    if (isPollPaused()) return true;
    try {
      const data = await warehouseApi.overview();
      if (isPollPaused()) return true;
      ov.value = data;
      normalizeAfterOverview();
      if (loadError.value) loadError.value = '';
      return true;
    } catch {
      return false;
    }
  }

  useAutoRefresh(silentRefresh, { isPaused: isPollPaused });

  // ---------- 页签 / 筛选 / 批次 ----------
  function pruneSelection(): void {
    const valid = new Set(selCandidates.value.map((d) => d.no));
    sel.value = sel.value.filter((no) => valid.has(no));
  }

  function flashBatchCard(): void {
    batchFlash.value = true;
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (batchFlash.value = false), 1600);
  }

  function focusBatch(): void {
    void nextTick(() => {
      requestAnimationFrame(() => {
        const body = document.querySelector('.h5 .w-body') as HTMLElement | null;
        const card = document.querySelector('.h5 .wh-batch-card') as HTMLElement | null;
        if (body && card) {
          const top = body.scrollTop + card.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
          if (typeof body.scrollTo === 'function') body.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
          else body.scrollTop = Math.max(0, top);
        }
        flashBatchCard();
      });
    });
  }

  function setTab(t: WhTab): void {
    tab.value = t === 'wms' ? 'wms' : 'confirm';
    sheet.value = '';
    targetNo.value = '';
    reason.value = '';
    sel.value = [];
    enteredOpen.value = false;
    flowOpen.value = false;
    voidOpen.value = false;
    sheetErr.value = '';
  }

  function toggleExtra(kind: 'flow' | 'void'): void {
    if (kind === 'flow') flowOpen.value = !flowOpen.value;
    else if (kind === 'void') voidOpen.value = !voidOpen.value;
  }

  function setFilter(f: WhFilter): void {
    const next: WhFilter[] = ['all', 'pendingGen', 'pendingEnter', 'entered', 'diff'];
    filter.value = next.includes(f) ? f : 'all';
    const draft = queryDraft.value.trim();
    if (draft !== query.value) query.value = draft;
  }
  function searchGo(): void {
    query.value = queryDraft.value.trim();
    queryDraft.value = query.value;
    enteredOpen.value = false;
  }
  function clearQuery(): void {
    query.value = '';
    queryDraft.value = '';
    enteredOpen.value = false;
  }
  function resetFilter(): void {
    filter.value = 'all';
    query.value = '';
    queryDraft.value = '';
    enteredOpen.value = false;
  }
  function toggleEnteredOpen(): void {
    enteredOpen.value = !enteredOpen.value;
  }

  function pickBatch(no: string): void {
    const b = validBatches.value.find((x) => x.no === no);
    if (!b) {
      toast('批次不存在或已无有效明细');
      return;
    }
    selectedBatchNo.value = no;
    sheet.value = '';
    targetNo.value = '';
    reason.value = '';
    sheetErr.value = '';
    filter.value = 'all';
    query.value = '';
    queryDraft.value = '';
    enteredOpen.value = false;
    sel.value = [];
    toast('已切换当前批次 ' + no);
    void nextTick(() => {
      const body = document.querySelector('.h5 .w-body');
      if (body) body.scrollTop = 0;
      flashBatchCard();
    });
  }

  function goWmsTodo(): void {
    const pb = pendingBatches.value;
    let picked = '';
    if (pb.length) {
      const cur = activeBatch.value;
      const target = pb.find((b) => cur && b.no === cur.no) || pb[0];
      selectedBatchNo.value = target.no;
      picked = target.no;
    }
    tab.value = 'wms';
    sheet.value = '';
    targetNo.value = '';
    reason.value = '';
    enteredOpen.value = false;
    flowOpen.value = false;
    voidOpen.value = false;
    sheetErr.value = '';
    sel.value = [];
    query.value = '';
    queryDraft.value = '';
    const genCnt = wmsLogs.value.filter((d) => d.wms === '待生成').length;
    const targetPend = picked ? (validBatches.value.find((b) => b.no === picked)?.pending ?? 0) : 0;
    if (targetPend > 0) filter.value = 'pendingEnter';
    else if (genCnt > 0) filter.value = 'pendingGen';
    else filter.value = 'all';
    void nextTick(() => {
      const body = document.querySelector('.h5 .w-body');
      if (body) body.scrollTop = 0;
      flashBatchCard();
    });
    if (picked) {
      toast(
        pb.length > 1
          ? `已定位到批次 ${picked}（共 ${pb.length} 个批次有待录入）`
          : `已切到批次 ${picked} 的待录入流水`,
      );
    }
  }

  // ---------- 多选 ----------
  function toggleSel(no: string, on: boolean): void {
    const allowed = selCandidates.value.some((d) => d.no === no);
    if (!allowed) return;
    const set = new Set(sel.value);
    if (on) set.add(no);
    else set.delete(no);
    sel.value = Array.from(set);
  }
  function selectAllPending(): void {
    const rows = selCandidates.value;
    if (!rows.length) return;
    const cur = activeSel.value;
    if (cur.length === rows.length) sel.value = [];
    else sel.value = rows.map((d) => d.no);
  }

  // ---------- 弹层 ----------
  const sheetLog = computed<WarehouseLog | null>(() =>
    targetNo.value ? (logs.value.find((x) => x.no === targetNo.value) ?? null) : null,
  );
  const sheetBulkRows = computed(() => activeSel.value);

  function openSheet(kind: WhSheetKind, no = ''): void {
    const d = no ? (logs.value.find((x) => x.no === no) ?? null) : null;
    if (['confirm', 'reject'].includes(kind) && (!d || d.status !== '待确认')) {
      toast('该单不在待确认状态');
      return;
    }
    if (['void', 'diff', 'markEntered'].includes(kind)) {
      if (!d || d.status !== '已确认') {
        toast('该流水不在已确认状态');
        return;
      }
      if (kind === 'void' && d.wms === '已录入') {
        toast('已录入 WMS，不能作废；请线下处理');
        return;
      }
      if (kind === 'diff' && d.wms === '已录入') {
        toast('已录入，不可改');
        return;
      }
      if (kind === 'diff' && d.wms === '待生成') {
        toast('先生成录入表，再标差异');
        return;
      }
      if (kind === 'markEntered' && (d.wms === '已录入' || d.wms === '待生成')) {
        toast(d.wms === '待生成' ? '先生成录入表，再标已录入' : '已录入，不可改');
        return;
      }
    }
    if (kind === 'genBatch') {
      const n = allPendingGen.value.length;
      if (!n) {
        toast('没有待生成录入表的新单');
        return;
      }
    }
    if (kind === 'batchPick') {
      if (validBatches.value.length < 2) {
        toast('当前只有一个有效批次，无需切换');
        return;
      }
    }
    if (kind === 'bulkEntered') {
      if (!activeSel.value.length) {
        toast('请先勾选本批待录入流水');
        return;
      }
    }
    sheet.value = kind;
    targetNo.value = no || '';
    reason.value = kind === 'diff' && d ? d.wmsNote || '' : '';
    sheetErr.value = '';
  }

  function closeSheet(): void {
    if (busy.value) return;
    sheet.value = '';
    targetNo.value = '';
    reason.value = '';
    sheetErr.value = '';
  }

  function setReason(v: string): void {
    reason.value = String(v ?? '');
    sheetErr.value = '';
  }

  function sheetError(msg: string): void {
    sheetErr.value = msg;
    toast(msg);
    void nextTick(() => {
      const el = document.getElementById('whReason') as HTMLTextAreaElement | null;
      if (el) el.focus();
    });
  }

  function applyOverview(res: WarehouseOverview): void {
    ov.value = res;
    if (selectedBatchNo.value && !res.batches.some((b) => b.no === selectedBatchNo.value)) {
      selectedBatchNo.value = '';
    }
    pruneSelection();
  }

  async function submitSheet(): Promise<void> {
    const kind = sheet.value;
    const no = targetNo.value;
    const d = no ? (logs.value.find((x) => x.no === no) ?? null) : null;
    if (!kind) return;
    if (busy.value) return;

    if (kind === 'batchPick') {
      closeSheet();
      return;
    }
    if (kind === 'genBatch') {
      busy.value = true;
      try {
        const res = await warehouseApi.generateBatch();
        const newBatch = res.batches.find((b) => b.no === res.currentBatchNo);
        const token = newBatch?.total ?? 0;
        sheet.value = '';
        targetNo.value = '';
        reason.value = '';
        sheetErr.value = '';
        selectedBatchNo.value = '';
        filter.value = 'all';
        query.value = '';
        queryDraft.value = '';
        enteredOpen.value = false;
        sel.value = [];
        applyOverview(res);
        toast(`已生成录入表 ${res.currentBatchNo}，共 ${token} 条，待仓储录入`);
        focusBatch();
      } catch (e) {
        sheetError(errMsg(e));
      } finally {
        busy.value = false;
      }
      return;
    }
    if (kind === 'confirm' && d) {
      busy.value = true;
      try {
        const res = await warehouseApi.confirm(d.id);
        sheet.value = '';
        targetNo.value = '';
        reason.value = '';
        sheetErr.value = '';
        applyOverview(res);
        toast(`已确认记录 ${d.no}：出入库已在提交时生效，本次仅记录确认人/时间`);
      } catch (e) {
        sheetError(errMsg(e));
      } finally {
        busy.value = false;
      }
      return;
    }
    if (kind === 'markEntered' && d) {
      busy.value = true;
      try {
        const res = await warehouseApi.markEntered(d.id);
        sheet.value = '';
        targetNo.value = '';
        reason.value = '';
        sheetErr.value = '';
        applyOverview(res);
        toast(`${d.no} 已标记为已录入`);
      } catch (e) {
        sheetError(errMsg(e));
      } finally {
        busy.value = false;
      }
      return;
    }
    if (kind === 'reject' && d) {
      const raw = reason.value;
      if (!raw.trim()) {
        sheetError('请填写驳回原因');
        return;
      }
      busy.value = true;
      try {
        const res = await warehouseApi.reject(d.id, raw);
        sheet.value = '';
        targetNo.value = '';
        reason.value = '';
        sheetErr.value = '';
        applyOverview(res);
        toast(`已驳回 ${d.no}，已从有效出入库剔除，退回发起人改数重提`);
      } catch (e) {
        sheetError(errMsg(e));
      } finally {
        busy.value = false;
      }
      return;
    }
    if (kind === 'void' && d) {
      const raw = reason.value;
      if (!raw.trim()) {
        sheetError('请填写作废原因');
        return;
      }
      busy.value = true;
      try {
        const res = await warehouseApi.voidLog(d.id, raw);
        sheet.value = '';
        targetNo.value = '';
        reason.value = '';
        sheetErr.value = '';
        applyOverview(res);
        toast(`${d.no} 已作废，退出有效出入库统计与 WMS 录入表`);
      } catch (e) {
        sheetError(errMsg(e));
      } finally {
        busy.value = false;
      }
      return;
    }
    if (kind === 'diff' && d) {
      const raw = reason.value;
      if (!raw.trim()) {
        sheetError('标差异必须写说明');
        return;
      }
      busy.value = true;
      try {
        const res = await warehouseApi.difference(d.id, raw);
        sheet.value = '';
        targetNo.value = '';
        reason.value = '';
        sheetErr.value = '';
        applyOverview(res);
        toast(`${d.no} 已标记为差异`);
      } catch (e) {
        sheetError(errMsg(e));
      } finally {
        busy.value = false;
      }
      return;
    }
    if (kind === 'bulkEntered') {
      const rows = activeSel.value.slice();
      if (!rows.length) {
        sheetError('请先勾选本批待录入流水');
        return;
      }
      busy.value = true;
      try {
        const res = await warehouseApi.markEnteredBulk(rows.map((x) => x.id));
        sheet.value = '';
        targetNo.value = '';
        reason.value = '';
        sheetErr.value = '';
        sel.value = [];
        applyOverview(res);
        toast(`已批量标记 ${rows.length} 条为已录入`);
      } catch (e) {
        sheetError(errMsg(e));
      } finally {
        busy.value = false;
      }
      return;
    }
    closeSheet();
  }

  // ---------- 导出 ----------
  async function exportXlsx(type: 'daily' | 'history'): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    try {
      const res = await warehouseApi.exportXlsx(type);
      downloadXlsx(res.fileName, res.sheets);
      applyOverview(res.overview);
      if (type === 'daily') {
        toast(
          `已导出当日 .xlsx：${res.sheetCount} 个 Sheet，合并 ${res.batchCount} 个批次共 ${res.sourceRows} 行；导出人 ${res.exportedBy} ${res.exportedAt}`,
        );
      } else {
        toast(`已导出历史总表：${res.sheetCount} 个 Sheet，共 ${res.sheetRows} 行`);
      }
    } catch (e) {
      toast(errMsg(e));
    } finally {
      busy.value = false;
    }
  }

  return {
    ov,
    loading,
    loadError,
    busy,
    toastMsg,
    toast,
    tab,
    filter,
    queryDraft,
    query,
    enteredOpen,
    flowOpen,
    voidOpen,
    sel,
    selectedBatchNo,
    sheet,
    targetNo,
    reason,
    sheetErr,
    batchFlash,
    logs,
    pendingLogs,
    rejectedLogs,
    wmsLogs,
    voidedLogs,
    validBatches,
    pendingBatches,
    allCounts,
    globalPendingEnter,
    activeBatch,
    scopeRows,
    scopeCounts,
    pendingGenRows,
    allPendingGen,
    pendingInBatch,
    filteredRows,
    visiblePending,
    selCandidates,
    activeSel,
    selN,
    otherPending,
    isAllNoQuery,
    enteredRows,
    activeRows,
    collapseEntered,
    narrowed,
    hasFilter,
    dailyExport,
    masterCount,
    flows,
    sheetLog,
    sheetBulkRows,
    canSelect,
    isChecked,
    load,
    setTab,
    toggleExtra,
    setFilter,
    searchGo,
    clearQuery,
    resetFilter,
    toggleEnteredOpen,
    pickBatch,
    goWmsTodo,
    toggleSel,
    selectAllPending,
    openSheet,
    closeSheet,
    setReason,
    submitSheet,
    exportXlsx,
    whIconPath,
    whDirCls,
    whStatusPill,
  };
}

export type WarehouseComposable = ReturnType<typeof useWarehouse>;
export type { WarehouseLog, WarehouseBatch, WarehouseOverview, WarehouseWmsState };