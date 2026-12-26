<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import PcShell from '../components/PcShell.vue';
import { statsApi, type StatsAttendance, type StatsOverview, type StatsReport, type StatsReportLedgerRow } from '@/shared/api/stats';
import { downloadXlsx, safeFileName, safeSheetName, type XlsxSheet } from '@/shared/utils/xlsx';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';

type TabKey = 'work' | 'review' | 'report' | 'attendance' | 'ledgers';
type ReviewFilter = 'leader' | 'pending' | 'reviewed' | 'all';
type RiskFilter = 'all' | 'attention' | 'missing' | 'mismatch' | 'abnormal' | 'photo' | 'normal';
type ModalState =
  | { kind: 'return'; reportId: string; reportNo: string; reason: string; err: string }
  | { kind: 'change'; reportId: string; reportNo: string; to: string; reason: string; err: string }
  | { kind: 'batch'; ids: string[]; count: number; err: string };

interface LedgerCol {
  key: string;
  label: string;
  num?: number;
}
interface LedgerDef {
  k: string;
  title: string;
  sub: string;
  empty: string;
  minw: number;
  cols: LedgerCol[];
}
interface HistoryAttnRow {
  date: string;
  ws: string;
  name: string;
  no: string;
  role: string;
  status: string;
  start: string;
  end: string;
  rest: number;
  effH: number;
  taskH: number;
  segs: string;
  brks: string;
}

const TABS: { k: TabKey; n: string }[] = [
  { k: 'work', n: '工作台' },
  { k: 'review', n: '报工复核' },
  { k: 'report', n: '报工台账' },
  { k: 'attendance', n: '车间考勤' },
  { k: 'ledgers', n: '台账中心' },
];
const WS_LIST = ['超焊', '板包'];

const ov = ref<StatsOverview | null>(null);
const loading = ref(true);
const loadError = ref('');
const busy = ref(false);
const activeTab = ref<TabKey>('work');
const statQuery = ref('');
const searchDraft = ref('');

const toastMsg = ref('');
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string): void {
  toastMsg.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastMsg.value = ''), 2800);
}
function errMsg(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return '操作失败，请稍后重试';
}
function clampPage(page: number, total: number, size: number): number {
  const pages = Math.max(1, Math.ceil(Number(total || 0) / (Number(size) || 10)));
  return Math.min(Math.max(1, Number(page) || 1), pages);
}
function plain(v: unknown): string {
  return String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').toLowerCase();
}
function cell(row: unknown, key: string): string | number {
  const v = (row as Record<string, unknown>)[key];
  return v == null || v === '' ? '—' : (v as string | number);
}
function cellText(row: unknown, key: string): string {
  return String(cell(row, key));
}
function valOf(e: Event): string {
  return (e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
}
function statusPillClass(st: string): string {
  const map: Record<string, string> = {
    待接收: 'p-amber',
    进行中: 'p-blue',
    待总报: 'p-amber',
    已完成: 'p-green',
    已撤回: 'p-gray',
    已取消: 'p-gray',
    草稿: 'p-gray',
    已接收: 'p-blue',
    已退回: 'p-red',
    已退回待改: 'p-red',
    执行中: 'p-teal',
    待班组长确认: 'p-amber',
    待统计复核: 'p-purple',
    已复核: 'p-teal',
    已确认: 'p-green',
    已驳回: 'p-red',
    已作废: 'p-gray',
    待确认: 'p-amber',
    未上班: 'p-gray',
    上班中: 'p-blue',
    休息中: 'p-amber',
    已下班: 'p-gray',
    待生成: 'p-gray',
    待录入: 'p-blue',
    已录入: 'p-green',
    差异: 'p-red',
    未关闭: 'p-red',
    已关闭: 'p-gray',
    待复检: 'p-amber',
    首检合格: 'p-green',
    复检合格: 'p-green',
    待判定: 'p-amber',
    已判定: 'p-green',
    待接收排产: 'p-amber',
  };
  return map[st] || 'p-gray';
}
function taskQty(taskId: string): string | number {
  const t = ov.value?.tasks.find((x) => x.id === taskId);
  return t ? t.qty : '—';
}

const roleName = computed(() => (ov.value ? `统计员 · ${ov.value.user.name}` : '统计员'));
const shortDate = computed(() => (ov.value ? ov.value.date.slice(5) : ''));
const reports = computed<StatsReport[]>(() => ov.value?.reports ?? []);
const metrics = computed(
  () =>
    ov.value?.metrics ?? {
      pending: 0,
      pendingLeader: 0,
      reviewed: 0,
      reported: 0,
      qualified: 0,
      reviewedQualified: 0,
      unreviewedQualified: 0,
      unreviewedReports: 0,
      defects: 0,
      openEx: 0,
      openTasks: 0,
      todo: 0,
      pendingAll: 0,
    },
);

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    ov.value = await statsApi.overview();
    if (!rlDate.value && ov.value) rlDate.value = ov.value.date;
  } catch (e) {
    loadError.value = errMsg(e);
  } finally {
    loading.value = false;
  }
}

function resetSearch(): void {
  statQuery.value = '';
  searchDraft.value = '';
}
function applySearch(): void {
  statQuery.value = searchDraft.value.trim();
  resetPagesForTab();
}
function clearSearch(): void {
  searchDraft.value = '';
  statQuery.value = '';
  resetPagesForTab();
}

// ================= 模态框 =================
const modal = ref<ModalState | null>(null);
function closeModal(): void {
  modal.value = null;
}
function changePreview(): { valid: boolean; n: number | null; diff: number | null; low: boolean; floor: number; report: StatsReport | null } {
  const m = modal.value;
  if (!m || m.kind !== 'change') return { valid: false, n: null, diff: null, low: false, floor: 0, report: null };
  const r = reports.value.find((x) => x.id === m.reportId) ?? null;
  if (!r) return { valid: false, n: null, diff: null, low: false, floor: 0, report: null };
  const raw = String(m.to ?? '').trim();
  const n = Number(raw);
  const valid = raw !== '' && Number.isInteger(n) && n >= 0;
  return { valid, n: valid ? n : null, diff: valid ? n - r.total : null, low: valid && n < r.floor, floor: r.floor, report: r };
}
const changeModal = computed(() => (modal.value?.kind === 'change' ? modal.value : null));
const returnModal = computed(() => (modal.value?.kind === 'return' ? modal.value : null));
const batchModal = computed(() => (modal.value?.kind === 'batch' ? modal.value : null));
const changeInfo = computed(() => changePreview());
const changeReport = computed(() => changeInfo.value.report);
function onChangeTo(e: Event): void {
  if (changeModal.value) changeModal.value.to = valOf(e);
}
function onChangeReason(e: Event): void {
  if (changeModal.value) changeModal.value.reason = valOf(e);
}
function onReturnReason(e: Event): void {
  if (returnModal.value) returnModal.value.reason = valOf(e);
}
function setReviewRiskFromEvent(e: Event): void {
  reviewRisk.value = valOf(e) as RiskFilter;
}
function setRlSizeFromEvent(e: Event): void {
  const n = Number(valOf(e));
  if ([10, 20, 50].includes(n)) {
    rlSize.value = n;
    rlPage.value = 1;
  }
}
function setInlineQtyFromEvent(r: StatsReport, e: Event): void {
  inlineQty.value[r.no] = valOf(e);
}
function setInlineReasonFromEvent(r: StatsReport, e: Event): void {
  inlineReason.value[r.no] = valOf(e);
}
function openChangeModal(r: StatsReport): void {
  if (r.status !== 'reviewed' && r.status !== 'pending_stats_review') {
    toast('只有待统计复核或已复核的报工单可以直接改数');
    return;
  }
  modal.value = { kind: 'change', reportId: r.id, reportNo: r.no, to: String(r.total), reason: '', err: '' };
}
function quickReason(txt: string): void {
  if (modal.value && modal.value.kind === 'change') modal.value.reason = txt;
}
async function submitChange(): Promise<void> {
  const m = modal.value;
  if (!m || m.kind !== 'change' || busy.value) return;
  const r = reports.value.find((x) => x.id === m.reportId);
  if (!r) {
    toast('原报工单不存在');
    closeModal();
    return;
  }
  const raw = String(m.to).trim();
  const to = raw === '' ? NaN : Number(raw);
  if (!Number.isInteger(to) || to < 0) {
    m.err = '改后总报必须为非负整数';
    toast('改后总报必须为非负整数');
    return;
  }
  if (to === r.total) {
    m.err = '改后总报与原值相同，无需改数';
    toast('改后总报与原值相同，无需改数');
    return;
  }
  if (to < r.floor) {
    m.err = `改后总报不能低于下限 ${r.floor} 件（已报次品含退回暂扣 ${r.defect + r.defectHold} 件${
      r.occupied > 0 ? ` + 已完工交接占用 ${r.occupied} 件` : ''
    }）`;
    toast(m.err);
    return;
  }
  const reason = String(m.reason || '').trim();
  if (!reason) {
    m.err = '改数必须填写原因';
    toast('改数必须填写原因');
    return;
  }
  busy.value = true;
  m.err = '';
  const from = r.total;
  try {
    ov.value = await statsApi.editReport(r.id, to, reason);
    closeModal();
    toast(`已直接改数 ${from} → ${to}，已记入改数记录`);
  } catch (e) {
    m.err = errMsg(e);
    toast(m.err);
  } finally {
    busy.value = false;
  }
}
function askStatReturn(r: StatsReport): void {
  if (r.status !== 'pending_stats_review') {
    toast('该单不在待复核状态');
    return;
  }
  modal.value = { kind: 'return', reportId: r.id, reportNo: r.no, reason: '', err: '' };
}
async function submitReturn(): Promise<void> {
  const m = modal.value;
  if (!m || m.kind !== 'return' || busy.value) return;
  const reason = String(m.reason || '').trim();
  if (!reason) {
    m.err = '退回原因必填';
    toast('退回原因必填');
    return;
  }
  busy.value = true;
  m.err = '';
  try {
    ov.value = await statsApi.returnReport(m.reportId, reason);
    const no = m.reportNo;
    closeModal();
    toast(`${no} 已退回，任务改为“已退回待改”并保留原工时`);
  } catch (e) {
    m.err = errMsg(e);
    toast(m.err);
  } finally {
    busy.value = false;
  }
}
function openBatchModal(): void {
  const list = reviewEligible.value;
  if (!list.length) {
    toast('当前没有可批量复核的无照片、无异常普通单');
    return;
  }
  modal.value = { kind: 'batch', ids: list.map((r) => r.id), count: list.length, err: '' };
}
async function submitBatch(): Promise<void> {
  const m = modal.value;
  if (!m || m.kind !== 'batch' || busy.value) return;
  busy.value = true;
  m.err = '';
  try {
    ov.value = await statsApi.batchReview(m.ids);
    const n = m.count;
    closeModal();
    toast(`已批量复核 ${n} 张普通报工单，转已复核`);
  } catch (e) {
    m.err = errMsg(e);
    toast(m.err);
  } finally {
    busy.value = false;
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  if (modal.value) {
    closeModal();
    e.preventDefault();
  } else if (attnDetail.value) {
    attnDetail.value = null;
    e.preventDefault();
  }
}

// ================= 工作台 =================
const todoPending = computed(() => reports.value.filter((r) => r.status === 'pending_stats_review'));
const todoWaiting = computed(() => reports.value.filter((r) => r.status === 'pending_leader_confirm'));
const todoOpenEx = computed(() => (ov.value?.exceptions ?? []).filter((e) => e.status !== 'closed'));
const attnSummary = computed(() => {
  const list = ov.value?.attendance ?? [];
  let on = 0;
  let rest = 0;
  let off = 0;
  let idle = 0;
  for (const r of list) {
    if (r.status === 'working') on++;
    else if (r.status === 'resting') rest++;
    else if (r.status === 'off_duty') off++;
    else idle++;
  }
  return { total: list.length, on, rest, off, idle, started: on + rest + off };
});
function wsSummary(ws: string): {
  ws: string;
  plan: number;
  qualified: number;
  reviewedQualified: number;
  unreviewedQualified: number;
  defects: number;
  open: number;
  done: number;
  activeSched: number;
  pct: number;
} {
  const tasks = (ov.value?.tasks ?? []).filter((t) => t.ws === ws && t.status !== 'cancelled');
  const schs = (ov.value?.schedules ?? []).filter((s) => s.ws === ws);
  const plan = schs
    .filter((s) => ['pending_receive', 'received', 'in_progress', 'completed'].includes(s.status))
    .reduce((a, s) => a + s.qty, 0);
  const reviewedIds = new Set(reports.value.filter((r) => r.status === 'reviewed').map((r) => r.taskId));
  const qualified = tasks.reduce((a, t) => a + t.qualified, 0);
  const reviewedQualified = tasks.filter((t) => reviewedIds.has(t.id)).reduce((a, t) => a + t.qualified, 0);
  const unreviewedQualified = Math.max(0, qualified - reviewedQualified);
  const defects = tasks.reduce((a, t) => a + t.defectTotal, 0);
  const open = tasks.filter((t) => ['pending_receive', 'in_progress', 'pending_report', 'returned_todo'].includes(t.status)).length;
  const done = tasks.filter((t) => t.status === 'completed').length;
  const activeSched = schs.filter((s) => ['pending_receive', 'received', 'in_progress'].includes(s.status)).length;
  const pct = plan ? Math.min(100, Math.round((reviewedQualified / plan) * 100)) : 0;
  return { ws, plan, qualified, reviewedQualified, unreviewedQualified, defects, open, done, activeSched, pct };
}
const wsCards = computed(() => WS_LIST.map((ws, i) => ({ ...wsSummary(ws), i })));

function clearOverlay(): void {
  modal.value = null;
  attnDetail.value = null;
}
function resetPagesForTab(): void {
  if (activeTab.value === 'review') reviewPage.value = 1;
  else if (activeTab.value === 'report') rlPage.value = 1;
  else if (activeTab.value === 'attendance') attnPage.value = 1;
  else if (activeTab.value === 'ledgers') ledgerPage.value = 1;
}
function goTab(tab: TabKey): void {
  if (activeTab.value !== tab) resetSearch();
  activeTab.value = tab;
  clearOverlay();
  if (tab === 'report' && ov.value) {
    // 进入报工台账时日期默认当天，筛选重置
    rlDate.value = ov.value.date;
    rlWs.value = '';
    rlStatus.value = '';
  }
  resetPagesForTab();
  window.scrollTo(0, 0);
}
function goReview(filter: ReviewFilter): void {
  resetSearch();
  reviewWs.value = '';
  reviewRisk.value = 'all';
  reviewFilter.value = filter;
  reviewPage.value = 1;
  activeTab.value = 'review';
  clearOverlay();
  window.scrollTo(0, 0);
}
function gotoWork(): void {
  goTab('work');
}
function gotoReview(): void {
  goReview('pending');
}
function gotoReviewLeader(): void {
  goReview('leader');
}
function gotoReviewReviewed(): void {
  goReview('reviewed');
}
function gotoTodoTarget(): void {
  if (metrics.value.openEx) openLedger('exception');
  else if (metrics.value.pending) goReview('pending');
  else if (metrics.value.pendingLeader) goReview('leader');
  else toast('当前暂无待办事项');
}
function openLedger(k: string, ws?: string): void {
  resetSearch();
  ledgerTab.value = ['all', ...LEDGER_TABS.map((x) => x.k)].includes(k) ? k : 'daily';
  resetLedgerF(false);
  if (ws && WS_LIST.includes(ws)) ledgerF.ws = ws;
  ledgerPage.value = 1;
  activeTab.value = 'ledgers';
  clearOverlay();
  window.scrollTo(0, 0);
}
function gotoAttendance(): void {
  goTab('attendance');
}

// ================= 报工复核 =================
const reviewFilter = ref<ReviewFilter>('pending');
const reviewWs = ref('');
const reviewRisk = ref<RiskFilter>('all');
const reviewPage = ref(1);
const reviewSize = ref(10);
const reviewFilterDefs: { k: ReviewFilter; n: string }[] = [
  { k: 'leader', n: '待班组长确认' },
  { k: 'pending', n: '待复核' },
  { k: 'reviewed', n: '已复核' },
  { k: 'all', n: '全部' },
];
const reviewRiskOptions: { k: RiskFilter; n: string }[] = [
  { k: 'all', n: '全部风险' },
  { k: 'attention', n: '需关注' },
  { k: 'missing', n: '缺照片待核' },
  { k: 'mismatch', n: '计数不一致' },
  { k: 'abnormal', n: '欠数/差异/异常' },
  { k: 'photo', n: '有照片单' },
  { k: 'normal', n: '无照片普通单' },
];
function matchesReviewFilter(r: StatsReport, k: ReviewFilter): boolean {
  if (k === 'leader') return r.status === 'pending_leader_confirm';
  if (k === 'pending') return r.status === 'pending_stats_review';
  if (k === 'reviewed') return r.status === 'reviewed';
  return true;
}
function reportTriage(r: StatsReport): { kind: 'missing' | 'mismatch' | 'abnormal' | 'photo' | 'normal'; rank: number; label: string } {
  const needPhoto = r.photoRequired;
  const missing = needPhoto && !r.photoChecked;
  const mismatch = !missing && needPhoto && r.photoCount > 0 && r.photoCount !== r.total;
  const editN = r.editLog.length;
  const abnormal = !!(r.exCode || r.diff || r.owe || r.defect > 0 || editN || r.defectHold > 0);
  if (missing) return { kind: 'missing', rank: 0, label: '缺照片待核' };
  if (mismatch) return { kind: 'mismatch', rank: 1, label: '计数不一致' };
  if (r.defectHold > 0) return { kind: 'abnormal', rank: 2, label: '退回待重报' };
  if (abnormal) {
    const label = r.exCode ? '异常' : r.defect > 0 ? '有次品' : r.diff ? '差异' : r.owe ? '欠数' : '已改数';
    return { kind: 'abnormal', rank: 2, label };
  }
  if (needPhoto) return { kind: 'photo', rank: 3, label: r.photoChecked ? '照片已核' : '待核照片' };
  return { kind: 'normal', rank: 4, label: '普通' };
}
const reviewFilterCounts = computed<Record<ReviewFilter, number>>(() => ({
  leader: reports.value.filter((r) => matchesReviewFilter(r, 'leader')).length,
  pending: reports.value.filter((r) => matchesReviewFilter(r, 'pending')).length,
  reviewed: reports.value.filter((r) => matchesReviewFilter(r, 'reviewed')).length,
  all: reports.value.length,
}));
const reviewAllStatus = computed(() => reports.value.filter((r) => matchesReviewFilter(r, reviewFilter.value)));
const reviewExtra = computed(() => !!(reviewWs.value || reviewRisk.value !== 'all'));
const reviewFiltered = computed(() =>
  reviewAllStatus.value.filter((r) => {
    if (reviewWs.value && r.ws !== reviewWs.value) return false;
    if (reviewRisk.value !== 'all') {
      const tr = reportTriage(r);
      if (reviewRisk.value === 'attention') {
        if (tr.rank > 2) return false;
      } else if (tr.kind !== reviewRisk.value) return false;
    }
    return true;
  }),
);
const reviewRows = computed(() => {
  const q = statQuery.value.trim().toLowerCase();
  return reviewFiltered.value
    .filter((r) => {
      if (!q) return true;
      const text = [
        r.no,
        r.owner,
        r.taskNo,
        r.date,
        r.statusLabel,
        r.ws,
        r.productLabel,
        r.processName,
        r.owe,
        r.diff,
        r.exCode,
        r.returnedReason,
      ].join(' ');
      return plain(text).includes(q);
    })
    .slice()
    .sort((a, b) => reportTriage(a).rank - reportTriage(b).rank);
});
const reviewPageClamped = computed(() => clampPage(reviewPage.value, reviewRows.value.length, reviewSize.value));
const reviewPages = computed(() => Math.max(1, Math.ceil(reviewRows.value.length / reviewSize.value)));
const reviewPageRows = computed(() =>
  reviewRows.value.slice((reviewPageClamped.value - 1) * reviewSize.value, reviewPageClamped.value * reviewSize.value),
);
const reviewEligible = computed(() =>
  reports.value.filter((r) => r.status === 'pending_stats_review' && r.defectHold <= 0 && reportTriage(r).kind === 'normal'),
);
const reviewShowBatch = computed(
  () => (reviewFilter.value === 'pending' || reviewFilter.value === 'all') && reviewEligible.value.length > 0,
);
const reviewEmpty = computed(() => {
  const map: Record<ReviewFilter, [string, string]> = {
    leader: ['暂无待班组长确认报工', '班组长尚未确认报工；确认后会自动进入待统计复核。'],
    pending: ['暂无待复核报工', '班组长确认报工后，单据会进入这里等待复核。'],
    reviewed: ['暂无已复核报工', '复核通过的报工单会进入这里，按单封存；后续改数直接记入改数记录。'],
    all: ['暂无报工记录', '员工提交总报并经班组长确认后，会出现在这里。'],
  };
  return map[reviewFilter.value];
});
function setReviewFilter(f: ReviewFilter): void {
  if (reviewFilter.value !== f) resetSearch();
  reviewFilter.value = f;
  reviewPage.value = 1;
}
function resetReviewFilters(): void {
  resetSearch();
  reviewWs.value = '';
  reviewRisk.value = 'all';
  reviewPage.value = 1;
}
function setReviewPage(p: number): void {
  reviewPage.value = Math.max(1, p);
}
function setReviewSize(v: string | number): void {
  const n = Number(v);
  if ([10, 20, 50].includes(n)) {
    reviewSize.value = n;
    reviewPage.value = 1;
  }
}
watch([reviewFilter, reviewWs, reviewRisk], () => {
  reviewPage.value = 1;
});

const inlineQty = ref<Record<string, string>>({});
const inlineReason = ref<Record<string, string>>({});
function inlineQtyVal(r: StatsReport): string {
  return inlineQty.value[r.no] ?? String(r.total);
}
async function saveInlineEdit(r: StatsReport): Promise<void> {
  if (busy.value) return;
  if (!['pending_stats_review', 'reviewed'].includes(r.status)) {
    toast('只有待统计复核或已复核的报工单可以改数');
    return;
  }
  const raw = inlineQtyVal(r).trim();
  const to = raw === '' ? NaN : Number(raw);
  if (!Number.isInteger(to) || to < 0) {
    toast('改后的总报必须填写，且为非负整数');
    return;
  }
  if (to === r.total) {
    toast('改后总报与原值相同，无需改数');
    return;
  }
  const reason = String(inlineReason.value[r.no] ?? '').trim();
  if (!reason) {
    toast('改数必须填原因');
    return;
  }
  if (to < r.floor) {
    toast(`改后总报不能低于下限 ${r.floor} 件（已报次品含退回暂扣 ${r.defect + r.defectHold} 件${r.occupied > 0 ? ` + 已完工交接占用 ${r.occupied} 件` : ''}）`);
    return;
  }
  busy.value = true;
  const from = r.total;
  try {
    ov.value = await statsApi.editReport(r.id, to, reason);
    delete inlineQty.value[r.no];
    delete inlineReason.value[r.no];
    toast(`${r.no} 已改数 ${from} → ${to}，留痕可查`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busy.value = false;
  }
}
async function reviewReport(r: StatsReport): Promise<void> {
  if (busy.value) return;
  if (r.status !== 'pending_stats_review') {
    toast('该单不在待复核状态');
    return;
  }
  if (r.defectHold > 0) {
    toast(`任务有 ${r.defectHold} 件退回次品待员工重报，重报前不能复核封存`);
    return;
  }
  busy.value = true;
  try {
    ov.value = await statsApi.review(r.id);
    toast(`${r.no} 已复核通过并按单封存`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busy.value = false;
  }
}

// ================= 报工台账 =================
const rlDate = ref('');
const rlWs = ref('');
const rlStatus = ref('');
const rlPage = ref(1);
const rlSize = ref(10);
const REPORT_COLS: (LedgerCol & { key: keyof StatsReportLedgerRow })[] = [
  { key: 'reportNo', label: '报工单号' },
  { key: 'date', label: '日期' },
  { key: 'taskNo', label: '任务号' },
  { key: 'ws', label: '车间' },
  { key: 'owner', label: '报工人' },
  { key: 'product', label: '产品' },
  { key: 'process', label: '工序' },
  { key: 'total', label: '总报', num: 1 },
  { key: 'defect', label: '次品', num: 1 },
  { key: 'defectHold', label: '退回暂扣', num: 1 },
  { key: 'qualified', label: '合格', num: 1 },
  { key: 'hours', label: '工时(h)', num: 1 },
  { key: 'diff', label: '差异原因' },
  { key: 'owe', label: '欠数原因' },
  { key: 'exCode', label: '异常代码' },
  { key: 'status', label: '状态' },
];
const REPORT_HEAD = REPORT_COLS.map((c) => c.label);
const ARCHIVE_REPORT_ROWS: StatsReportLedgerRow[] = [
  { reportNo: 'BG-1001', date: '2026-12-14', taskNo: 'T-001', ws: '超焊', owner: '李四', product: 'P1 水路板', process: '两半端盖超焊', total: 280, defect: 4, defectHold: 1, qualified: 275, hours: 6.0, diff: '换型调试 15 分钟', owe: '—', exCode: '换型', status: '已复核' },
  { reportNo: 'BG-1002', date: '2026-12-14', taskNo: 'T-002', ws: '板包', owner: '王五', product: 'P1 水路板', process: '装配', total: 160, defect: 2, defectHold: 0, qualified: 158, hours: 2.0, diff: '—', owe: '—', exCode: '—', status: '已复核' },
];
const reportLedgerAll = computed<StatsReportLedgerRow[]>(() => {
  const live = ov.value?.ledgers.report ?? [];
  const seen = new Set(live.map((r) => r.reportNo));
  const archive = ARCHIVE_REPORT_ROWS.filter((r) => !seen.has(r.reportNo));
  return [...live, ...archive].sort((a, b) => b.date.localeCompare(a.date) || b.reportNo.localeCompare(a.reportNo));
});
const reportStatusOptions = computed(() => {
  const vals = Array.from(new Set(reportLedgerAll.value.map((o) => o.status).filter((x) => x && x !== '—')));
  const base = ['待班组长确认', '待统计复核', '已复核', '已退回待改'];
  return base.filter((x) => vals.includes(x)).concat(vals.filter((x) => !base.includes(x)));
});
function reportRowMatches(o: StatsReportLedgerRow): boolean {
  const q = statQuery.value.trim().toLowerCase();
  if (rlWs.value && o.ws !== rlWs.value) return false;
  if (rlStatus.value && o.status !== rlStatus.value) return false;
  if (q) {
    const text = REPORT_COLS.map((c) => o[c.key]).concat([o.ws, o.status, o.date]).join(' ');
    if (!plain(text).includes(q)) return false;
  }
  return true;
}
const reportDayRows = computed(() => reportLedgerAll.value.filter((o) => o.date === rlDate.value));
const reportDayActive = computed(() => !!(rlWs.value || rlStatus.value || statQuery.value.trim()));
const reportRows = computed(() => reportDayRows.value.filter((o) => reportRowMatches(o)));
const rlPageClamped = computed(() => clampPage(rlPage.value, reportRows.value.length, rlSize.value));
const rlPages = computed(() => Math.max(1, Math.ceil(reportRows.value.length / rlSize.value)));
const rlPageRows = computed(() => reportRows.value.slice((rlPageClamped.value - 1) * rlSize.value, rlPageClamped.value * rlSize.value));
const reportHistoryDays = computed(() => Array.from(new Set(reportLedgerAll.value.map((r) => r.date))).sort());
watch([rlWs, rlStatus, rlDate, statQuery], () => {
  rlPage.value = 1;
});
function setRlDate(v: string): void {
  rlDate.value = v || ov.value?.date || '';
  rlPage.value = 1;
}
function resetReportLedger(): void {
  resetSearch();
  rlWs.value = '';
  rlStatus.value = '';
  rlPage.value = 1;
}
function reportGoToday(): void {
  resetSearch();
  rlDate.value = ov.value?.date ?? '';
  rlWs.value = '';
  rlStatus.value = '';
  rlPage.value = 1;
}
function reportSheetRows(rows: StatsReportLedgerRow[]): (string | number)[][] {
  return rows.map((r) => REPORT_COLS.map((c) => r[c.key] ?? '—'));
}
function logExport(exportType: string, fileName: string, sheetCount: number, rowCount: number, filterJson: Record<string, unknown>): void {
  statsApi.logExport({ exportType, fileName, sheetCount, rowCount, filterJson }).catch(() => undefined);
}
function exportStatReportLedger(): void {
  if (!ov.value) return;
  const rows = reportRows.value;
  const sheets: XlsxSheet[] = WS_LIST.map((ws) => ({
    name: `${ws}车间`,
    head: REPORT_HEAD,
    rows: reportSheetRows(rows.filter((r) => r.ws === ws)),
  }));
  const fileName = safeFileName(`MES_报工台账_${rlDate.value}${rlWs.value ? `_${rlWs.value}车间` : ''}.xlsx`);
  downloadXlsx(fileName, sheets);
  logExport('report_daily', fileName, sheets.length, rows.length, { date: rlDate.value, ws: rlWs.value, status: rlStatus.value, q: statQuery.value });
  toast(`已导出报工台账 ${rows.length} 行 XLSX（超焊/板包 2 个车间 Sheet）`);
}
function exportStatReportMaster(): void {
  const all = reportLedgerAll.value;
  const sheets: XlsxSheet[] = WS_LIST.map((ws) => ({
    name: `${ws}车间`,
    head: REPORT_HEAD,
    rows: reportSheetRows(all.filter((r) => r.ws === ws)),
  }));
  const fileName = safeFileName('MES_报工台账_历史总表.xlsx');
  downloadXlsx(fileName, sheets);
  logExport('report_history', fileName, sheets.length, all.length, {});
  toast(`已导出历史报工总表 ${all.length} 行 XLSX（超焊/板包 2 个车间 Sheet）`);
}

// ================= 车间考勤 =================
const attnWs = ref('');
const attnStatus = ref('');
const attnQuery = ref('');
const attnPage = ref(1);
const attnSize = ref(10);
const attnDetail = ref<StatsAttendance | null>(null);
const attnAll = computed<StatsAttendance[]>(() => ov.value?.attendance ?? []);
const attnWsCounts = computed(() => WS_LIST.map((ws) => ({ ws, count: attnAll.value.filter((r) => r.ws === ws).length })));
const attnScope = computed(() => (!attnWs.value ? attnAll.value : attnAll.value.filter((r) => r.ws === attnWs.value)));
const attnMetrics = computed(() => {
  const list = attnScope.value;
  let on = 0;
  let rest = 0;
  let off = 0;
  let idle = 0;
  let hours = 0;
  for (const r of list) {
    if (r.status === 'working') on++;
    else if (r.status === 'resting') rest++;
    else if (r.status === 'off_duty') off++;
    else idle++;
    hours += r.effMin / 60;
  }
  return { total: list.length, on, rest, off, idle, started: on + rest + off, hours };
});
const attnStatusOptions = computed(() => {
  const vals = Array.from(new Set(attnAll.value.map((r) => r.statusLabel).filter(Boolean)));
  if (attnStatus.value && !vals.includes(attnStatus.value)) vals.push(attnStatus.value);
  return vals;
});
const attnRowsFiltered = computed(() => {
  const q = attnQuery.value.trim().toLowerCase();
  return attnScope.value.filter((r) => {
    if (attnStatus.value && r.statusLabel !== attnStatus.value) return false;
    if (q && !plain(`${r.name} ${r.employeeNo} ${r.ws}`).includes(q)) return false;
    return true;
  });
});
const attnPageClamped = computed(() => clampPage(attnPage.value, attnRowsFiltered.value.length, attnSize.value));
const attnPages = computed(() => Math.max(1, Math.ceil(attnRowsFiltered.value.length / attnSize.value)));
const attnPageRows = computed(() =>
  attnRowsFiltered.value.slice((attnPageClamped.value - 1) * attnSize.value, attnPageClamped.value * attnSize.value),
);
watch([attnWs, attnStatus, attnQuery], () => {
  attnPage.value = 1;
});
function setAttnWs(ws: string): void {
  attnWs.value = ws;
  attnPage.value = 1;
}
function setAttnStatus(v: string): void {
  attnStatus.value = v;
  attnPage.value = 1;
}
function setAttnPage(p: number): void {
  attnPage.value = Math.max(1, p);
}
function setAttnSize(v: string | number): void {
  const n = Number(v);
  if ([10, 20, 50].includes(n)) {
    attnSize.value = n;
    attnPage.value = 1;
  }
}
function attnPct(r: StatsAttendance): number {
  return Math.min(100, Math.round(r.effMin / 480 * 100));
}
function attnSegsList(r: StatsAttendance): string[] {
  return r.segments.length ? r.segments.map((s) => `${s.start}–${s.end}`) : [];
}
const ATTN_HISTORY_ARCHIVE: HistoryAttnRow[] = [
  { date: '2026-12-14', ws: '超焊', name: '张三', no: '2001', role: '班组长', status: '已下班', start: '08:00', end: '17:00', rest: 60, effH: 8.0, taskH: 7.5, segs: '08:00-12:00 / 13:00-17:00', brks: '12:00-13:00' },
  { date: '2026-12-14', ws: '超焊', name: '李四', no: '1024', role: '员工', status: '已下班', start: '08:00', end: '17:00', rest: 60, effH: 8.0, taskH: 8.0, segs: '08:00-12:00 / 13:00-17:00', brks: '12:00-13:00' },
  { date: '2026-12-14', ws: '板包', name: '郑十', no: '2002', role: '班组长', status: '已下班', start: '08:00', end: '17:00', rest: 60, effH: 8.0, taskH: 7.0, segs: '08:00-12:00 / 13:00-17:00', brks: '12:00-13:00' },
  { date: '2026-12-14', ws: '板包', name: '王五', no: '1025', role: '员工', status: '未上班', start: '—', end: '—', rest: 0, effH: 0, taskH: 0, segs: '—', brks: '—' },
];
const attnHistoryAll = computed<HistoryAttnRow[]>(() => {
  const today = ov.value?.date ?? '';
  const todayRows: HistoryAttnRow[] = attnAll.value.map((r) => ({
    date: today,
    ws: r.ws,
    name: r.name,
    no: r.employeeNo,
    role: r.roleLabel,
    status: r.statusLabel,
    start: r.start,
    end: r.end,
    rest: r.rest,
    effH: r.effH,
    taskH: r.taskH,
    segs: r.segs,
    brks: r.brks,
  }));
  const archive = ATTN_HISTORY_ARCHIVE.filter((r) => r.date !== today);
  return [...archive, ...todayRows].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      WS_LIST.indexOf(a.ws) - WS_LIST.indexOf(b.ws) ||
      a.name.localeCompare(b.name),
  );
});
const attnHistoryGroups = computed(() => {
  const all = attnHistoryAll.value;
  const days = Array.from(new Set(all.map((r) => r.date))).sort();
  const rows: HistoryAttnRow[] = [];
  const groups: {
    day: string;
    ws: string;
    count: number;
    started: number;
    idle: number;
    rate: number;
    rest: number;
    eff: number;
    task: number;
  }[] = [];
  for (const day of days) {
    for (const ws of WS_LIST) {
      const list = all.filter((r) => r.date === day && r.ws === ws);
      if (!list.length) continue;
      const started = list.filter((r) => r.status !== '未上班').length;
      const idle = list.length - started;
      const rest = list.reduce((a, r) => a + Number(r.rest || 0), 0);
      const eff = list.reduce((a, r) => a + Number(r.effH || 0), 0);
      const task = list.reduce((a, r) => a + Number(r.taskH || 0), 0);
      const rate = Math.round((started / list.length) * 100);
      groups.push({ day, ws, count: list.length, started, idle, rate, rest, eff, task });
      rows.push(...list);
    }
  }
  void rows;
  return groups;
});
const attnHistoryDays = computed(() => new Set(attnHistoryAll.value.map((r) => r.date)).size);
const attnHistoryTotal = computed(() => attnHistoryAll.value.length);
function openAttnDetail(r: StatsAttendance): void {
  attnDetail.value = r;
}
function closeAttnDetail(): void {
  attnDetail.value = null;
}
const ATTN_HEAD = ['日期', '车间', '姓名', '工号', '角色', '状态', '上班', '下班', '休息(分)', '有效工时(h)', '任务工时(h)', '打卡时段', '休息时段'];
function attnDailySheetRows(list: StatsAttendance[]): (string | number)[][] {
  const rows: (string | number)[][] = list.map((r) => [
    ov.value?.date ?? '',
    r.ws,
    r.name,
    r.employeeNo,
    r.roleLabel,
    r.statusLabel,
    r.start,
    r.end,
    Math.round(r.rest),
    r.effH.toFixed(1),
    r.taskH.toFixed(1),
    r.segs,
    r.brks,
  ]);
  let started = 0;
  let idle = 0;
  let sumRest = 0;
  let sumEff = 0;
  let sumTask = 0;
  for (const r of list) {
    if (r.status === 'not_started') idle++;
    else started++;
    sumRest += r.rest;
    sumEff += r.effMin;
    sumTask += r.taskH;
  }
  const rate = list.length ? Math.round((started / list.length) * 100) : 0;
  rows.push([
    '合计',
    `${attnWs.value || (list[0]?.ws ?? '')}车间`,
    `本表 ${list.length} 人`,
    `已出勤 ${started} 人`,
    `未到岗 ${idle} 人`,
    `出勤率 ${rate}%`,
    '—',
    '—',
    Math.round(sumRest),
    Number((sumEff / 60).toFixed(1)),
    Number(sumTask.toFixed(1)),
    '—',
    '—',
  ]);
  return rows;
}
function exportStatAttendance(): void {
  if (!ov.value) return;
  const q = attnQuery.value.trim().toLowerCase();
  let totalPersons = 0;
  const sheets: XlsxSheet[] = WS_LIST.map((ws) => {
    const list = attnAll.value.filter((r) => {
      if (r.ws !== ws) return false;
      if (attnStatus.value && r.statusLabel !== attnStatus.value) return false;
      if (q && !plain(`${r.name} ${r.employeeNo} ${r.ws}`).includes(q)) return false;
      return true;
    });
    totalPersons += list.length;
    return { name: safeSheetName(`${ws}车间`), head: ATTN_HEAD, rows: attnDailySheetRows(list), footerRows: 1 };
  });
  const tag = `${attnStatus.value || '全部状态'}_${ov.value.date}`;
  const fileName = safeFileName(`MES_车间考勤_每日记录_${tag}.xlsx`);
  downloadXlsx(fileName, sheets);
  logExport('attendance_daily', fileName, sheets.length, totalPersons, { ws: attnWs.value, status: attnStatus.value, q: attnQuery.value });
  toast(`已导出车间考勤 ${sheets.length} 个车间 Sheet（${totalPersons} 人），含各车间合计行 XLSX`);
}
function exportStatAttendanceMaster(): void {
  let totalPersons = 0;
  const sheets: XlsxSheet[] = WS_LIST.map((ws) => {
    const list = attnHistoryAll.value
      .filter((r) => r.ws === ws)
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    totalPersons += list.length;
    const rows: (string | number)[][] = list.map((r) => [
      r.date,
      ws,
      r.name,
      r.no,
      r.role,
      r.status,
      r.start,
      r.end,
      Number(r.rest) || 0,
      Number(r.effH) || 0,
      Number(r.taskH) || 0,
      r.segs,
      r.brks,
    ]);
    let started = 0;
    let idle = 0;
    let sumRest = 0;
    let sumEff = 0;
    let sumTask = 0;
    for (const r of list) {
      if (r.status === '未上班') idle++;
      else started++;
      sumRest += Number(r.rest) || 0;
      sumEff += Number(r.effH) || 0;
      sumTask += Number(r.taskH) || 0;
    }
    const days = new Set(list.map((r) => r.date)).size;
    const rate = list.length ? Math.round((started / list.length) * 100) : 0;
    rows.push([
      '合计',
      `${ws}车间`,
      `共 ${list.length} 条`,
      `已出勤 ${started} 人次`,
      `未到岗 ${idle} 人次`,
      `出勤率 ${rate}%`,
      '—',
      '—',
      Math.round(sumRest),
      Number(sumEff.toFixed(1)),
      Number(sumTask.toFixed(1)),
      `累计 ${days} 天`,
      '—',
    ]);
    return { name: safeSheetName(`${ws}车间`), head: ATTN_HEAD, rows, footerRows: 1 };
  });
  const fileName = safeFileName('MES_车间考勤_历史总表.xlsx');
  downloadXlsx(fileName, sheets);
  logExport('attendance_history', fileName, sheets.length, totalPersons, {});
  toast(`已导出历史考勤总表 ${sheets.length} 个车间 Sheet（${totalPersons} 条人员日记录），含累计合计行 XLSX`);
}

// ================= 台账中心 =================
const LEDGER_TABS = [
  { k: 'daily', n: '生产日报' },
  { k: 'material', n: '物料流水' },
  { k: 'wip', n: '在制台账' },
  { k: 'quality', n: '品质台账' },
  { k: 'exception', n: '异常清单' },
  { k: 'change', n: '改数记录' },
];
const LEDGER_DEFS: Record<string, LedgerDef> = {
  daily: {
    k: 'daily',
    title: '生产日报',
    sub: '按排产单汇总计划、总报、次品、已复核合格、未复核在途与达成率',
    empty: '暂无生产数据',
    minw: 1160,
    cols: [
      { key: 'scheduleNo', label: '排产单号' },
      { key: 'date', label: '日期' },
      { key: 'ws', label: '车间' },
      { key: 'product', label: '产品' },
      { key: 'orderNo', label: '工单' },
      { key: 'planned', label: '计划', num: 1 },
      { key: 'reported', label: '总报', num: 1 },
      { key: 'defects', label: '次品', num: 1 },
      { key: 'completed', label: '已复核合格', num: 1 },
      { key: 'pendingQualified', label: '未复核在途', num: 1 },
      { key: 'rate', label: '达成率' },
      { key: 'status', label: '状态' },
    ],
  },
  material: {
    k: 'material',
    title: '物料流转台账',
    sub: '只记流水，不显示结存；待确认/已确认计入有效出入库，已驳回/已作废/已撤回不计入；WMS 由仓储人员照表手工录入',
    empty: '暂无物料流水',
    minw: 1540,
    cols: [
      { key: 'flowNo', label: '流水单号' },
      { key: 'date', label: '业务日期' },
      { key: 'time', label: '时间' },
      { key: 'dir', label: '方向' },
      { key: 'ws', label: '车间' },
      { key: 'product', label: '产品' },
      { key: 'route', label: '来源→去向' },
      { key: 'qty', label: '数量', num: 1 },
      { key: 'taskNo', label: '任务号' },
      { key: 'scheduleNo', label: '排产单号' },
      { key: 'orderNo', label: '工单号' },
      { key: 'applicant', label: '发起人' },
      { key: 'confirmBy', label: '仓储确认' },
      { key: 'status', label: '流水状态' },
      { key: 'wms', label: 'WMS录入' },
      { key: 'batch', label: '录入批次' },
      { key: 'note', label: '备注' },
    ],
  },
  wip: {
    k: 'wip',
    title: '在制台账',
    sub: '需求 − 合格 − 报废；返修仍算在制',
    empty: '暂无任务',
    minw: 1180,
    cols: [
      { key: 'taskNo', label: '任务号' },
      { key: 'ws', label: '车间' },
      { key: 'scheduleNo', label: '排产单号' },
      { key: 'orderNo', label: '工单号' },
      { key: 'product', label: '产品' },
      { key: 'process', label: '工序' },
      { key: 'need', label: '需求', num: 1 },
      { key: 'total', label: '总报', num: 1 },
      { key: 'defect', label: '次品', num: 1 },
      { key: 'qualified', label: '合格', num: 1 },
      { key: 'wip', label: '在制', num: 1 },
      { key: 'repair', label: '返修', num: 1 },
      { key: 'scrap', label: '报废', num: 1 },
      { key: 'owner', label: '负责人' },
      { key: 'status', label: '状态' },
    ],
  },
  quality: {
    k: 'quality',
    title: '品质台账',
    sub: '次品判定与首样件检测 / 复检记录合并视图',
    empty: '暂无品质记录',
    minw: 1280,
    cols: [
      { key: 'kind', label: '类型' },
      { key: 'docNo', label: '单号' },
      { key: 'date', label: '日期' },
      { key: 'ws', label: '车间' },
      { key: 'taskNo', label: '任务号' },
      { key: 'scheduleNo', label: '排产单号' },
      { key: 'product', label: '产品' },
      { key: 'process', label: '工序' },
      { key: 'qty', label: '数量', num: 1 },
      { key: 'badOrPass', label: '判定 / 不良描述' },
      { key: 'status', label: '状态' },
      { key: 'judge', label: '判定' },
      { key: 'dest', label: '去向或批次' },
      { key: 'related', label: '关联单号' },
      { key: 'person', label: '检验人或员工' },
      { key: 'note', label: '备注' },
    ],
  },
  exception: {
    k: 'exception',
    title: '异常清单',
    sub: '缺料、设备、品质、人员、计划变更五类；未关闭置顶，按日期与异常号倒序',
    empty: '暂无异常',
    minw: 1460,
    cols: [
      { key: 'exNo', label: '异常号' },
      { key: 'date', label: '日期' },
      { key: 'type', label: '异常类型' },
      { key: 'exCode', label: '异常代码' },
      { key: 'codeName', label: '代码名称' },
      { key: 'taskNo', label: '任务号' },
      { key: 'scheduleNo', label: '排产单号' },
      { key: 'orderNo', label: '工单号' },
      { key: 'ws', label: '车间' },
      { key: 'product', label: '产品' },
      { key: 'process', label: '工序' },
      { key: 'impact', label: '影响数量', num: 1 },
      { key: 'duration', label: '时长(分)', num: 1 },
      { key: 'note', label: '说明' },
      { key: 'status', label: '状态' },
      { key: 'marker', label: '标记人' },
      { key: 'closer', label: '关闭人' },
      { key: 'closedAt', label: '关闭时间' },
    ],
  },
  change: {
    k: 'change',
    title: '改数台账',
    sub: '统计改数留痕，记录原值、新值、原因、操作人与时间，无需审批',
    empty: '暂无改数记录',
    minw: 1280,
    cols: [
      { key: 'source', label: '来源' },
      { key: 'docNo', label: '记录号' },
      { key: 'date', label: '日期' },
      { key: 'ws', label: '车间' },
      { key: 'taskNo', label: '任务号' },
      { key: 'reportNo', label: '报工单号' },
      { key: 'oldValue', label: '原值', num: 1 },
      { key: 'newValue', label: '新值', num: 1 },
      { key: 'reason', label: '改数原因' },
      { key: 'status', label: '状态' },
      { key: 'operator', label: '操作人' },
      { key: 'at', label: '操作时间' },
    ],
  },
};
type LedgerRow = Record<string, unknown>;
const ledgerTab = ref('daily');
const ledgerF = reactive({ ws: '', from: '', to: '', status: '', dir: '', wms: '', type: '' });
const ledgerPage = ref(1);
const ledgerSize = ref(10);
function ledgerObjs(k: string): LedgerRow[] {
  const ledgers = ov.value?.ledgers as unknown as Record<string, LedgerRow[]> | undefined;
  return ledgers?.[k] ?? [];
}
function dateInRange(date: string, from: string, to: string): boolean {
  const full = String(date || '');
  if (from && full < from) return false;
  if (to && full > to) return false;
  return true;
}
function ledgerBaseMatch(o: LedgerRow, def: LedgerDef, useExtra: boolean): boolean {
  if (ledgerF.ws && o.ws !== ledgerF.ws) return false;
  if ((ledgerF.from || ledgerF.to) && !dateInRange(String(o.date || ''), ledgerF.from, ledgerF.to)) return false;
  if (useExtra) {
    if (ledgerF.status && String(o.status || '') !== ledgerF.status) return false;
    if (ledgerF.dir && String(o.dir || '') !== ledgerF.dir) return false;
    if (ledgerF.wms && String(o.wms || '') !== ledgerF.wms) return false;
    if (ledgerF.type && String(o.kind || '') !== ledgerF.type) return false;
  }
  const q = statQuery.value.trim().toLowerCase();
  if (q) {
    const text = def.cols.map((c) => o[c.key]).concat([o.ws, o.status, o.date, o.kind || '']).join(' ');
    if (!plain(text).includes(q)) return false;
  }
  return true;
}
function ledgerFilterObjs(k: string, useExtra: boolean): LedgerRow[] {
  const def = LEDGER_DEFS[k];
  return ledgerObjs(k).filter((o) => ledgerBaseMatch(o, def, useExtra));
}
const ledgerAllFilter = computed(() => !!(statQuery.value.trim() || ledgerF.ws || ledgerF.from || ledgerF.to));
const ledgerBaseCounts = computed<Record<string, number>>(() => {
  const r: Record<string, number> = {};
  for (const x of LEDGER_TABS) r[x.k] = ledgerObjs(x.k).length;
  return r;
});
const ledgerBaseTotal = computed(() => LEDGER_TABS.reduce((a, x) => a + (ledgerBaseCounts.value[x.k] ?? 0), 0));
const ledgerCounts = computed<Record<string, number>>(() => {
  const r: Record<string, number> = {};
  for (const x of LEDGER_TABS) {
    r[x.k] = ledgerTab.value === 'all' && ledgerAllFilter.value ? ledgerFilterObjs(x.k, false).length : (ledgerBaseCounts.value[x.k] ?? 0);
  }
  return r;
});
const ledgerTabTotal = computed(() =>
  ledgerTab.value === 'all' && ledgerAllFilter.value
    ? LEDGER_TABS.reduce((a, x) => a + (ledgerCounts.value[x.k] ?? 0), 0)
    : ledgerBaseTotal.value,
);
const ledgerDef = computed<LedgerDef>(() => LEDGER_DEFS[ledgerTab.value] ?? LEDGER_DEFS.daily);
const ledgerActive = computed(
  () => !!(ledgerF.ws || ledgerF.from || ledgerF.to || ledgerF.status || ledgerF.dir || ledgerF.wms || ledgerF.type),
);
const ledgerRowsFiltered = computed(() => (ledgerTab.value === 'all' ? [] : ledgerFilterObjs(ledgerTab.value, true)));
const ledgerPageClamped = computed(() => clampPage(ledgerPage.value, ledgerRowsFiltered.value.length, ledgerSize.value));
const ledgerPages = computed(() => Math.max(1, Math.ceil(ledgerRowsFiltered.value.length / ledgerSize.value)));
const ledgerPageRows = computed(() =>
  ledgerRowsFiltered.value.slice((ledgerPageClamped.value - 1) * ledgerSize.value, ledgerPageClamped.value * ledgerSize.value),
);
const ledgerObjsNow = computed(() => (ledgerTab.value === 'all' ? [] : ledgerObjs(ledgerTab.value)));
const ledgerStatusOptions = computed(() => {
  const vals = Array.from(new Set(ledgerObjsNow.value.map((o) => o.status).filter((x) => x && x !== '—'))) as string[];
  if (ledgerF.status && !vals.includes(ledgerF.status)) vals.push(ledgerF.status);
  return vals;
});
const ledgerDirOptions = computed(() =>
  Array.from(new Set(ledgerObjsNow.value.map((o) => o.dir).filter((x) => x && x !== '—'))) as string[],
);
const ledgerWmsOptions = computed(() =>
  Array.from(new Set(ledgerObjsNow.value.map((o) => o.wms).filter((x) => x && x !== '—'))) as string[],
);
const ledgerTypeOptions = computed(() =>
  Array.from(new Set(ledgerObjsNow.value.map((o) => o.kind).filter((x) => x && x !== '—'))) as string[],
);
watch(ledgerF, () => {
  ledgerPage.value = 1;
});
watch(statQuery, () => {
  ledgerPage.value = 1;
  rlPage.value = 1;
  reviewPage.value = 1;
});
function resetLedgerF(clearSearch = true): void {
  ledgerF.ws = '';
  ledgerF.from = '';
  ledgerF.to = '';
  ledgerF.status = '';
  ledgerF.dir = '';
  ledgerF.wms = '';
  ledgerF.type = '';
  ledgerPage.value = 1;
  if (clearSearch) resetSearch();
}
function setLedger(k: string): void {
  if (!['all', ...LEDGER_TABS.map((x) => x.k)].includes(k)) return;
  if (ledgerTab.value === k) return;
  ledgerTab.value = k;
  resetLedgerF();
}
function setLedgerF(field: 'ws' | 'from' | 'to' | 'status' | 'dir' | 'wms' | 'type', v: string): void {
  ledgerF[field] = v;
  ledgerPage.value = 1;
}
function setLedgerPage(p: number): void {
  ledgerPage.value = Math.max(1, p);
}
function setLedgerSize(v: string | number): void {
  const n = Number(v);
  if ([10, 20, 50].includes(n)) {
    ledgerSize.value = n;
    ledgerPage.value = 1;
  }
}
function ledgerHead(k: string): string[] {
  return (LEDGER_DEFS[k] ?? LEDGER_DEFS.daily).cols.map((c) => c.label);
}
function ledgerSheetRows(k: string, rows: LedgerRow[]): (string | number)[][] {
  const cols = (LEDGER_DEFS[k] ?? LEDGER_DEFS.daily).cols;
  return rows.map((o) => cols.map((c) => cell(o, c.key)));
}
function exportRangeTag(): string {
  const from = ledgerF.from || '';
  const to = ledgerF.to || '';
  if (from || to) return `${from || '起始'}_${to || '至今'}`;
  return ov.value?.date ?? '';
}
function exportStatKind(k: string): void {
  const def = LEDGER_DEFS[k] ?? LEDGER_DEFS.daily;
  const rows = ledgerFilterObjs(k, true);
  const fileName = safeFileName(`MES_${def.title}_${exportRangeTag()}.xlsx`);
  downloadXlsx(fileName, [{ name: safeSheetName(def.title), head: ledgerHead(k), rows: ledgerSheetRows(k, rows) }]);
  logExport(`ledger_${k}`, fileName, 1, rows.length, { ...ledgerF, q: statQuery.value });
  toast(`已导出 ${def.title} ${rows.length} 行 XLSX`);
}
function exportStatLedger(): void {
  if (!ov.value) return;
  const q = statQuery.value.trim();
  const f = ledgerF;
  const hasExtra = !!(q || f.ws || f.from || f.to);
  const sheets: XlsxSheet[] = [];
  let total = 0;
  for (const x of LEDGER_TABS) {
    const def = LEDGER_DEFS[x.k];
    const rows = ledgerFilterObjs(x.k, false);
    if (hasExtra && !rows.length) continue;
    sheets.push({ name: safeSheetName(def.title), head: ledgerHead(x.k), rows: ledgerSheetRows(x.k, rows) });
    total += rows.length;
  }
  if (!sheets.length) {
    toast('当前筛选下暂无数据可导出');
    return;
  }
  const fileName = safeFileName(`MES_台账中心_全部台账_${exportRangeTag()}.xlsx`);
  downloadXlsx(fileName, sheets);
  logExport('ledger_all', fileName, sheets.length, total, { ws: f.ws, from: f.from, to: f.to, q });
  toast(`已导出全部台账 ${total} 行 XLSX（${sheets.length} 个 Sheet）`);
}

function onMountedInit(): void {
  load();
  window.addEventListener('keydown', onKeydown);
}
onMounted(onMountedInit);

function isPollPaused(): boolean {
  return (
    loading.value ||
    busy.value ||
    !!modal.value ||
    !!attnDetail.value ||
    Object.keys(inlineQty.value).length > 0 ||
    Object.keys(inlineReason.value).length > 0
  );
}

async function silentRefresh(): Promise<boolean> {
  if (isPollPaused()) return true;
  try {
    const data = await statsApi.overview();
    if (isPollPaused()) return true;
    ov.value = data;
    if (!rlDate.value) rlDate.value = data.date;
    if (loadError.value) loadError.value = '';
    return true;
  } catch {
    return false;
  }
}

useAutoRefresh(silentRefresh, { isPaused: isPollPaused });

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<template>
  <PcShell :role-name="roleName" mode-text="PC">
    <div v-if="loading" class="st-page"><div class="st-loading">正在加载统计工作台数据…</div></div>
    <div v-else-if="loadError" class="st-page">
      <div class="st-empty">
        <b>统计工作台加载失败</b><span>{{ loadError }}</span>
        <div class="st-empty-actions"><button class="btn sm primary" type="button" @click="load">重试</button></div>
      </div>
    </div>
    <div v-else-if="ov" class="st-page" :class="{ 'st-subpage': activeTab !== 'work' }">
      <!-- 统计工作台 Hero -->
      <template v-if="activeTab === 'work'">
        <div class="st-hero">
          <div class="st-hero-main">
            <div class="st-eyebrow">统计工作台 · PC 端</div>
            <h2>统计复核与台账</h2>
            <div class="st-hero-sub">{{ ov.user.name }} · 统计员 · 业务日期 {{ shortDate }} · 数据截至 {{ ov.now }}</div>
          </div>
          <div class="st-hero-side">
            <span class="st-date-chip">业务日期 <b>{{ shortDate }}</b></span>
            <span class="st-hero-pill locked">按单复核封存</span>
            <span class="st-hero-pill" :class="{ attn: metrics.pending > 0 }">待复核 {{ metrics.pending }} 张</span>
          </div>
        </div>
        <div class="st-kpis">
          <div class="st-kpi st-kpi-link" :class="metrics.pending ? 'attn' : 'ok'" data-st-kpi="review" role="button" tabindex="0" title="点击查看待复核报工" @click="gotoReview" @keydown.enter="gotoReview">
            <div class="st-kpi-top"><span>待复核报工</span><span class="st-kpi-ico">复</span></div>
            <div class="st-kpi-v">{{ metrics.pending }}</div>
            <div class="st-kpi-d">已复核 {{ metrics.reviewed }} 张 · 复核后按单封存</div>
          </div>
          <div class="st-kpi st-kpi-link" data-st-kpi="output" role="button" tabindex="0" title="点击查看生产日报" @click="openLedger('daily')" @keydown.enter="openLedger('daily')">
            <div class="st-kpi-top"><span>合格产出（已复核）</span><span class="st-kpi-ico">产</span></div>
            <div class="st-kpi-v">{{ metrics.reviewedQualified }}</div>
            <div class="st-kpi-d">已复核封存 {{ metrics.reviewedQualified }} 件 · 未复核在途 {{ metrics.unreviewedQualified }} 件（{{ metrics.unreviewedReports }} 张）</div>
          </div>
          <div class="st-kpi st-kpi-link" :class="metrics.todo ? 'attn' : 'ok'" data-st-kpi="todo" role="button" tabindex="0" title="点击直达待办或待确认报工" @click="gotoTodoTarget" @keydown.enter="gotoTodoTarget">
            <div class="st-kpi-top"><span>待办提醒</span><span class="st-kpi-ico">办</span></div>
            <div class="st-kpi-v">{{ metrics.todo }}</div>
            <div class="st-kpi-d">未关闭异常 {{ metrics.openEx }} 条 · 待复核 {{ metrics.pending }} 张 · 待确认 {{ metrics.pendingLeader }} 张（仅提示）</div>
          </div>
          <div class="st-kpi st-kpi-link" :class="metrics.reviewed ? 'ok' : ''" data-st-kpi="reviewed" role="button" tabindex="0" title="查看已复核报工" @click="gotoReviewReviewed" @keydown.enter="gotoReviewReviewed">
            <div class="st-kpi-top"><span>已复核报工</span><span class="st-kpi-ico">封</span></div>
            <div class="st-kpi-v">{{ metrics.reviewed }}</div>
            <div class="st-kpi-d">{{ shortDate }} · 复核后按单封存，改数由统计员直接留痕</div>
          </div>
        </div>
      </template>

      <!-- 子页紧凑条 -->
      <div v-else class="st-compact-bar" :data-st-compact="activeTab">
        <div>
          <div class="st-eyebrow">统计工作台 · PC 端</div>
          <b>{{ activeTab === 'review' ? '报工复核' : activeTab === 'report' ? '报工台账' : activeTab === 'attendance' ? '车间考勤' : '台账中心' }}</b>
        </div>
        <div class="st-compact-meta">
          <span>业务日期 <b>{{ shortDate }}</b></span>
          <span>待班组长确认 <b>{{ metrics.pendingLeader }}</b></span>
          <span>待复核 <b>{{ metrics.pending }}</b></span>
        </div>
      </div>

      <!-- 主导航 -->
      <nav class="st-tabs-wrap" role="tablist" aria-label="统计功能导航">
        <button
          v-for="t in TABS"
          :key="t.k"
          class="st-tab"
          :class="{ on: activeTab === t.k }"
          :data-st-tab="t.k"
          role="tab"
          :aria-selected="activeTab === t.k"
          type="button"
          @click="goTab(t.k)"
        >
          {{ t.n }}
          <span v-if="t.k === 'review' && metrics.pending" class="st-tab-badge">{{ metrics.pending }}</span>
        </button>
      </nav>

      <!-- ================= 工作台 ================= -->
      <div v-if="activeTab === 'work'" class="st-wb-grid">
        <div class="st-wb-col">
          <section class="st-card">
            <div class="st-card-head">
              <div><h3>今日待办</h3></div>
              <span class="st-pill" :class="metrics.todo ? 'attn' : 'ok'">待办 <b>{{ metrics.todo }}</b> · 待班组长确认 <b>{{ metrics.pendingLeader }}</b></span>
            </div>
            <div v-if="!todoPending.length && !todoOpenEx.length && !todoWaiting.length" class="st-empty">
              <b>今日暂无待复核与异常事项</b>
              <div class="st-empty-actions"><button class="btn sm" type="button" @click="openLedger('all')">查看台账中心</button></div>
            </div>
            <div v-else class="st-todo-list">
              <div v-for="r in todoPending.slice(0, 3)" :key="r.id" class="st-todo pending" data-st-todo="review">
                <div class="st-todo-ico">复</div>
                <div class="st-todo-main">
                  <b>{{ r.no }} · {{ r.owner }} · {{ r.productLabel }}</b>
                  <small>{{ r.processName }} · 总报 {{ r.total }} 件 · 次品 {{ r.defect }} · 工时 {{ r.hours }} h{{ r.owe ? ` · 欠数：${r.owe}` : '' }}</small>
                </div>
                <div class="st-todo-side">
                  <span class="st-todo-count">{{ r.total }}</span>
                  <button class="btn sm primary" type="button" @click="gotoReview">去复核</button>
                </div>
              </div>
              <div v-if="todoPending.length > 3" class="st-todo-more" data-st-todo-more="review">
                <small>另有 {{ todoPending.length - 3 }} 张待复核报工</small>
                <button class="btn sm" type="button" @click="gotoReview">查看全部待复核</button>
              </div>
              <div v-for="e in todoOpenEx.slice(0, 3)" :key="e.id" class="st-todo info-only" data-st-todo="exception">
                <div class="st-todo-ico">异</div>
                <div class="st-todo-main">
                  <b>{{ e.no }} · {{ e.type }} · 影响 {{ e.impact || 0 }} 件</b>
                  <small>{{ e.note || '未填写说明' }}</small>
                </div>
                <div class="st-todo-side">
                  <span class="st-pill danger">未关闭</span>
                  <button class="btn sm" type="button" @click="openLedger('exception')">看异常清单</button>
                </div>
              </div>
              <div v-if="todoOpenEx.length > 3" class="st-todo-more" data-st-todo-more="exception">
                <small>另有 {{ todoOpenEx.length - 3 }} 条未关闭异常</small>
                <button class="btn sm" type="button" @click="openLedger('exception')">查看异常清单</button>
              </div>
              <div v-if="todoWaiting.length && (todoPending.length || todoOpenEx.length)" class="st-todo-divider" data-st-todo-divider="leader"><span>等待班组长确认</span></div>
              <div v-for="r in todoWaiting.slice(0, 3)" :key="r.id" class="st-todo info-only" data-st-todo="leader">
                <div class="st-todo-ico">等</div>
                <div class="st-todo-main">
                  <b>{{ r.no }} · {{ r.owner }} · {{ r.productLabel }}</b>
                  <small>{{ r.processName }} · 总报 {{ r.total }} 件 · {{ r.statusLabel }}</small>
                </div>
                <div class="st-todo-side">
                  <span class="st-todo-count">{{ r.total }}</span>
                  <button class="btn sm" type="button" @click="gotoReviewLeader">查看等待中</button>
                </div>
              </div>
              <div v-if="todoWaiting.length > 3" class="st-todo-more" data-st-todo-more="leader">
                <small>另有 {{ todoWaiting.length - 3 }} 张待班组长确认</small>
                <button class="btn sm" type="button" @click="gotoReviewLeader">查看全部</button>
              </div>
            </div>
          </section>
          <section class="st-card">
            <div class="st-card-head">
              <div><h3>今日车间产出</h3></div>
              <button class="btn sm" type="button" @click="openLedger('daily')">生产日报</button>
            </div>
            <div class="st-ws-grid">
              <div
                v-for="w in wsCards"
                :key="w.ws"
                class="st-ws st-ws-link"
                :data-st-ws-card="w.ws"
                role="button"
                tabindex="0"
                :title="`查看${w.ws}车间生产日报`"
                @click="openLedger('daily', w.ws)"
                @keydown.enter="openLedger('daily', w.ws)"
              >
                <div class="st-ws-top">
                  <div class="st-ws-title"><span class="st-ws-dot" :class="{ bb: w.i }"></span>{{ w.ws }}车间</div>
                  <div class="st-ws-num"><b>{{ w.reviewedQualified }}</b>/ {{ w.plan }} 件已复核合格</div>
                </div>
                <div class="st-progress" :class="{ bb: w.i }"><span :style="{ width: w.pct + '%' }"></span></div>
                <div class="st-ws-meta">
                  <span>达成 <b>{{ w.pct }}%</b></span>
                  <span>未复核 <b>{{ w.unreviewedQualified }}</b></span>
                  <span>次品 <b>{{ w.defects }}</b></span>
                  <span>在办任务 <b>{{ w.open }}</b></span>
                  <span>已完成 <b>{{ w.done }}</b></span>
                  <span>在产排产 <b>{{ w.activeSched }}</b></span>
                </div>
              </div>
            </div>
          </section>
        </div>
        <aside class="st-wb-col">
          <section class="st-lock-card">
            <div class="st-side-kicker">FLOW · 按单封存</div>
            <div class="st-lock-head">
              <h3>报工复核进度</h3>
              <span class="st-pill" :class="metrics.reviewed ? 'ok' : 'attn'">已复核 {{ metrics.reviewed }} 张</span>
            </div>
            <div class="st-lock-date">{{ shortDate }}</div>
            <div class="st-check-list">
              <div class="st-check" :class="metrics.openTasks ? 'warn' : 'ok'">
                <span class="st-check-ico">{{ metrics.openTasks ? '!' : '✓' }}</span><span>未结任务（进行中 / 待总报）</span><b>{{ metrics.openTasks }}</b>
              </div>
              <div class="st-check" :class="metrics.pendingLeader ? 'info' : 'ok'">
                <span class="st-check-ico">{{ metrics.pendingLeader ? '…' : '✓' }}</span><span>待班组长确认</span><b>{{ metrics.pendingLeader }}</b>
              </div>
              <div class="st-check" :class="metrics.pending ? 'warn' : 'ok'">
                <span class="st-check-ico">{{ metrics.pending ? '!' : '✓' }}</span><span>待统计复核</span><b>{{ metrics.pending }}</b>
              </div>
              <div class="st-check" :class="metrics.reviewed || metrics.pending ? 'ok' : 'info'">
                <span class="st-check-ico">{{ metrics.reviewed ? '✓' : '·' }}</span><span>已复核</span><b>{{ metrics.reviewed }}</b>
              </div>
            </div>
          </section>
          <section class="st-card">
            <div class="st-card-head">
              <div><h3>今日出勤</h3></div>
              <button class="btn sm" type="button" @click="gotoAttendance">查看考勤</button>
            </div>
            <div class="st-mini-stats">
              <div><span>已开工</span><b>{{ attnSummary.started }} / {{ attnSummary.total }}</b></div>
              <div><span>上班中</span><b>{{ attnSummary.on }}</b></div>
              <div><span>已下班</span><b>{{ attnSummary.off }}</b></div>
            </div>
          </section>
        </aside>
      </div>

      <!-- ================= 报工复核 ================= -->
      <section v-else-if="activeTab === 'review'" class="st-card">
        <div class="st-card-head">
          <div><h3>报工复核</h3></div>
          <button class="btn sm" type="button" @click="gotoWork">返回工作台</button>
        </div>
        <div class="st-filters">
          <button
            v-for="d in reviewFilterDefs"
            :key="d.k"
            class="st-fchip"
            :class="{ on: reviewFilter === d.k }"
            :data-st-review-filter="d.k"
            type="button"
            @click="setReviewFilter(d.k)"
          >{{ d.n }} <b>{{ reviewFilterCounts[d.k] }}</b></button>
          <span class="spacer"></span>
          <span class="st-pill">待确认 <b>{{ metrics.pendingLeader }}</b> · 待复核 <b>{{ metrics.pending }}</b></span>
        </div>
        <div class="st-filterbar" data-st-review-filters>
          <label class="st-field"><span>车间</span>
            <select data-st-review-ws :value="reviewWs" @change="reviewWs = valOf($event)">
              <option value="">全部车间</option>
              <option value="超焊">超焊车间</option>
              <option value="板包">板包车间</option>
            </select>
          </label>
          <label class="st-field"><span>风险</span>
            <select data-st-review-risk :value="reviewRisk" @change="setReviewRiskFromEvent($event)">
              <option v-for="x in reviewRiskOptions" :key="x.k" :value="x.k">{{ x.n }}</option>
            </select>
          </label>
          <button v-if="reviewExtra" class="btn sm" type="button" data-st-review-reset @click="resetReviewFilters">重置筛选</button>
        </div>
        <div class="st-toolbar">
          <form class="st-search" @submit.prevent="applySearch">
            <input v-model="searchDraft" placeholder="搜索报工单 / 员工 / 任务 / 工序" aria-label="搜索当前页数据" />
            <button class="btn sm" type="submit">筛选</button>
            <button v-if="statQuery" class="btn sm" type="button" @click="clearSearch">清除</button>
          </form>
          <span class="st-count">
            <template v-if="statQuery">当前筛选命中 <b>{{ reviewRows.length }}</b> / {{ reviewFiltered.length }} 张</template>
            <template v-else-if="reviewExtra">筛选命中 <b>{{ reviewRows.length }}</b> / {{ reviewAllStatus.length }} 张</template>
            <template v-else>共 <b>{{ reviewRows.length }}</b> 张</template>
          </span>
        </div>
        <div v-if="reviewShowBatch" class="st-batch-bar" data-st-batch="review">
          <div><b>无照片、无异常普通单 {{ reviewEligible.length }} 张</b></div>
          <button type="button" class="btn sm primary" @click="openBatchModal">批量复核 {{ reviewEligible.length }} 张</button>
        </div>

        <template v-if="reviewRows.length">
          <div class="st-rep-list">
            <article
              v-for="r in reviewPageRows"
              :key="r.id"
              class="st-rep"
              :data-st-report="r.no"
              :data-st-status="r.status"
              :data-st-risk="reportTriage(r).kind"
            >
              <div class="st-rep-head">
                <div class="st-rep-title">
                  <span class="st-rep-no">{{ r.no }}</span>
                  <span class="pill" :class="statusPillClass(r.statusLabel)">{{ r.statusLabel }}</span>
                  <span v-if="reportTriage(r).kind !== 'normal'" class="st-tag" :class="reportTriage(r).rank <= 1 ? 'danger' : reportTriage(r).rank <= 3 ? 'warn' : 'info'">{{ reportTriage(r).label }}</span>
                  <span class="st-rep-owner">{{ r.owner }}</span>
                </div>
                <div class="st-rep-meta">{{ r.ws }}车间 · {{ r.date.slice(5) }} · 任务 {{ r.taskNo }}</div>
              </div>
              <div class="st-rep-meta" style="margin-top: 4px">{{ r.productLabel }} · {{ r.processName }}</div>
              <div class="st-rep-body">
                <div class="st-metric"><span>总报</span><b>{{ r.total }}<small>件</small></b></div>
                <div class="st-metric"><span>次品（现行）</span><b>{{ r.defect }}<small>件</small></b></div>
                <div class="st-metric"><span>工时</span><b>{{ Number(r.hours).toFixed(1) }}<small>h</small></b></div>
                <div class="st-metric"><span>任务需求</span><b>{{ taskQty(r.taskId) }}<small v-if="taskQty(r.taskId) !== '—'">件</small></b></div>
              </div>
              <div class="st-rep-notes">
                <template v-if="r.photoRequired">
                  <span v-if="r.photoChecked" class="st-tag ok">计数器照片已核对{{ r.photoCheckedBy ? ` · ${r.photoCheckedBy} ${r.photoCheckedAt}` : '' }}</span>
                  <span v-else class="st-tag warn">计数器照片待核对</span>
                </template>
                <span v-if="r.defectHold > 0" class="st-tag danger">退回待重报 {{ r.defectHold }} 件 · 重报前不能复核封存</span>
                <span v-if="r.owe" class="st-tag warn">欠数：{{ r.owe }}</span>
                <span v-if="r.exCode" class="st-tag warn">异常：{{ r.exCode }} {{ r.exMin || 0 }} 分 · {{ r.exProc || '—' }}</span>
                <span v-if="r.diff" class="st-tag warn">差异：{{ r.diff }}</span>
                <span v-if="r.editLog.length" class="st-tag info">已改数 {{ r.editLog.length }} 次 · 最近 {{ r.editLog[r.editLog.length - 1].from }} → {{ r.editLog[r.editLog.length - 1].to }}</span>
                <span v-if="!r.photoRequired && !r.defectHold && !r.owe && !r.exCode && !r.diff && !r.editLog.length" class="st-tag">无差异 / 欠数 / 异常</span>
              </div>

              <details v-if="r.editLog.length" class="st-log-detail" :data-st-log-detail="r.no">
                <summary>查看完整改数日志（{{ r.editLog.length }} 条）</summary>
                <div class="st-log-list">
                  <div v-for="(e, i) in r.editLog" :key="i" class="st-log-row" :data-st-log-row="i">
                    <span>{{ e.at || '—' }} · {{ e.by || '—' }}</span>
                    <span><b>{{ e.from }} → {{ e.to }}</b> · {{ e.why || e.reason || '—' }}</span>
                    <span class="st-tag">{{ /改数/.test(String(e.source || '')) ? '统计改数' : (e.source || '统计改数') }}</span>
                  </div>
                </div>
              </details>

              <details v-if="r.status === 'pending_stats_review'" class="st-inline-edit">
                <summary>统计改数（留痕）</summary>
                <div class="st-edit-grid">
                  <label class="st-edit-field"><span>改后总报</span>
                    <input
                      class="st-edit-input"
                      type="number"
                      min="0"
                      step="1"
                      :value="inlineQtyVal(r)"
                      :aria-label="`改后总报 ${r.no}`"
                      @input="setInlineQtyFromEvent(r, $event)"
                    />
                  </label>
                  <label class="st-edit-field wide"><span>改数原因（必填）</span>
                    <input
                      class="st-edit-reason"
                      :value="inlineReason[r.no] ?? ''"
                      placeholder="例如：复核实测差异"
                      :aria-label="`改数原因 ${r.no}`"
                      @input="setInlineReasonFromEvent(r, $event)"
                    />
                  </label>
                  <button class="btn sm" type="button" @click="saveInlineEdit(r)">保存改数</button>
                </div>
              </details>

              <div class="st-rep-foot">
                <template v-if="r.status === 'pending_stats_review'">
                  <div v-if="r.defectHold > 0" class="st-rep-note">任务有 {{ r.defectHold }} 件退回次品待员工重报，重报前不能复核封存</div>
                  <div class="st-rep-actions">
                    <button
                      v-if="r.defectHold > 0"
                      class="btn sm primary"
                      type="button"
                      disabled
                      :title="`退回待重报 ${r.defectHold} 件，员工重报后再复核封存`"
                    >复核通过</button>
                    <button v-else class="btn sm primary" type="button" @click="reviewReport(r)">复核通过</button>
                    <button class="btn sm danger" type="button" @click="askStatReturn(r)">退回</button>
                  </div>
                </template>
                <template v-else-if="r.status === 'reviewed'">
                  <div class="st-rep-actions"><button class="btn sm" type="button" @click="openChangeModal(r)">统计改数</button></div>
                </template>
              </div>
            </article>
          </div>
          <div class="st-pager" data-st-pager="review">
            <span>共 <b>{{ reviewRows.length }}</b> 条 · 第 <b>{{ reviewPageClamped }}</b> / {{ reviewPages }} 页</span>
            <span class="spacer"></span>
            <label>每页
              <select :value="reviewSize" @change="setReviewSize(valOf($event))">
                <option v-for="n in [10, 20, 50]" :key="n" :value="n">{{ n }} 条/页</option>
              </select>
            </label>
            <button class="btn sm" type="button" :disabled="reviewPageClamped <= 1" @click="setReviewPage(reviewPageClamped - 1)">上一页</button>
            <button class="btn sm" type="button" :disabled="reviewPageClamped >= reviewPages" @click="setReviewPage(reviewPageClamped + 1)">下一页</button>
          </div>
        </template>
        <div v-else-if="statQuery" class="st-empty">
          <b>当前筛选下暂无匹配记录</b><span>试试清空搜索词或切换状态筛选。</span>
          <div class="st-empty-actions">
            <button class="btn sm" type="button" @click="clearSearch">清除搜索</button>
            <button v-if="reviewExtra" class="btn sm" type="button" @click="resetReviewFilters">清除筛选</button>
          </div>
        </div>
        <div v-else-if="reviewExtra" class="st-empty">
          <b>当前筛选下暂无匹配记录</b><span>试试重置车间或风险筛选。</span>
          <div class="st-empty-actions"><button class="btn sm" type="button" @click="resetReviewFilters">清除筛选</button></div>
        </div>
        <div v-else class="st-empty">
          <b>{{ reviewEmpty[0] }}</b><span>{{ reviewEmpty[1] }}</span>
        </div>
      </section>

      <!-- ================= 报工台账 ================= -->
      <template v-else-if="activeTab === 'report'">
        <section class="st-card" data-st-rep-daily>
          <div class="st-card-head">
            <div><h3>报工台账</h3></div>
            <span class="st-pill">{{ rlDate }} · 当日 <b>{{ reportDayRows.length }}</b> 条</span>
          </div>
          <div class="st-ledger-tools">
            <div class="st-toolbar">
              <form class="st-search" @submit.prevent="applySearch">
                <input v-model="searchDraft" placeholder="搜索报工台账当前日期数据" aria-label="搜索报工台账当前日期数据" />
                <button class="btn sm" type="submit">筛选</button>
                <button v-if="statQuery" class="btn sm" type="button" @click="clearSearch">清除</button>
              </form>
              <span class="st-count">
                <template v-if="reportDayActive">当前筛选命中 <b>{{ reportRows.length }}</b> / 当日共 <b>{{ reportDayRows.length }}</b> 行</template>
                <template v-else>当日共 <b>{{ reportRows.length }}</b> 行</template>
              </span>
              <span class="spacer"></span>
              <button class="btn primary sm" type="button" data-st-rep-export @click="exportStatReportLedger">导出报工台账 XLSX</button>
            </div>
          </div>
          <div class="st-filterbar" data-st-rep-filters>
            <label class="st-field"><span>日期（默认当天）</span>
              <input type="date" data-st-rep-date :value="rlDate" @change="setRlDate(valOf($event))" />
            </label>
            <label class="st-field"><span>车间</span>
              <select data-st-rep-ws :value="rlWs" @change="rlWs = valOf($event)">
                <option value="">全部车间</option>
                <option value="超焊">超焊车间</option>
                <option value="板包">板包车间</option>
              </select>
            </label>
            <label class="st-field"><span>状态</span>
              <select data-st-rep-status :value="rlStatus" @change="rlStatus = valOf($event)">
                <option value="">全部状态</option>
                <option v-for="s in reportStatusOptions" :key="s" :value="s">{{ s }}</option>
              </select>
            </label>
            <button class="btn sm" type="button" data-st-rep-reset @click="resetReportLedger">重置筛选</button>
            <button class="btn sm" type="button" data-st-rep-today @click="reportGoToday">回到当天</button>
          </div>
          <div v-if="!reportRows.length && reportDayActive" class="st-empty-actions" style="justify-content: flex-start; margin: -4px 0 10px">
            <button class="btn sm" type="button" @click="resetReportLedger">清除筛选与搜索</button>
          </div>
          <div class="st-table">
            <table style="min-width: 1500px">
              <thead><tr><th v-for="h in REPORT_HEAD" :key="h">{{ h }}</th></tr></thead>
              <tbody>
                <tr v-for="o in rlPageRows" :key="o.reportNo">
                  <td v-for="c in REPORT_COLS" :key="c.key" :class="{ num: c.num }">{{ cell(o, c.key) }}</td>
                </tr>
                <tr v-if="!rlPageRows.length">
                  <td :colspan="REPORT_COLS.length" class="empty">{{ reportDayRows.length ? '当前筛选下暂无记录' : '当前日期暂无报工记录' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="reportRows.length" class="st-pager" data-st-pager="rep">
            <span>共 <b>{{ reportRows.length }}</b> 条 · 第 <b>{{ rlPageClamped }}</b> / {{ rlPages }} 页</span>
            <span class="spacer"></span>
            <label>每页
              <select :value="rlSize" @change="setRlSizeFromEvent($event)">
                <option v-for="n in [10, 20, 50]" :key="n" :value="n">{{ n }} 条/页</option>
              </select>
            </label>
            <button class="btn sm" type="button" :disabled="rlPageClamped <= 1" @click="rlPage = rlPageClamped - 1">上一页</button>
            <button class="btn sm" type="button" :disabled="rlPageClamped >= rlPages" @click="rlPage = rlPageClamped + 1">下一页</button>
          </div>
        </section>

        <section class="st-card" data-st-rep-history>
          <div class="st-card-head">
            <div><h3>历史报工总表</h3></div>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
              <span class="st-pill">已累计 <b>{{ reportHistoryDays.length }}</b> 天 · <b>{{ reportLedgerAll.length }}</b> 条报工记录</span>
              <button class="btn primary sm" type="button" data-st-rep-export-master @click="exportStatReportMaster">导出历史总表 XLSX</button>
            </div>
          </div>
          <div class="st-table">
            <table style="min-width: 1500px">
              <thead><tr><th v-for="h in REPORT_HEAD" :key="h">{{ h }}</th></tr></thead>
              <tbody>
                <tr v-for="o in reportLedgerAll" :key="o.reportNo" :data-st-rep-history-row="o.reportNo">
                  <td v-for="c in REPORT_COLS" :key="c.key" :class="{ num: c.num }">{{ cell(o, c.key) }}</td>
                </tr>
                <tr v-if="!reportLedgerAll.length"><td :colspan="REPORT_COLS.length" class="empty">暂无历史报工记录</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <!-- ================= 车间考勤 ================= -->
      <template v-else-if="activeTab === 'attendance'">
        <section class="st-card">
          <div class="st-card-head">
            <div><h3>车间考勤管理</h3></div>
            <span class="st-pill">共 <b>{{ attnScope.length }}</b> 人</span>
          </div>
          <div class="st-filters">
            <button class="st-fchip" :class="{ on: !attnWs }" data-st-attn-ws="" type="button" @click="setAttnWs('')">全部车间 <b>{{ attnAll.length }}</b></button>
            <button v-for="x in attnWsCounts" :key="x.ws" class="st-fchip" :class="{ on: attnWs === x.ws }" :data-st-attn-ws="x.ws" type="button" @click="setAttnWs(x.ws)">{{ x.ws }} <b>{{ x.count }}</b></button>
            <span class="spacer"></span>
            <span class="st-pill">业务日期 <b>{{ shortDate }}</b></span>
          </div>
          <div class="st-filterbar" data-st-attn-filters>
            <label class="st-field"><span>状态</span>
              <select data-st-attn-status :value="attnStatus" @change="setAttnStatus(valOf($event))">
                <option value="">全部状态</option>
                <option v-for="s in attnStatusOptions" :key="s" :value="s">{{ s }}</option>
              </select>
            </label>
            <form class="st-search" @submit.prevent="attnPage = 1">
              <input v-model="attnQuery" data-st-attn-search placeholder="搜索姓名 / 工号" aria-label="搜索考勤姓名或工号" />
              <button class="btn sm" type="submit">搜索</button>
              <button v-if="attnQuery" class="btn sm" type="button" @click="attnQuery = ''">清除</button>
            </form>
            <span class="spacer"></span>
            <button class="btn primary sm" type="button" data-st-attn-export @click="exportStatAttendance">导出车间考勤 XLSX</button>
          </div>
          <div class="st-attn-kpis">
            <div class="st-akpi"><span>应到人数</span><b>{{ attnMetrics.total }}</b><small>未开工 {{ attnMetrics.idle }} 人</small></div>
            <div class="st-akpi"><span>上班中</span><b>{{ attnMetrics.on }}</b><small>休息中 {{ attnMetrics.rest }} 人</small></div>
            <div class="st-akpi"><span>已下班</span><b>{{ attnMetrics.off }}</b><small>已开工合计 {{ attnMetrics.started }} 人</small></div>
            <div class="st-akpi"><span>有效工时合计</span><b>{{ attnMetrics.hours.toFixed(1) }} <small style="display: inline; font-size: 13px">h</small></b></div>
          </div>
          <div class="st-table">
            <table style="min-width: 1080px">
              <thead>
                <tr><th>车间</th><th>姓名</th><th>工号</th><th>角色</th><th>状态</th><th>上班</th><th>下班</th><th>有效工时</th><th>休息</th><th>时段明细</th></tr>
              </thead>
              <tbody>
                <tr v-for="r in attnPageRows" :key="r.userId" :data-st-attn-row="r.name">
                  <td>{{ r.ws }}</td>
                  <td><b>{{ r.name }}</b></td>
                  <td class="num">{{ r.employeeNo }}</td>
                  <td>{{ r.roleLabel }}</td>
                  <td><span class="pill" :class="statusPillClass(r.statusLabel)">{{ r.statusLabel }}</span></td>
                  <td class="num">{{ r.start }}</td>
                  <td class="num">{{ r.end }}</td>
                  <td>
                    <div class="st-hours-cell">
                      <b>{{ r.effH.toFixed(1) }} h</b>
                      <span class="st-hours-bar"><i :style="{ width: attnPct(r) + '%' }"></i></span>
                    </div>
                  </td>
                  <td class="num">{{ Math.round(r.rest) }} 分</td>
                  <td>
                    <div class="st-attn-shift">
                      <template v-if="attnSegsList(r).length">
                        <template v-for="(s, i) in attnSegsList(r)" :key="i">{{ s }}<br /></template>
                      </template>
                      <template v-else>—</template>
                    </div>
                    <button type="button" class="btn sm" :data-st-attn-detail="r.name" @click="openAttnDetail(r)">时段明细</button>
                  </td>
                </tr>
                <tr v-if="!attnPageRows.length">
                  <td colspan="10" class="empty">{{ attnQuery.trim() || attnStatus ? '当前筛选下暂无考勤记录' : '当前车间暂无考勤记录' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="attnRowsFiltered.length" class="st-pager" data-st-pager="attn">
            <span>共 <b>{{ attnRowsFiltered.length }}</b> 条 · 第 <b>{{ attnPageClamped }}</b> / {{ attnPages }} 页</span>
            <span class="spacer"></span>
            <label>每页
              <select :value="attnSize" @change="setAttnSize(valOf($event))">
                <option v-for="n in [10, 20, 50]" :key="n" :value="n">{{ n }} 条/页</option>
              </select>
            </label>
            <button class="btn sm" type="button" :disabled="attnPageClamped <= 1" @click="setAttnPage(attnPageClamped - 1)">上一页</button>
            <button class="btn sm" type="button" :disabled="attnPageClamped >= attnPages" @click="setAttnPage(attnPageClamped + 1)">下一页</button>
          </div>
        </section>

        <section class="st-card" data-st-attn-history>
          <div class="st-card-head">
            <div><h3>历史考勤总表</h3></div>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
              <span class="st-pill">已累计 <b>{{ attnHistoryDays }}</b> 天 · <b>{{ attnHistoryTotal }}</b> 条人员日记录</span>
              <button class="btn primary sm" type="button" data-st-attn-export-master @click="exportStatAttendanceMaster">导出历史总表 XLSX</button>
            </div>
          </div>
          <div class="st-table">
            <table style="min-width: 900px">
              <thead>
                <tr><th>日期</th><th>车间</th><th>记录数</th><th>已出勤</th><th>未到岗</th><th>出勤率</th><th>休息合计</th><th>有效工时合计</th><th>任务工时合计</th></tr>
              </thead>
              <tbody>
                <tr v-for="g in attnHistoryGroups" :key="`${g.day}-${g.ws}`" :data-st-attn-history-row="`${g.day}-${g.ws}`">
                  <td><b>{{ g.day }}</b></td>
                  <td>{{ g.ws }}</td>
                  <td class="num">{{ g.count }}</td>
                  <td class="num">{{ g.started }}</td>
                  <td class="num">{{ g.idle }}</td>
                  <td class="num">{{ g.rate }}%</td>
                  <td class="num">{{ Math.round(g.rest) }} 分</td>
                  <td class="num">{{ g.eff.toFixed(1) }} h</td>
                  <td class="num">{{ g.task.toFixed(1) }} h</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <!-- ================= 台账中心 ================= -->
      <section v-else-if="activeTab === 'ledgers'" class="st-card">
        <div class="st-card-head">
          <div><h3>台账中心</h3></div>
          <span class="st-pill">台账 <b>6</b> 张</span>
        </div>
        <div class="st-ledger-tabs">
          <button class="st-lt all" :class="{ on: ledgerTab === 'all' }" data-st-ledger="all" type="button" @click="setLedger('all')">全部台账<em>{{ ledgerTabTotal }}</em></button>
          <button
            v-for="x in LEDGER_TABS"
            :key="x.k"
            class="st-lt"
            :class="{ on: ledgerTab === x.k }"
            :data-st-ledger="x.k"
            type="button"
            @click="setLedger(x.k)"
          >{{ x.n }}<em>{{ ledgerCounts[x.k] ?? 0 }}</em></button>
        </div>

        <template v-if="ledgerTab === 'all'">
          <div class="st-ledger-tools">
            <div class="st-toolbar">
              <form class="st-search" @submit.prevent="applySearch">
                <input v-model="searchDraft" placeholder="搜索六张台账，如员工 / 任务 / 异常 / 原因" aria-label="搜索六张台账" />
                <button class="btn sm" type="submit">筛选</button>
                <button v-if="statQuery" class="btn sm" type="button" @click="clearSearch">清除</button>
              </form>
              <span class="st-count">
                <template v-if="ledgerAllFilter">筛选命中 <b>{{ ledgerTabTotal }}</b> 条</template>
                <template v-else>共 <b>{{ ledgerTabTotal }}</b> 条记录</template>
              </span>
              <span class="spacer"></span>
              <button class="btn primary sm" type="button" data-st-export-full @click="exportStatLedger">导出全部台账 XLSX</button>
            </div>
          </div>
          <div class="st-filterbar" data-st-full-filters>
            <label class="st-field"><span>车间</span>
              <select data-st-full-ws :value="ledgerF.ws" @change="setLedgerF('ws', valOf($event))">
                <option value="">全部车间</option>
                <option value="超焊">超焊车间</option>
                <option value="板包">板包车间</option>
              </select>
            </label>
            <label class="st-field"><span>开始日期</span><input type="date" data-st-full-from :value="ledgerF.from" @change="setLedgerF('from', valOf($event))" /></label>
            <label class="st-field"><span>结束日期</span><input type="date" data-st-full-to :value="ledgerF.to" @change="setLedgerF('to', valOf($event))" /></label>
            <button class="btn sm" type="button" data-st-full-reset @click="resetLedgerF()">重置筛选</button>
          </div>
        </template>

        <template v-else>
          <div class="st-ledger-tools">
            <div class="st-toolbar">
              <form class="st-search" @submit.prevent="applySearch">
                <input v-model="searchDraft" :placeholder="`搜索${ledgerDef.title}当前数据`" :aria-label="`搜索${ledgerDef.title}`" />
                <button class="btn sm" type="submit">筛选</button>
                <button v-if="statQuery" class="btn sm" type="button" @click="clearSearch">清除</button>
              </form>
              <span class="st-count">
                <template v-if="statQuery.trim() || ledgerActive">当前筛选命中 <b>{{ ledgerRowsFiltered.length }}</b> / 共 <b>{{ ledgerObjsNow.length }}</b> 行</template>
                <template v-else>共 <b>{{ ledgerRowsFiltered.length }}</b> 行</template>
              </span>
              <span class="spacer"></span>
              <button class="btn primary sm" type="button" :data-st-export-ledger="ledgerTab" @click="exportStatKind(ledgerTab)">导出{{ ledgerDef.title }} XLSX</button>
            </div>
          </div>
          <div class="st-filterbar" data-st-ledger-filters>
            <label class="st-field"><span>车间</span>
              <select data-st-ledger-ws :value="ledgerF.ws" @change="setLedgerF('ws', valOf($event))">
                <option value="">全部车间</option>
                <option value="超焊">超焊车间</option>
                <option value="板包">板包车间</option>
              </select>
            </label>
            <label class="st-field"><span>开始日期</span><input type="date" data-st-ledger-from :value="ledgerF.from" @change="setLedgerF('from', valOf($event))" /></label>
            <label class="st-field"><span>结束日期</span><input type="date" data-st-ledger-to :value="ledgerF.to" @change="setLedgerF('to', valOf($event))" /></label>
            <label class="st-field"><span>状态</span>
              <select data-st-ledger-status :value="ledgerF.status" @change="setLedgerF('status', valOf($event))">
                <option value="">全部状态</option>
                <option v-for="s in ledgerStatusOptions" :key="s" :value="s">{{ s }}</option>
              </select>
            </label>
            <template v-if="ledgerTab === 'material'">
              <label class="st-field"><span>方向</span>
                <select data-st-ledger-dir :value="ledgerF.dir" @change="setLedgerF('dir', valOf($event))">
                  <option value="">全部方向</option>
                  <option v-for="s in ledgerDirOptions" :key="s" :value="s">{{ s }}</option>
                </select>
              </label>
              <label class="st-field"><span>WMS录入</span>
                <select data-st-ledger-wms :value="ledgerF.wms" @change="setLedgerF('wms', valOf($event))">
                  <option value="">全部</option>
                  <option v-for="s in ledgerWmsOptions" :key="s" :value="s">{{ s }}</option>
                </select>
              </label>
            </template>
            <template v-if="ledgerTab === 'quality'">
              <label class="st-field"><span>记录类型</span>
                <select data-st-ledger-type :value="ledgerF.type" @change="setLedgerF('type', valOf($event))">
                  <option value="">全部类型</option>
                  <option v-for="s in ledgerTypeOptions" :key="s" :value="s">{{ s }}</option>
                </select>
              </label>
            </template>
            <button class="btn sm" type="button" data-st-ledger-reset @click="resetLedgerF()">重置筛选</button>
          </div>
          <div v-if="!ledgerRowsFiltered.length && (statQuery.trim() || ledgerActive)" class="st-empty-actions" style="justify-content: flex-start; margin: -4px 0 10px">
            <button class="btn sm" type="button" @click="resetLedgerF()">清除筛选与搜索</button>
          </div>
          <div class="st-table">
            <table :style="{ minWidth: ledgerDef.minw + 'px' }">
              <thead><tr><th v-for="c in ledgerDef.cols" :key="c.key">{{ c.label }}</th></tr></thead>
              <tbody>
                <tr v-for="(row, ri) in ledgerPageRows" :key="ri">
                  <td v-for="c in ledgerDef.cols" :key="c.key" :class="{ num: c.num }">{{ cellText(row, c.key) }}</td>
                </tr>
                <tr v-if="!ledgerPageRows.length"><td :colspan="ledgerDef.cols.length" class="empty">当前筛选下暂无记录</td></tr>
              </tbody>
            </table>
          </div>
          <div v-if="ledgerRowsFiltered.length" class="st-pager" data-st-pager="ledger">
            <span>共 <b>{{ ledgerRowsFiltered.length }}</b> 条 · 第 <b>{{ ledgerPageClamped }}</b> / {{ ledgerPages }} 页</span>
            <span class="spacer"></span>
            <label>每页
              <select :value="ledgerSize" @change="setLedgerSize(valOf($event))">
                <option v-for="n in [10, 20, 50]" :key="n" :value="n">{{ n }} 条/页</option>
              </select>
            </label>
            <button class="btn sm" type="button" :disabled="ledgerPageClamped <= 1" @click="setLedgerPage(ledgerPageClamped - 1)">上一页</button>
            <button class="btn sm" type="button" :disabled="ledgerPageClamped >= ledgerPages" @click="setLedgerPage(ledgerPageClamped + 1)">下一页</button>
          </div>
        </template>
      </section>

      <!-- ================= 统计改数弹层 ================= -->
      <div v-if="changeModal && changeReport" class="st-modal-mask" @click.self="closeModal">
        <div class="st-modal" role="dialog" aria-modal="true" aria-label="统计改数">
          <div class="st-modal-head">
            <div><h3>统计改数</h3></div>
            <button class="st-modal-x" type="button" @click="closeModal" aria-label="关闭">×</button>
          </div>
          <div class="st-modal-body">
            <div class="st-modal-info">
              <div><span>报工单 / 员工</span><b>{{ changeReport.no }} · {{ changeReport.owner }}</b></div>
              <div><span>任务 / 工序</span><b>{{ changeReport.taskNo }} · {{ changeReport.processName }}</b></div>
            </div>
            <div class="st-modal-field">
              <label for="stChangeTo">改后总报（件，当前 {{ changeReport.total }}）</label>
              <input
                id="stChangeTo"
                :value="changeModal.to"
                type="number"
                :min="changeInfo.floor"
                step="1"
                @input="onChangeTo($event)"
              />
            </div>
            <div class="st-change-floor" :class="{ danger: changeInfo.low }">
              改数下限 <b>{{ changeInfo.floor }}</b> 件 = 已报次品（含退回暂扣）{{ changeReport.defect + changeReport.defectHold }} 件<template v-if="changeReport.occupied > 0"> + 已完工交接占用 {{ changeReport.occupied }} 件</template>，低于下限不能提交
            </div>
            <div class="st-modal-field">
              <label for="stChangeReason">改数原因（必填）</label>
              <textarea
                id="stChangeReason"
                :value="changeModal.reason"
                placeholder="填写实测依据或差异说明"
                @input="onChangeReason($event)"
              ></textarea>
              <div class="st-quick-reasons">
                <button type="button" @click="quickReason('复核实测差异')">复核实测差异</button>
                <button type="button" @click="quickReason('计数器读数差异')">计数器读数差异</button>
                <button type="button" @click="quickReason('录入笔误')">录入笔误</button>
              </div>
            </div>
            <div class="st-diff-preview">
              报工单 <b>{{ changeReport.no }}</b>：原总报 <b>{{ changeReport.total }}</b> 件 → 改后
              <b>{{ changeInfo.valid ? changeInfo.n : '—' }}</b> 件
              <template v-if="changeInfo.valid">（{{ Number(changeInfo.diff) > 0 ? '+' : '' }}{{ changeInfo.diff }}）</template>
              <template v-if="changeInfo.low"> <span class="st-change-floor-warn">低于下限 {{ changeInfo.floor }} 件，不能提交</span></template>
            </div>
            <div v-if="changeModal.err" class="st-modal-err">{{ changeModal.err }}</div>
          </div>
          <div class="st-modal-foot">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="button" :disabled="busy" @click="submitChange">确认改数并留痕</button>
          </div>
        </div>
      </div>

      <!-- ================= 统计退回弹层 ================= -->
      <div v-if="returnModal" class="st-modal-mask" @click.self="closeModal">
        <div class="st-modal" role="dialog" aria-modal="true" aria-label="统计退回">
          <div class="st-modal-head">
            <div><h3>退回报工单 {{ returnModal.reportNo }}？</h3></div>
            <button class="st-modal-x" type="button" @click="closeModal" aria-label="关闭">×</button>
          </div>
          <div class="st-modal-body">
            <div class="st-diff-preview">退回后报工单回到草稿，任务变为“已退回待改”并保留原工时，员工需修改后重新提交总报。</div>
            <div class="st-modal-field">
              <label for="stReturnReason">退回原因<span class="st-req">*</span></label>
              <textarea
                id="stReturnReason"
                :value="returnModal.reason"
                placeholder="写清楚员工需要修改什么，如数量、次品或照片问题"
                @input="onReturnReason($event)"
              ></textarea>
            </div>
            <div v-if="returnModal.err" class="st-modal-err">{{ returnModal.err }}</div>
          </div>
          <div class="st-modal-foot">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn danger" type="button" :disabled="busy" @click="submitReturn">确认退回</button>
          </div>
        </div>
      </div>

      <!-- ================= 批量复核确认弹层 ================= -->
      <div v-if="batchModal" class="st-modal-mask" @click.self="closeModal">
        <div class="st-modal" role="dialog" aria-modal="true" aria-label="批量复核">
          <div class="st-modal-head">
            <div><h3>批量复核 {{ batchModal.count }} 张普通报工单</h3></div>
            <button class="st-modal-x" type="button" @click="closeModal" aria-label="关闭">×</button>
          </div>
          <div class="st-modal-body">
            <div class="st-diff-preview">仅复核无照片、无差异/欠数/异常/次品/退回待重报/改数痕迹的普通待复核单；通过后转“已复核”。有风险的单仍需逐单处理。</div>
            <div v-if="batchModal.err" class="st-modal-err">{{ batchModal.err }}</div>
          </div>
          <div class="st-modal-foot">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="button" :disabled="busy" @click="submitBatch">批量复核</button>
          </div>
        </div>
      </div>

      <!-- ================= 考勤时段明细弹层 ================= -->
      <div v-if="attnDetail" class="st-modal-mask" @click.self="closeAttnDetail">
        <div class="st-modal" role="dialog" aria-modal="true" aria-label="考勤时段明细">
          <div class="st-modal-head">
            <div>
              <h3>考勤时段明细 · {{ attnDetail.name }}</h3>
              <p>
                {{ attnDetail.ws }}车间 · {{ attnDetail.employeeNo }} · {{ attnDetail.roleLabel }} ·
                <span class="pill" :class="statusPillClass(attnDetail.statusLabel)">{{ attnDetail.statusLabel }}</span>
              </p>
            </div>
            <button class="st-modal-x" type="button" data-st-attn-modal-close @click="closeAttnDetail" aria-label="关闭">×</button>
          </div>
          <div class="st-modal-body">
            <div class="st-modal-info">
              <div><span>在岗时长</span><b>{{ attnDetail.effH.toFixed(1) }} h</b></div>
              <div><span>休息合计</span><b>{{ Math.round(attnDetail.rest) }} 分</b></div>
              <div><span>有效工时</span><b>{{ attnDetail.effH.toFixed(1) }} h</b></div>
              <div><span>任务工时</span><b>{{ attnDetail.taskH.toFixed(1) }} h</b></div>
            </div>
            <div class="st-modal-field">
              <label>打卡时段（{{ attnDetail.segments.length }} 段）</label>
              <div class="st-table">
                <table>
                  <thead><tr><th>段</th><th>开始</th><th>结束</th><th>时长</th></tr></thead>
                  <tbody>
                    <tr v-for="(s, i) in attnDetail.segments" :key="i">
                      <td>{{ s.label }}</td><td class="num">{{ s.start }}</td><td class="num">{{ s.end }}</td><td class="num">{{ s.durationMin }} 分钟</td>
                    </tr>
                    <tr v-if="!attnDetail.segments.length"><td colspan="4" class="empty">暂无打卡时段</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div class="st-modal-field">
              <label>休息时段（{{ attnDetail.breaks.length }} 段）</label>
              <div class="st-table">
                <table>
                  <thead><tr><th>段</th><th>开始</th><th>结束</th><th>时长</th></tr></thead>
                  <tbody>
                    <tr v-for="(s, i) in attnDetail.breaks" :key="i">
                      <td>{{ s.label }}</td><td class="num">{{ s.start }}</td><td class="num">{{ s.end }}</td><td class="num">{{ s.durationMin }} 分钟</td>
                    </tr>
                    <tr v-if="!attnDetail.breaks.length"><td colspan="4" class="empty">暂无休息记录</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div class="st-diff-preview">考勤状态由打卡时段与班次规则自动折算；统计员仅查看与导出，不直接修改打卡记录。</div>
          </div>
          <div class="st-modal-foot"><button class="btn primary" type="button" @click="closeAttnDetail">关闭</button></div>
        </div>
      </div>
    </div>

    <div class="st-toast" :class="{ on: !!toastMsg }" role="status" aria-live="polite">{{ toastMsg }}</div>
  </PcShell>
</template>