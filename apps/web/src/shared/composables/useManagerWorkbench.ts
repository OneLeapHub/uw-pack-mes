import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';
import {
  managerApi,
  type ManagerException,
  type ManagerOrder,
  type ManagerOverview,
  type ManagerProduct,
  type ManagerSchedule,
  type ManagerSchedulePayload,
} from '@/shared/api/manager';
export function useManagerWorkbench() {
type TabKey = 'work' | 'orders' | 'schedules' | 'exceptions';
type ModalKind = 'schedule' | 'withdraw' | 'forceComplete' | 'bind' | 'closeException';
type TodoKind = 'all' | 'exception' | 'schedule' | 'risk';

interface ModalState {
  kind: ModalKind;
  targetNo: string;
}

interface ConfirmState {
  kind: 'delete' | 'force';
  scheduleId: string;
  no: string;
  reason?: string;
  title: string;
  msg: string;
  okText: string;
}

const WS_LIST = [
  { code: 'CHAO_HAN', name: '超焊' },
  { code: 'BAN_BAO', name: '板包' },
];
const TABS: { k: TabKey; label: string }[] = [
  { k: 'work', label: '工作台' },
  { k: 'orders', label: '工单池' },
  { k: 'schedules', label: '排产单' },
  { k: 'exceptions', label: '异常处理' },
];
const SCHED_FILTERS = ['全部', '草稿', '待接收', '已接收', '执行中', '已完成', '已撤回', '已退回'];
const EXC_FILTERS = ['未关闭', '已关闭', '全部'];
const STATUS_ORDER = ['待接收', '进行中', '待总报', '已退回待改', '已完成'];
const WITHDRAW_PRESETS = ['排产计划调整', '工单信息变更', '数量/交期需重排', '物料未齐暂缓排产'];
const FORCE_PRESETS = ['班组长长期未结单，主管兜底结单', '客户取消剩余排产', '工单数量变更', '排产调整合并'];
const CLOSE_PRESETS = ['已现场处理并复检合格', '已更换备件并确认', '已调整排程/人员', '已通知相关方并恢复'];
const ORDER_PAGE_SIZE = 15;
const RISK_OTHER_PAGE_SIZE = 4;

const ov = ref<ManagerOverview | null>(null);
const loading = ref(true);
const loadError = ref('');
const busy = ref(false);
const syncing = ref(false);
const activeTab = ref<TabKey>('work');
const query = ref('');
const searchDraft = ref('');
const todoKind = ref<TodoKind>('all');
const orderWs = ref('');
const schedFilter = ref('全部');
const schedWs = ref('');
const excFilter = ref('未关闭');
const orderPage = ref(1);
const riskOtherPage = ref(1);

const modal = ref<ModalState | null>(null);
const confirm = ref<ConfirmState | null>(null);
const editingId = ref('');
const modalRef = ref<HTMLElement | null>(null);
const reasonRef = ref<HTMLTextAreaElement | null>(null);

const schedForm = reactive({
  order: '',
  wsCode: 'CHAO_HAN',
  materialCode: '',
  qty: '',
  due: '',
  priority: '普通',
  noOrderReason: '',
  remark: '',
});
const productInput = ref('');
const comboOpen = ref(false);
const comboQuery = ref('');
const comboActive = ref(0);
const withdrawForm = reactive({ reason: '' });
const forceForm = reactive({ reason: '' });
const bindForm = reactive({ orderKey: '', diffReason: '' });
const excForm = reactive({ note: '' });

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

// ================= 基础口径 =================
const roleName = computed(() => (ov.value ? `主管 · ${ov.value.user.name}` : '主管'));
const shortDate = computed(() => (ov.value ? ov.value.bizDate.slice(5) : ''));
const subTitle = computed(() => {
  const map: Record<TabKey, string> = {
    work: '生产总览',
    orders: '工单池',
    schedules: '排产管理',
    exceptions: '异常处理',
  };
  return map[activeTab.value];
});
const metrics = computed(
  () =>
    ov.value?.metrics ?? {
      openExc: 0,
      pendingSched: 0,
      activeSched: 0,
      draftSched: 0,
      totalSched: 0,
      inProgressSched: 0,
    },
);
const tabDefs = computed(() =>
  TABS.map((t) => ({
    ...t,
    badge: t.k === 'schedules' ? metrics.value.pendingSched : t.k === 'exceptions' ? metrics.value.openExc : 0,
  })),
);
const products = computed<ManagerProduct[]>(() => ov.value?.products ?? []);
const productMap = computed(() => {
  const map = new Map<string, ManagerProduct>();
  for (const p of products.value) map.set(p.code, p);
  return map;
});
function productName(code: string): string {
  const p = productMap.value.get(code);
  return p ? `${p.code} ${p.name}` : code ? `${code}（未建档）` : '未指定产品';
}
function prodLabel(code: string): string {
  const p = productMap.value.get(code);
  if (!p) return '';
  return `${p.code} · ${p.name}${p.enabled === false ? '（已停用）' : ''}`;
}
function defaultProductCode(): string {
  const p = products.value.find((x) => x.enabled !== false);
  return p ? p.code : '';
}
function statusCls(st: string): string {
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
    执行中: 'p-teal',
    待排产: 'p-amber',
    已排产: 'p-blue',
    生产中: 'p-blue',
    计划: 'p-gray',
    计划确认: 'p-amber',
    下达: 'p-blue',
    开工: 'p-blue',
    完工: 'p-green',
    结案: 'p-green',
    取消: 'p-gray',
    已关闭: 'p-gray',
    已结案: 'p-green',
    创建: 'p-amber',
    审核中: 'p-amber',
    已审核: 'p-green',
    重新审核: 'p-amber',
    暂存: 'p-gray',
    已确认: 'p-green',
    已驳回: 'p-red',
  };
  return map[st] || 'p-gray';
}
function plain(v: unknown): string {
  return String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').toLowerCase();
}
function matchQ(q: string, parts: unknown[]): boolean {
  return !q || parts.map(plain).join(' ').includes(q.toLowerCase());
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    ov.value = await managerApi.overview();
  } catch (e) {
    loadError.value = errMsg(e);
  } finally {
    loading.value = false;
  }
}

function isPollPaused(): boolean {
  return (
    loading.value ||
    busy.value ||
    syncing.value ||
    confirmBusy.value ||
    !!modal.value ||
    !!confirm.value
  );
}

async function silentRefresh(): Promise<boolean> {
  if (isPollPaused()) return true;
  try {
    const data = await managerApi.overview();
    if (isPollPaused()) return true;
    ov.value = data;
    if (loadError.value) loadError.value = '';
    return true;
  } catch {
    return false;
  }
}

// ================= 页签 / 筛选 / 搜索 =================
function closeCombo(): void {
  comboOpen.value = false;
}
function closeModal(): void {
  modal.value = null;
  editingId.value = '';
  comboOpen.value = false;
}
function setTab(k: TabKey): void {
  if (activeTab.value !== k) {
    query.value = '';
    searchDraft.value = '';
  }
  activeTab.value = k;
  orderPage.value = 1;
  riskOtherPage.value = 1;
  closeModal();
}
function gotoSchedules(filter = '全部'): void {
  activeTab.value = 'schedules';
  schedFilter.value = filter;
  schedWs.value = '';
  query.value = '';
  searchDraft.value = '';
  closeModal();
}
function gotoExceptions(filter = '未关闭'): void {
  activeTab.value = 'exceptions';
  excFilter.value = filter;
  query.value = '';
  searchDraft.value = '';
  closeModal();
}
function gotoOrder(no = ''): void {
  activeTab.value = 'orders';
  orderWs.value = '';
  query.value = no;
  searchDraft.value = no;
  orderPage.value = 1;
  closeModal();
}
function setTodoKind(k: TodoKind): void {
  todoKind.value = ['all', 'exception', 'schedule', 'risk'].includes(k) ? k : 'all';
}
function setOrderWs(ws: string): void {
  if (orderWs.value !== ws) {
    query.value = '';
    searchDraft.value = '';
    orderPage.value = 1;
  }
  orderWs.value = ws;
}
function setSchedFilter(k: string): void {
  if (schedFilter.value !== k) {
    query.value = '';
    searchDraft.value = '';
  }
  schedFilter.value = k;
}
function setSchedWs(ws: string): void {
  if (schedWs.value !== ws) {
    query.value = '';
    searchDraft.value = '';
  }
  schedWs.value = ws;
}
function setExcFilter(k: string): void {
  if (excFilter.value !== k) {
    query.value = '';
    searchDraft.value = '';
  }
  excFilter.value = k;
}
function applySearch(): void {
  query.value = searchDraft.value.trim();
  orderPage.value = 1;
}
function clearQuery(): void {
  query.value = '';
  searchDraft.value = '';
  orderPage.value = 1;
}
const q = computed(() => query.value.trim());

// ================= 工作台 =================
const d = computed(() => ov.value?.dashboard);
const openExs = computed(() => (ov.value?.exceptions ?? []).filter((e) => e.status !== '已关闭'));
const returnedScheds = computed(() => (ov.value?.schedules ?? []).filter((s) => s.status === '已退回'));
const pendingScheds = computed(() => (ov.value?.schedules ?? []).filter((s) => s.status === '待接收'));
const unbindScheds = computed(() =>
  (ov.value?.schedules ?? []).filter(
    (s) => !s.order && !['已撤回', '已取消', '已完成', '待接收', '已退回'].includes(s.status),
  ),
);
const risks = computed(() => (d.value?.orderRisks ?? []).filter((x) => ['高', '中', '无法预计'].includes(x.risk)));
const schedTodoCount = computed(
  () => returnedScheds.value.length + pendingScheds.value.length + unbindScheds.value.length,
);
const todoTotal = computed(() => openExs.value.length + risks.value.length + schedTodoCount.value);
const todoChips = computed(() => [
  { k: 'all' as TodoKind, label: '全部', n: todoTotal.value },
  { k: 'exception' as TodoKind, label: '异常', n: openExs.value.length },
  { k: 'schedule' as TodoKind, label: '排产', n: schedTodoCount.value },
  { k: 'risk' as TodoKind, label: '风险', n: risks.value.length },
]);
function riskPillCls(v: string): string {
  return v === '高' ? 'high' : v === '中' || v === '无法预计' ? 'mid' : 'low';
}
// 工作台“其余在产工单”分页（重点关注工单固定展示，其余每页 4 条）
const riskOthers = computed(() => (d.value?.orderRisks ?? []).slice(1));
const riskOtherPageCount = computed(() => Math.max(1, Math.ceil(riskOthers.value.length / RISK_OTHER_PAGE_SIZE)));
const riskOtherPageSafe = computed(() => Math.min(riskOtherPage.value, riskOtherPageCount.value));
const riskOtherRows = computed(() => {
  const start = (riskOtherPageSafe.value - 1) * RISK_OTHER_PAGE_SIZE;
  return riskOthers.value.slice(start, start + RISK_OTHER_PAGE_SIZE);
});
const riskOtherStart = computed(() =>
  riskOthers.value.length ? (riskOtherPageSafe.value - 1) * RISK_OTHER_PAGE_SIZE + 1 : 0,
);
const riskOtherEnd = computed(() =>
  Math.min(riskOtherPageSafe.value * RISK_OTHER_PAGE_SIZE, riskOthers.value.length),
);
function goRiskOtherPage(delta: number): void {
  riskOtherPage.value = Math.min(riskOtherPageCount.value, Math.max(1, riskOtherPageSafe.value + delta));
}
function activeScheduleOf(wsName: string): ManagerSchedule | null {
  const list = (ov.value?.schedules ?? []).filter(
    (s) => s.ws === wsName && ['已接收', '执行中'].includes(s.status),
  );
  return list[0] ?? null;
}
function wsPendingOf(wsName: string): number {
  return (ov.value?.schedules ?? []).filter((s) => s.ws === wsName && s.status === '待接收').length;
}
function wsActiveCntOf(wsName: string): number {
  return (ov.value?.schedules ?? []).filter(
    (s) => s.ws === wsName && ['已接收', '执行中'].includes(s.status),
  ).length;
}
function stepCls(state: string): string {
  return state === '已完成' ? 'done' : ['进行中', '部分报工', '已派工'].includes(state) ? 'doing' : 'todo';
}
function pctOf(qualified: number, qty: number): number {
  return qty ? Math.min(100, Math.round((qualified / qty) * 100)) : 0;
}
function scheduleReceiverName(wsCode: string): string {
  return ov.value?.leaders[wsCode] ?? '—';
}
const wsCards = computed(() =>
  WS_LIST.map((ws) => ({
    code: ws.code,
    name: ws.name,
    sch: activeScheduleOf(ws.name),
    pend: wsPendingOf(ws.name),
    activeCnt: wsActiveCntOf(ws.name),
  })),
);

// ================= 工单池 =================
const orders = computed(() => ov.value?.orders ?? []);
const orderBase = computed(() => (orderWs.value ? orders.value.filter((o) => o.ws === orderWs.value) : orders.value));
const orderMatched = computed(() =>
  !q.value
    ? orderBase.value
    : orderBase.value.filter((o) =>
        matchQ(q.value, [o.no, productName(o.product), o.ws, o.status, o.source, o.due, o.qty]),
      ),
);
function dueNo(md: string | undefined): number | null {
  const m = String(md || '').match(/(\d{1,2})-(\d{1,2})$/);
  return m ? Number(m[1]) * 31 + Number(m[2]) : null;
}
const ordersSorted = computed(() =>
  orderMatched.value.slice().sort((a, b) => {
    const da = dueNo(a.due);
    const db = dueNo(b.due);
    if (da == null && db == null) return a.no.localeCompare(b.no);
    if (da == null) return 1;
    if (db == null) return -1;
    return da - db || a.no.localeCompare(b.no);
  }),
);
// 工单池分页：每页 15 条（与管理员金蝶工单页一致），筛选/搜索/切车间后回到第 1 页
const orderPageCount = computed(() => Math.max(1, Math.ceil(ordersSorted.value.length / ORDER_PAGE_SIZE)));
const orderPageSafe = computed(() => Math.min(orderPage.value, orderPageCount.value));
const ordersPaged = computed(() => {
  const start = (orderPageSafe.value - 1) * ORDER_PAGE_SIZE;
  return ordersSorted.value.slice(start, start + ORDER_PAGE_SIZE);
});
const orderStart = computed(() =>
  ordersSorted.value.length ? (orderPageSafe.value - 1) * ORDER_PAGE_SIZE + 1 : 0,
);
const orderEnd = computed(() => Math.min(orderPageSafe.value * ORDER_PAGE_SIZE, ordersSorted.value.length));
function goOrderPage(delta: number): void {
  orderPage.value = Math.min(orderPageCount.value, Math.max(1, orderPageSafe.value + delta));
}
watch(riskOtherPageCount, (n) => {
  if (riskOtherPage.value > n) riskOtherPage.value = n;
});
watch(orderPageCount, (n) => {
  if (orderPage.value > n) orderPage.value = n;
});
function orderDueInfo(o: ManagerOrder): { key: string; cls: string; label: string } | null {
  const dd = dueNo(o.due);
  const today = dueNo(shortDate.value);
  if (dd == null || today == null) return null;
  const diff = dd - today;
  if (diff < 0) return { key: 'overdue', cls: 'over', label: `已逾期 ${0 - diff} 天` };
  if (diff === 0) return { key: 'today', cls: 'today', label: '今日到期' };
  if (diff <= 3) return { key: 'soon', cls: 'soon', label: `${diff} 天内到期` };
  return null;
}
const ordersPlanTotal = computed(() => orders.value.reduce((a, o) => a + o.qty, 0));
const ordersScheduledTotal = computed(() => orders.value.reduce((a, o) => a + o.scheduledQty, 0));
const lastSyncAt = computed(() => ov.value?.sync.at || orders.value[0]?.syncedAt || '—');
const syncLogs = computed(() => (ov.value?.sync.logs ?? []).slice(0, 3));

async function refreshKingdeeOrders(): Promise<void> {
  if (syncing.value) return;
  syncing.value = true;
  try {
    await managerApi.refreshKingdee();
    ov.value = await managerApi.overview();
  } catch (e) {
    toast(`同步失败：${errMsg(e)}`);
  } finally {
    syncing.value = false;
  }
}

// ================= 排产单 =================
const schedules = computed(() => ov.value?.schedules ?? []);
const schedBase = computed(() =>
  schedules.value.filter((s) => {
    if (schedWs.value && s.ws !== schedWs.value) return false;
    if (schedFilter.value && schedFilter.value !== '全部' && s.status !== schedFilter.value) return false;
    return true;
  }),
);
const schedMatched = computed(() =>
  !q.value
    ? schedBase.value
    : schedBase.value.filter((s) =>
        matchQ(q.value, [
          s.no,
          s.order,
          s.ws,
          productName(s.product),
          s.status,
          s.receiver,
          s.due,
          s.priority,
          s.orderSource,
          s.noOrderReason,
          s.remark,
          s.withdrawReason,
          s.returnReason,
          s.completeReason,
        ]),
      ),
);
function schedStatusCount(k: string): number {
  const list = schedules.value.filter((s) => !schedWs.value || s.ws === schedWs.value);
  return k === '全部' ? list.length : list.filter((s) => s.status === k).length;
}
function schedHint(s: ManagerSchedule): string {
  const tips: string[] = [];
  if (['待接收', '已接收'].includes(s.status) && s.hasTasks) tips.push('已派过任务，不能撤回');
  if (['已接收', '执行中'].includes(s.status)) {
    if (!s.hasTasks) tips.push('暂无有效任务，需先派工，异常兜底不能空单强制完工');
    else if (s.hasOpenTasks) tips.push('还有未结任务，班组长全部完成或提交报工后才能强制完工');
  }
  return tips.join('；');
}
function findSchedule(no: string): ManagerSchedule | null {
  return ov.value?.schedules.find((s) => s.no === no) ?? null;
}
function findException(no: string): ManagerException | null {
  return ov.value?.exceptions.find((e) => e.no === no) ?? null;
}

// ================= 异常处理 =================
const exceptions = computed(() => ov.value?.exceptions ?? []);
function excBaseCount(f: string): number {
  if (f === '全部') return exceptions.value.length;
  return exceptions.value.filter((e) => (f === '未关闭' ? e.status !== '已关闭' : e.status === '已关闭')).length;
}
const excBase = computed(() => {
  const f = excFilter.value || '未关闭';
  return exceptions.value.filter((e) =>
    f === '全部' ? true : f === '未关闭' ? e.status !== '已关闭' : e.status === '已关闭',
  );
});
const excMatched = computed(() =>
  !q.value
    ? excBase.value
    : excBase.value.filter((e) =>
        matchQ(q.value, [
          e.no,
          e.type,
          e.taskNo,
          e.orderNo,
          e.product ? productName(e.product) : '',
          e.process,
          e.note,
          e.by,
          e.closer,
          e.closeNote,
          e.status,
          e.date,
        ]),
  ),
);

// ================= 产品料号可搜索下拉 =================
const editingSchedule = computed<ManagerSchedule | null>(
  () => schedules.value.find((s) => s.id === editingId.value) ?? null,
);
const comboPool = computed(() => {
  const keep = schedForm.materialCode || editingSchedule.value?.product || '';
  return products.value.filter((p) => p.enabled !== false || p.code === keep);
});
const comboItems = computed(() => {
  const keys = comboQuery.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!keys.length) return comboPool.value;
  return comboPool.value.filter((p) => {
    const hay = [p.code, p.name, p.spec, p.unit, `${p.code} ${p.name}`].filter(Boolean).join(' ').toLowerCase();
    return keys.every((k) => hay.includes(k));
  });
});
function openCombo(): void {
  const p = productMap.value.get(schedForm.materialCode);
  comboQuery.value = p && productInput.value === prodLabel(p.code) ? '' : productInput.value;
  comboOpen.value = true;
  const idx = comboItems.value.findIndex((x) => x.code === schedForm.materialCode);
  comboActive.value = idx >= 0 ? idx : 0;
}
function onProductInput(e: Event): void {
  const v = String((e.target as HTMLInputElement).value ?? '');
  productInput.value = v;
  const trimmed = v.trim();
  const exact = products.value.find(
    (p) =>
      p.enabled !== false &&
      (p.code.toLowerCase() === trimmed.toLowerCase() || p.name === trimmed || prodLabel(p.code) === trimmed),
  );
  schedForm.materialCode = exact ? exact.code : '';
  comboQuery.value = v;
  comboOpen.value = true;
  const idx = comboItems.value.findIndex((x) => x.code === schedForm.materialCode);
  comboActive.value = idx >= 0 ? idx : 0;
}
function pickProduct(code: string): void {
  const p = productMap.value.get(code);
  if (!p) return;
  schedForm.materialCode = p.code;
  productInput.value = prodLabel(p.code);
  closeCombo();
}
function onProductBlur(): void {
  setTimeout(() => {
    const inp = document.getElementById('nsProductInput');
    if (document.activeElement !== inp) closeCombo();
  }, 120);
}
function onProductKey(e: KeyboardEvent): void {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!comboOpen.value) openCombo();
    const list = comboItems.value;
    if (!list.length) return;
    let idx = comboActive.value;
    if (idx < 0 || idx >= list.length) idx = 0;
    else idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    comboActive.value = idx;
    const el = document.querySelector(`#nsProductList .mgr-combo-item[data-code="${CSS.escape(list[idx].code)}"]`);
    if (el && 'scrollIntoView' in el) (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    return;
  }
  if (e.key === 'Enter') {
    if (comboOpen.value) {
      const item = comboItems.value[comboActive.value] || comboItems.value[0];
      if (item) {
        e.preventDefault();
        pickProduct(item.code);
      }
    }
    return;
  }
  if (e.key === 'Escape' && comboOpen.value) {
    e.preventDefault();
    e.stopPropagation();
    closeCombo();
  }
}
function toggleCombo(): void {
  if (comboOpen.value) closeCombo();
  else openCombo();
}

// ================= 新建 / 修改排产单 =================
function focusModal(): void {
  void nextTick(() => {
    const root = modalRef.value;
    if (!root) return;
    const first = root.querySelector<HTMLElement>(
      'input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled])',
    );
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch {
        first.focus();
      }
    }
  });
}
function openNewSchedule(orderKey?: string): void {
  activeTab.value = 'schedules';
  query.value = '';
  searchDraft.value = '';
  editingId.value = '';
  const o = orderKey ? (ov.value?.orders.find((x) => x.key === orderKey) ?? null) : null;
  schedForm.order = o ? o.key : '';
  schedForm.wsCode = o ? o.wsCode : 'CHAO_HAN';
  const code = o ? o.product : defaultProductCode();
  schedForm.materialCode = code;
  productInput.value = prodLabel(code);
  schedForm.qty = o ? String(Math.max(1, o.remain)) : '';
  schedForm.due = o ? o.dueIso || (o.due && o.due !== '—' ? o.due : '') : '';
  schedForm.priority = '普通';
  schedForm.noOrderReason = '';
  schedForm.remark = '';
  comboOpen.value = false;
  modal.value = { kind: 'schedule', targetNo: '' };
  focusModal();
}
function findOrderByLegacyNo(no: string): ManagerOrder | null {
  const hits = orders.value.filter((x) => x.no === no);
  return hits.length === 1 ? hits[0] : null;
}
function openEditSchedule(no: string): void {
  const s = findSchedule(no);
  if (!s || !['草稿', '已退回'].includes(s.status)) {
    toast('只有草稿或已退回排产单能修改');
    return;
  }
  activeTab.value = 'schedules';
  editingId.value = s.id;
  const legacy = !s.orderKey && s.order ? findOrderByLegacyNo(s.order) : null;
  schedForm.order = s.orderKey || legacy?.key || '';
  schedForm.wsCode = s.wsCode;
  schedForm.materialCode = s.product;
  productInput.value = prodLabel(s.product);
  schedForm.qty = String(s.qty);
  schedForm.due = s.due;
  schedForm.priority = s.priority || '普通';
  schedForm.noOrderReason = s.noOrderReason || '';
  schedForm.remark = s.remark || '';
  comboOpen.value = false;
  modal.value = { kind: 'schedule', targetNo: s.no };
  focusModal();
}
function onOrderSelect(): void {
  const key = schedForm.order;
  const o = key ? (ov.value?.orders.find((x) => x.key === key) ?? null) : null;
  const editing = editingSchedule.value;
  if (o) {
    schedForm.wsCode = o.wsCode;
    schedForm.materialCode = o.product;
    productInput.value = prodLabel(o.product);
    closeCombo();
    if (!editing) {
      if (o.remain > 0) schedForm.qty = String(o.remain);
      schedForm.due = o.dueIso || (o.due && o.due !== '—' ? o.due : '');
    }
  } else {
    const code = (editing && editing.product) || defaultProductCode();
    schedForm.materialCode = code;
    productInput.value = prodLabel(code);
    closeCombo();
    if (!editing) {
      schedForm.qty = '';
      schedForm.due = '';
    }
  }
}
function editingOrderQty(o: ManagerOrder): number {
  const editing = editingSchedule.value;
  if (!editing) return 0;
  if (editing.orderKey) return editing.orderKey === o.key ? editing.qty : 0;
  return editing.order && editing.order === o.no ? editing.qty : 0;
}
function orderOptionRem(o: ManagerOrder): number {
  return Math.max(0, o.qty - o.scheduledQty - o.draftQty + editingOrderQty(o));
}
function orderOptionDisabled(o: ManagerOrder): boolean {
  const isSel = schedForm.order === o.key;
  return o.closed || (orderOptionRem(o) <= 0 && !isSel);
}
function orderOptionText(o: ManagerOrder): string {
  const rem = orderOptionRem(o);
  const isSel = schedForm.order === o.key;
  const closed = o.closed;
  const full = rem <= 0 && !isSel;
  return (
    `${o.no} · ${o.ws} · ${productName(o.product)} · 计划 ${o.qty} · 剩 ${rem} · 交期 ${o.due}` +
    (closed ? '（已关闭）' : full ? '（已排满）' : '')
  );
}
async function submitSchedule(): Promise<void> {
  if (busy.value) return;
  const editing = editingSchedule.value;
  if (editingId.value && (!editing || !['草稿', '已退回'].includes(editing.status))) {
    toast('只有草稿或已退回排产单能修改');
    closeModal();
    return;
  }
  const orderKey = schedForm.order.trim();
  const o = orderKey ? (ov.value?.orders.find((x) => x.key === orderKey) ?? null) : null;
  if (orderKey && !o) {
    toast('所选工单不存在，请刷新工单池或改为手动排产');
    return;
  }
  if (o && o.closed) {
    toast(`工单 ${o.no} 已关闭，不能排产`);
    return;
  }
  const ws = WS_LIST.find((x) => x.code === schedForm.wsCode);
  if (!ws) {
    toast('请选择排产车间');
    return;
  }
  const product = schedForm.materialCode;
  if (!product) {
    toast('请选择产品料号（输入关键字后从列表选择）');
    return;
  }
  const productInfo = productMap.value.get(product);
  if (!productInfo) {
    toast('料号未建档，请管理员先维护产品主数据');
    return;
  }
  if (productInfo.enabled === false) {
    toast(`产品“${productName(product)}”已停用，不能用于新排产`);
    return;
  }
  if (o) {
    if (o.ws && ws.name !== o.ws) {
      toast(`排产车间必须与工单车间一致（${o.ws}）`);
      return;
    }
    // 产品料号仅由工单自动带出，允许主管按现场实际情况改选其他启用产品，不再硬校验与工单一致
  }
  const qty = Number(schedForm.qty);
  if (!Number.isInteger(qty) || qty <= 0) {
    toast('排产数量必须大于 0');
    return;
  }
  const due = schedForm.due.trim();
  if (!due) {
    toast('交期不能为空');
    return;
  }
  const reason = schedForm.noOrderReason.trim();
  if (!o && !reason) {
    toast('不绑工单时必须填写原因，例如金蝶工单尚未同步');
    return;
  }
  if (o) {
    const occupied = o.scheduledQty + o.draftQty - editingOrderQty(o);
    if (qty > Math.max(0, o.qty - occupied)) {
      toast(`超出工单剩余可排 ${o.qty - occupied}（含草稿）；如金蝶数量未更新，请改走不绑工单并填原因`);
      return;
    }
  }
  const payload: ManagerSchedulePayload = {
    kingdeeOrderNo: o?.no || undefined,
    kingdeeLineKey: o?.key || undefined,
    workshopCode: schedForm.wsCode,
    materialCode: product,
    qty,
    due,
    priority: schedForm.priority,
    noOrderReason: reason,
    remark: schedForm.remark.trim(),
  };
  busy.value = true;
  try {
    if (editing) {
      ov.value = await managerApi.updateSchedule(editing.id, payload);
      toast(`排产单 ${editing.no} 修改已保存`);
      closeModal();
    } else {
      const oldIds = new Set(schedules.value.map((s) => s.id));
      const res = await managerApi.createSchedule(payload);
      const created = res.schedules.find((s) => !oldIds.has(s.id));
      ov.value = res;
      toast(
        `${o ? '已建工单排产单' : '已建手动排产单'} ${created?.no ?? ''}，下发后为待接收，班组长接收后才能派工`,
      );
      closeModal();
    }
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busy.value = false;
  }
}

// ================= 排产单动作 =================
async function releaseSchedule(no: string): Promise<void> {
  if (busy.value) return;
  const s = findSchedule(no);
  if (!s || !['草稿', '已退回'].includes(s.status)) {
    toast('只有草稿或已退回排产单能下发');
    return;
  }
  const p = productMap.value.get(s.product);
  if (!p || p.enabled === false) {
    toast('排产单产品已停用，请先修改为启用产品再下发');
    return;
  }
  busy.value = true;
  try {
    ov.value = await managerApi.issueSchedule(s.id);
    toast(`${no} 已下发给 ${s.receiver}，等班组长接收后才能派工`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busy.value = false;
  }
}
function requestDeleteSchedule(no: string): void {
  if (busy.value) return;
  const s = findSchedule(no);
  if (!s || s.status !== '草稿') {
    toast('只有草稿排产单能删除');
    return;
  }
  if (s.hasTasks) {
    toast('该排产单已有任务引用，不能删除');
    return;
  }
  confirm.value = {
    kind: 'delete',
    scheduleId: s.id,
    no: s.no,
    title: `删除草稿排产单 ${s.no}？`,
    msg: '仅草稿可删除，删除后不可恢复。',
    okText: '确认删除',
  };
}
async function openScheduleModal(kind: ModalKind, no: string): Promise<void> {
  // 关闭异常以异常单号定位，不经过排产单查找（修复：此前误用 findSchedule 导致异常弹层打不开）
  if (kind === 'closeException') {
    const e = findException(no);
    if (!e || e.status === '已关闭') {
      toast('该异常已关闭');
      return;
    }
    excForm.note = '';
    modal.value = { kind, targetNo: no };
    focusModal();
    return;
  }
  const s = findSchedule(no);
  if (!s) return;
  if (kind === 'withdraw') {
    if (!['待接收', '已接收'].includes(s.status)) {
      toast('只有待接收或已接收、且未派工的排产单能撤回');
      return;
    }
    if (s.hasTasks) {
      toast('已派过任务，不能直接撤回；先处理任务');
      return;
    }
    withdrawForm.reason = '';
  } else if (kind === 'forceComplete') {
    if (!['已接收', '执行中'].includes(s.status)) {
      toast('只有已接收或执行中的排产单能完工');
      return;
    }
    if (!s.hasTasks) {
      toast('该排产单暂无有效任务，请先派工后再完工结单');
      return;
    }
    if (s.hasOpenTasks) {
      toast('还有未结束任务（含待修改重提），不能完工');
      return;
    }
    forceForm.reason = '';
  } else if (kind === 'bind') {
    if (s.order || ['已撤回', '已取消'].includes(s.status)) {
      toast('该排产单不能补绑工单');
      return;
    }
    const cands = (ov.value?.orders ?? []).filter((o) => !o.closed && o.wsCode === s.wsCode);
    bindForm.orderKey = cands[0]?.key ?? '';
    bindForm.diffReason = '';
  }
  modal.value = { kind, targetNo: no };
  focusModal();
}
function setReason(txt: string): void {
  const m = modal.value;
  if (!m) return;
  if (m.kind === 'withdraw') withdrawForm.reason = txt;
  else if (m.kind === 'forceComplete') forceForm.reason = txt;
  else if (m.kind === 'closeException') excForm.note = txt;
  void nextTick(() => reasonRef.value?.focus());
}
async function submitWithdraw(): Promise<void> {
  if (busy.value) return;
  const m = modal.value;
  if (!m || m.kind !== 'withdraw') return;
  const s = findSchedule(m.targetNo);
  if (!s || !['待接收', '已接收'].includes(s.status)) {
    toast('只有待接收或已接收、且未派工的排产单能撤回');
    return;
  }
  if (s.hasTasks) {
    toast('已派过任务，不能直接撤回；先处理任务');
    return;
  }
  const reason = withdrawForm.reason.trim();
  if (!reason) {
    toast('撤回必须填原因');
    return;
  }
  busy.value = true;
  try {
    ov.value = await managerApi.withdrawSchedule(s.id, reason);
    toast(`${s.no} 已撤回，原因已留痕，不再出现在班组长待接收列表`);
    closeModal();
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busy.value = false;
  }
}
function submitForceComplete(): void {
  const m = modal.value;
  if (!m || m.kind !== 'forceComplete') return;
  const no = m.targetNo;
  const raw = forceForm.reason.trim();
  if (!raw) {
    toast('主管强制完工必须填写原因');
    return;
  }
  const s = findSchedule(no);
  if (!s || !['已接收', '执行中'].includes(s.status)) {
    toast('只有已接收或执行中的排产单能完工');
    closeModal();
    return;
  }
  if (!s.hasTasks) {
    toast('该排产单暂无有效任务，请先派工后再完工结单');
    closeModal();
    return;
  }
  if (s.hasOpenTasks) {
    toast('还有未结束任务（含待修改重提），不能完工');
    closeModal();
    return;
  }
  closeModal();
  confirm.value = {
    kind: 'force',
    scheduleId: s.id,
    no: s.no,
    reason: raw,
    title: `主管强制完工 ${s.no}？`,
    msg: `强制完工原因：${raw}。完工后不改变已报工、物流和库存记录。`,
    okText: '确认强制完工',
  };
}
const bindCandidates = computed(() => {
  const m = modal.value;
  if (!m || m.kind !== 'bind') return [] as ManagerOrder[];
  const s = findSchedule(m.targetNo);
  if (!s) return [] as ManagerOrder[];
  return (ov.value?.orders ?? []).filter((o) => !o.closed && o.wsCode === s.wsCode);
});
async function submitBind(): Promise<void> {
  if (busy.value) return;
  const m = modal.value;
  if (!m || m.kind !== 'bind') return;
  const s = findSchedule(m.targetNo);
  if (!s || s.order || ['已撤回', '已取消'].includes(s.status)) {
    toast('该排产单不能补绑工单');
    return;
  }
  const input = bindForm.orderKey.trim();
  if (!input) {
    toast('请选择要补绑的金蝶工单');
    return;
  }
  const o = ov.value?.orders.find((x) => x.key === input);
  if (!o) {
    toast('工单池没有该金蝶工单，请先刷新金蝶工单');
    return;
  }
  if (o.closed) {
    toast(`工单 ${o.no} 已关闭，不能补绑`);
    return;
  }
  if (o.wsCode !== s.wsCode) {
    toast('工单车间与排产单不一致，不能补绑');
    return;
  }
  const used = o.scheduledQty + o.draftQty - (s.orderKey && s.orderKey === o.key ? s.qty : 0);
  const remain = Math.max(0, o.qty - used);
  const reason = bindForm.diffReason.trim();
  if (s.qty > remain && !reason) {
    toast('超过工单当前可排量，必须填写差异/补绑原因');
    return;
  }
  busy.value = true;
  try {
    ov.value = await managerApi.rebindSchedule(s.id, input, reason);
    toast(`${s.no} 已补绑 ${o.no}，任务和异常单归属已同步，操作已留痕`);
    closeModal();
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busy.value = false;
  }
}
async function submitCloseException(): Promise<void> {
  if (busy.value) return;
  const m = modal.value;
  if (!m || m.kind !== 'closeException') return;
  const e = findException(m.targetNo);
  if (!e || e.status === '已关闭') {
    toast('该异常已关闭');
    return;
  }
  const note = excForm.note.trim();
  busy.value = true;
  try {
    ov.value = await managerApi.closeException(e.id, note);
    toast(`${e.no} 已关闭，台账留痕`);
    closeModal();
  } catch (err) {
    toast(errMsg(err));
  } finally {
    busy.value = false;
  }
}

// ================= 确认框 =================
const confirmBusy = ref(false);
async function confirmOk(): Promise<void> {
  const c = confirm.value;
  if (!c || confirmBusy.value) return;
  if (c.kind === 'delete') {
    confirmBusy.value = true;
    try {
      ov.value = await managerApi.deleteSchedule(c.scheduleId);
      confirm.value = null;
      toast(`${c.no} 已删除`);
    } catch (e) {
      toast(errMsg(e));
    } finally {
      confirmBusy.value = false;
    }
  } else if (c.kind === 'force') {
    confirmBusy.value = true;
    try {
      ov.value = await managerApi.forceCompleteSchedule(c.scheduleId, c.reason ?? '');
      confirm.value = null;
      toast(`${c.no} 已完工`);
    } catch (e) {
      toast(errMsg(e));
    } finally {
      confirmBusy.value = false;
    }
  }
}

// ================= 弹层辅助 =================
const modalSchedule = computed<ManagerSchedule | null>(() => {
  const m = modal.value;
  if (!m || m.kind === 'schedule' || m.kind === 'closeException') return null;
  return findSchedule(m.targetNo);
});
const modalException = computed<ManagerException | null>(() => {
  const m = modal.value;
  if (!m || m.kind !== 'closeException') return null;
  return findException(m.targetNo);
});
const modalTitle = computed(() => {
  const m = modal.value;
  if (!m) return '';
  if (m.kind === 'schedule') return editingSchedule.value ? `修改排产单 ${editingSchedule.value.no}` : '新建排产单';
  if (m.kind === 'withdraw') return `撤回排产单 ${m.targetNo}`;
  if (m.kind === 'forceComplete') return `主管强制完工 ${m.targetNo}`;
  if (m.kind === 'bind') return `补绑工单 ${m.targetNo}`;
  return `关闭异常 ${m.targetNo}`;
});

function onDocumentKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  if (comboOpen.value) return;
  if (confirm.value) {
    confirm.value = null;
    return;
  }
  if (modal.value) closeModal();
}

onMounted(() => {
  void load();
  document.addEventListener('keydown', onDocumentKeydown);
});
onUnmounted(() => {
  document.removeEventListener('keydown', onDocumentKeydown);
  if (toastTimer) clearTimeout(toastTimer);
});

useAutoRefresh(silentRefresh, { isPaused: isPollPaused });

  return {
    WS_LIST,
    TABS,
    SCHED_FILTERS,
    EXC_FILTERS,
    STATUS_ORDER,
    WITHDRAW_PRESETS,
    FORCE_PRESETS,
    CLOSE_PRESETS,
    ov,
    loading,
    loadError,
    busy,
    syncing,
    activeTab,
    query,
    searchDraft,
    todoKind,
    orderWs,
    schedFilter,
    schedWs,
    excFilter,
    modal,
    confirm,
    editingId,
    modalRef,
    reasonRef,
    schedForm,
    productInput,
    comboOpen,
    comboQuery,
    comboActive,
    withdrawForm,
    forceForm,
    bindForm,
    excForm,
    toastMsg,
    toast,
    roleName,
    shortDate,
    subTitle,
    metrics,
    tabDefs,
    products,
    productMap,
    productName,
    prodLabel,
    defaultProductCode,
    statusCls,
    load,
    closeCombo,
    closeModal,
    setTab,
    gotoSchedules,
    gotoExceptions,
    gotoOrder,
    setTodoKind,
    setOrderWs,
    setSchedFilter,
    setSchedWs,
    setExcFilter,
    applySearch,
    clearQuery,
    q,
    d,
    openExs,
    returnedScheds,
    pendingScheds,
    unbindScheds,
    risks,
    schedTodoCount,
    todoTotal,
    todoChips,
    riskPillCls,
    riskOthers,
    riskOtherRows,
    riskOtherStart,
    riskOtherEnd,
    riskOtherPageSafe,
    riskOtherPageCount,
    goRiskOtherPage,
    activeScheduleOf,
    wsPendingOf,
    wsActiveCntOf,
    stepCls,
    pctOf,
    scheduleReceiverName,
    wsCards,
    orders,
    orderBase,
    orderMatched,
    ordersSorted,
    ordersPaged,
    orderStart,
    orderEnd,
    orderPageSafe,
    orderPageCount,
    goOrderPage,
    orderDueInfo,
    ordersPlanTotal,
    ordersScheduledTotal,
    lastSyncAt,
    syncLogs,
    refreshKingdeeOrders,
    schedules,
    schedBase,
    schedMatched,
    schedStatusCount,
    schedHint,
    findSchedule,
    findException,
    exceptions,
    excBaseCount,
    excBase,
    excMatched,
    editingSchedule,
    comboItems,
    openCombo,
    onProductInput,
    pickProduct,
    onProductBlur,
    onProductKey,
    toggleCombo,
    openNewSchedule,
    openEditSchedule,
    onOrderSelect,
    orderOptionDisabled,
    orderOptionText,
    submitSchedule,
    releaseSchedule,
    requestDeleteSchedule,
    openScheduleModal,
    setReason,
    submitWithdraw,
    submitForceComplete,
    bindCandidates,
    submitBind,
    submitCloseException,
    confirmBusy,
    confirmOk,
    modalSchedule,
    modalException,
    modalTitle,
  };
}

