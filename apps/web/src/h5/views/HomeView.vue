<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useSessionStore } from '@/shared/stores/session';
import { authApi, type UserProfile } from '@/shared/api/auth';
import { ApiError } from '@/shared/api/http';
import {
  workerApi,
  type HourlyDefectInput,
  type WorkerDefectView,
  type WorkerOverview,
  type WorkerTask,
} from '@/shared/api/worker';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';

type SheetKind =
  | ''
  | 'identity'
  | 'task'
  | 'hourly'
  | 'complete'
  | 'defectNew'
  | 'defectEdit'
  | 'logisticsNew'
  | 'rejectedLogs'
  | 'rework';

interface HourlyRow {
  defectNo?: string;
  code: string;
  qty: string;
  note: string;
  locked: boolean;
}

const router = useRouter();
const session = useSessionStore();
const sessionUser = computed(() => session.user);

const ov = ref<WorkerOverview | null>(null);
const loading = ref(true);
const loadError = ref('');
const busy = ref(false);
const sheet = ref<SheetKind>('');
const detailId = ref('');
const doneOpen = ref(false);

// ---------- 轻提示 / 确认框 ----------
const toastText = ref('');
let toastTimer: number | undefined;
function toast(msg: string): void {
  toastText.value = msg;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastText.value = '';
  }, 2800);
}

interface ConfirmState {
  title: string;
  message: string;
  okText: string;
  run: () => void | Promise<void>;
}
const confirmState = ref<ConfirmState | null>(null);
function confirmAsk(title: string, message: string, okText: string, run: () => void | Promise<void>): void {
  confirmState.value = { title, message, okText, run };
}
async function confirmOk(): Promise<void> {
  const c = confirmState.value;
  if (!c) return;
  confirmState.value = null;
  await c.run();
}

function errMsg(e: unknown, fallback = '操作失败，请重试'): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return fallback;
}

async function loadOverview(): Promise<void> {
  loading.value = true;
  try {
    ov.value = await workerApi.overview();
    loadError.value = '';
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await router.replace('/h5/login');
      return;
    }
    loadError.value = errMsg(e, '加载失败，请稍后重试');
  } finally {
    loading.value = false;
  }
}

async function runAction(fn: () => Promise<WorkerOverview>, okMsg?: string): Promise<boolean> {
  if (busy.value) return false;
  busy.value = true;
  try {
    ov.value = await fn();
    if (okMsg) toast(okMsg);
    return true;
  } catch (e) {
    toast(errMsg(e));
    return false;
  } finally {
    busy.value = false;
  }
}

function closeSheet(): void {
  sheet.value = '';
  hourlyReturnToComplete.value = false;
}

async function logout(): Promise<void> {
  await session.logout();
  await router.replace('/h5/login');
}

// ---------- 图标 / 时间格式 ----------
const ICONS: Record<string, string> = {
  tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
  records: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4.5"/>',
  logistics: '<path d="M4 7.5h13.5l-3-3M20 16.5H6.5l3 3"/>',
  camera: '<path d="M4 8.5h3l1.4-2h7.2l1.4 2h3v10H4z"/><circle cx="12" cy="13.5" r="3"/>',
  arrow: '<path d="M9 6l6 6-6 6"/>',
  empty: '<rect x="5" y="4" width="14" height="16" rx="2.5"/><path d="M8.5 9h7M8.5 13h5"/>',
};
function icon(name: string): string {
  const p = ICONS[name] ?? '';
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
function hm(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
}
function minOfIso(iso: string): number {
  if (!ov.value) return 0;
  const dayStart = Date.parse(`${ov.value.date}T00:00:00+08:00`);
  return Math.floor((new Date(iso).getTime() - dayStart) / 60000);
}
function duration(mins: number | null | undefined): string {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return `${h} 小时${r ? ` ${r} 分钟` : ''}`;
  }
  return `${m} 分钟`;
}
function shortWs(name: string | null | undefined): string {
  return String(name ?? '').replace(/车间$/, '');
}
/** 产品统一展示为「编码 名称」，如 P1 水路板（对齐 v0.5 原型 productName()） */
function prodLabelOf(name: string | null | undefined): string {
  const n = String(name ?? '');
  if (!n) return '—';
  const p = ov.value?.rules.products.find((x) => x.name === n);
  return p ? `${p.code} ${p.name}` : n;
}
function taskProd(t: WorkerTask): string {
  return `${t.productCode ?? ''} ${t.productName ?? ''}`.trim();
}
function shortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' }).format(d);
}
function flowNet(code: string): number {
  if (!code) return 0;
  let net = 0;
  for (const l of ov.value?.logistics ?? []) {
    if (l.status !== 'pending_confirm' && l.status !== 'confirmed') continue;
    if (l.toCode === code) net += l.qty;
    if (l.fromCode === code) net -= l.qty;
  }
  return net;
}

// ---------- 身份切换 ----------
const workerAccounts = ref<UserProfile[]>([]);
const identityAccounts = computed(() => {
  const order = (w: string | null): number => (w === '超焊车间' ? 0 : w === '板包车间' ? 1 : 9);
  return workerAccounts.value
    .slice()
    .sort((a, b) => {
      const d = order(a.workshopName) - order(b.workshopName);
      return d !== 0 ? d : a.employeeNo.localeCompare(b.employeeNo);
    });
});
function isCurrentAccount(a: UserProfile): boolean {
  return a.employeeNo === (ov.value?.user.employeeNo ?? sessionUser.value?.employeeNo ?? '');
}
async function openIdentity(): Promise<void> {
  sheet.value = 'identity';
  if (workerAccounts.value.length) return;
  try {
    const res = await authApi.mockAccounts();
    workerAccounts.value = res.accounts.filter((a) => a.roleCode === 'worker');
  } catch (e) {
    toast(errMsg(e, '加载演示账号失败'));
  }
}
async function switchWorker(account: UserProfile): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await session.loginMock(account.employeeNo);
    sheet.value = '';
    await loadOverview();
    toast(`已切换为 ${ov.value?.user.workshopName ?? ''}员工 ${account.name}`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busy.value = false;
  }
}

// ---------- 今日任务页 ----------
const wsTitle = computed(() => ov.value?.user.workshopName ?? '');
const att = computed(() => ov.value?.attendance ?? null);
const attLabel = computed(() => {
  const st = att.value?.status;
  if (st === 'working') return '工作中';
  if (st === 'resting') return '休息中';
  if (st === 'off_duty') return '已下班';
  return '未开工';
});
const attClass = computed(() => {
  const st = att.value?.status;
  if (st === 'working') return '';
  if (st === 'resting') return 'resting';
  if (st === 'off_duty') return 'off';
  return 'idle';
});
const currentSlot = computed(() => {
  const c = ov.value?.clockMin ?? 0;
  const h = Math.max(0, Math.min(23, Math.floor(c / 60)));
  return `${pad2(h)}:00-${pad2(h + 1)}:00`;
});

const allTasks = computed<WorkerTask[]>(() => (ov.value?.tasks ?? []).filter((t) => t.status !== 'cancelled'));
const PENDING_RANK: Record<string, number> = { in_progress: 0, returned_todo: 1, pending_report: 2, pending_receive: 3 };
const pendingTasks = computed(() =>
  allTasks.value
    .filter((t) => t.status !== 'completed')
    .slice()
    .sort((a, b) => (PENDING_RANK[a.status] ?? 9) - (PENDING_RANK[b.status] ?? 9)),
);
const doneTasks = computed(() => allTasks.value.filter((t) => t.status === 'completed'));
const waitConfirmCount = computed(() => doneTasks.value.filter((t) => t.reportStatus === 'pending_leader_confirm').length);
const waitStatsCount = computed(() => doneTasks.value.filter((t) => t.reportStatus === 'pending_stats_review').length);
const openTaskBlocker = computed(() => allTasks.value.find((t) => t.status === 'in_progress' || t.status === 'pending_report') ?? null);

const PILL_CLASS: Record<string, string> = {
  待接收: 'pending',
  进行中: 'active',
  待总报: 'report',
  已完成: 'done',
  已退回待改: 'danger',
  草稿: 'muted',
  待品质接收: 'pending',
  待判定: 'pending',
  已退回: 'danger',
  已判返修: 'repair',
  已判报废: 'danger',
  待确认: 'pending',
  已确认: 'done',
  已驳回: 'danger',
  已撤回: 'muted',
  已作废: 'muted',
  已取消: 'muted',
};
function pillClass(label: string): string {
  return PILL_CLASS[label] ?? 'muted';
}
function cardCls(t: WorkerTask): string {
  if (t.status === 'pending_receive') return 'pending';
  if (t.status === 'in_progress') return 'active';
  if (t.status === 'pending_report') return 'report';
  if (t.status === 'completed') return 'done';
  if (t.status === 'returned_todo') return 'returned';
  return '';
}
function pct(t: WorkerTask): number {
  if (!t.plannedQty) return 0;
  return Math.min(100, Math.max(0, Math.round((t.reportedQty / t.plannedQty) * 100)));
}
function timeText(t: WorkerTask): string {
  if (!t.startedAt) return '';
  if (t.endedAt) {
    return `${hm(t.startedAt)} 开始 · ${hm(t.endedAt)} 结束 · 任务用时 <b>${duration(t.elapsedMin)}</b>`;
  }
  const used = Math.max(0, (ov.value?.clockMin ?? 0) - minOfIso(t.startedAt));
  return `${hm(t.startedAt)} 开始 · 进行中 · 已用 <b>${duration(used)}</b>`;
}

const reportReminder = computed(() => {
  if (att.value?.status !== 'working') return null;
  const t = allTasks.value.find((x) => x.status === 'in_progress');
  if (!t || !t.missingSlots.length) return null;
  const workMap = new Map(t.slots.map((s) => [s.slot, s.workedMin]));
  const missMin = t.missingSlots.reduce((acc, s) => acc + (workMap.get(s) ?? 0), 0);
  if (missMin < 60) return null;
  const n = t.missingSlots.length;
  const first = t.missingSlots[0];
  const detail = n === 1 ? `${t.taskNo} · ${first} 未报` : `${t.taskNo} · ${first.split('-')[0]} 起 ${n} 个时段未报`;
  return { taskId: t.id, slot: first, title: `已忙满 ${duration(missMin)}还没报工`, detail };
});

const returnedReminder = computed(() => {
  const list = allTasks.value.filter((t) => t.status === 'returned_todo');
  if (!list.length) return null;
  const t = list[0];
  const sub = t.returnedReason
    ? `${t.returnedRoleLabel ? `${t.returnedRoleLabel}退回：` : '退回原因：'}${t.returnedReason}`
    : '原工时已保留，改完可重新提交总报';
  return {
    taskId: t.id,
    title: list.length > 1 ? `有 ${list.length} 个报工被退回，待修改重提` : `${t.taskNo} 报工被退回，待修改重提`,
    sub,
  };
});

const rejectedLogs = computed(() => (ov.value?.logistics ?? []).filter((l) => l.status === 'rejected'));
const rejectedReminder = computed(() => {
  const first = rejectedLogs.value[0];
  if (!first) return null;
  return {
    title: `有 ${rejectedLogs.value.length} 条物料物流被仓库驳回，暂不计入出入库，修改后可重提`,
    sub: `${first.logNo} · ${first.dirLabel} · 原因：${first.rejectReason || '未注明'}`,
  };
});

async function onAttendance(action: 'start' | 'rest' | 'resume' | 'end'): Promise<void> {
  if (busy.value) return;
  if (action === 'end') {
    confirmAsk('确认下班？', '下班后本段出勤封存。今天仍可再次点“开工”，会按新的一段记录出勤。', '确认下班', async () => {
      await runAction(() => workerApi.attendance('end'), '已下班，本段出勤已封存');
    });
    return;
  }
  const prev = att.value?.status;
  const msg = action === 'start' ? (prev === 'off_duty' ? '已再次开工，可以开始任务' : '已开工，可以开始任务') : action === 'rest' ? '已休息，从当前时间开始计时；继续开工时按实际时长结算' : '已继续开工，休息时长按实际扣除';
  await runAction(() => workerApi.attendance(action), msg);
}

function openTask(t: WorkerTask): void {
  detailId.value = t.id;
  detailInfoOpen.value = false;
  sheet.value = 'task';
}

async function handleStartTask(t: WorkerTask): Promise<void> {
  const ok = await runAction(() => workerApi.startTask(t.id), `开始任务 ${t.taskNo}，${hm(ov.value?.now)} 起算任务用时`);
  if (ok) detailId.value = t.id;
}

function handleFinishTask(t: WorkerTask): void {
  confirmAsk(
    `结束任务 ${t.taskNo}？`,
    '结束后进入待总报，不能继续小时报工；请确认已完成本任务。提交总报后，人还在工作中，可接下一单。',
    '结束任务',
    async () => {
      const ok = await runAction(() => workerApi.finishTask(t.id), `已结束 ${t.taskNo}，请提交总报`);
      if (ok) {
        detailId.value = t.id;
        const updated = ov.value?.tasks.find((x) => x.id === t.id);
        if (updated) openComplete(updated);
      }
    },
  );
}

// ---------- 任务详情 ----------
const detailInfoOpen = ref(false);
const detailTask = computed<WorkerTask | null>(() => ov.value?.tasks.find((t) => t.id === detailId.value) ?? null);
const detailRows = computed<Array<[string, string]>>(() => {
  const t = detailTask.value;
  if (!t) return [];
  const rows: Array<[string, string]> = [];
  rows.push(['负责人', ov.value?.user.name ?? '—']);
  rows.push(['车间 / 排产单', `${t.workshopName} / ${t.scheduleNo || '—'}`]);
  rows.push(['机台 / 线别', `${t.machineCode || '—'} / ${t.lineName || '—'}`]);
  if (t.startedAt) {
    rows.push(['开始时间', hm(t.startedAt)]);
    rows.push(['结束时间', t.endedAt ? hm(t.endedAt) : '未结束']);
    if (t.endedAt) {
      rows.push(['任务用时', `${duration(t.elapsedMin)}（含休息）`]);
    } else {
      rows.push(['任务用时', `进行中 · 已用 ${duration(Math.max(0, (ov.value?.clockMin ?? 0) - minOfIso(t.startedAt)))}`]);
    }
  }
  if (t.status === 'completed' && t.oweQty > 0) rows.push(['欠数', `${t.oweQty} 件`]);
  if (t.status === 'completed' && t.oweQty > 0 && t.oweReason) rows.push(['欠数原因', t.oweReason]);
  if (t.note) rows.push(['备注', t.note]);
  return rows;
});
const detailDefects = computed<WorkerDefectView[]>(() => detailTask.value?.defects ?? []);
function defectCodeChip(codeName: string): string {
  return ov.value?.defectCodes.find((c) => c.name === codeName)?.code ?? '';
}
function detailHint(t: WorkerTask): string {
  if (t.status === 'returned_todo') {
    const by = t.returnedRoleLabel ? `${t.returnedRoleLabel}已退回` : '报工已退回';
    const reason = t.returnedReason ? `：${t.returnedReason}` : '';
    return `${by}${reason}。任务工时按原结束时间保留，请修改小时报工后重新提交总报。`;
  }
  if (t.status === 'completed' && t.reportStatus === 'pending_leader_confirm') {
    return '总报已提交，等待班组长确认；确认前如发现数量有误，请联系班组长退回报工单后再修改。';
  }
  if (t.status === 'completed' && t.reportStatus === 'pending_stats_review') {
    return '班组长已确认，等待统计复核；复核封存前如需修改数量请联系统计员退回报工单，复核封存后只能由统计员改数并留痕。';
  }
  if (t.status === 'completed' && t.reportReviewed) {
    return '该任务报工已复核并按单封存，不能再补登或变更次品；如需修正请联系统计员直接改数并留痕。';
  }
  return '';
}

async function withdrawDefect(d: WorkerDefectView): Promise<void> {
  await runAction(() => workerApi.withdrawDefect(d.id), '已撤回到草稿，可修改后重新提交');
}
async function resubmitDefect(d: WorkerDefectView): Promise<void> {
  await runAction(() => workerApi.resubmitDefect(d.id), '已重新提交，等待品质接收');
}

// ---------- 次品登记 / 修改 ----------
const defectEligibleTasks = computed(() =>
  allTasks.value.filter((t) => t.status === 'completed' && t.defectAvailable > 0 && t.completionOccupied === 0 && !t.reportReviewed),
);
const defectBlockedCount = computed(
  () => allTasks.value.filter((t) => t.status === 'completed' && t.defectAvailable > 0 && t.completionOccupied > 0 && !t.reportReviewed).length,
);
const defectSealedCount = computed(
  () => allTasks.value.filter((t) => t.status === 'completed' && t.defectAvailable > 0 && t.reportReviewed).length,
);
const defectNewTaskId = ref('');
const defectNewCode = ref('');
const defectNewQty = ref('1');
const defectNewNote = ref('');
const defectNewError = ref('');
const defectNewTask = computed(() => ov.value?.tasks.find((t) => t.id === defectNewTaskId.value) ?? null);
function openDefectNew(taskId = ''): void {
  defectNewTaskId.value = taskId;
  defectNewCode.value = ov.value?.defectCodes[0]?.name ?? '';
  defectNewQty.value = '1';
  defectNewNote.value = '';
  defectNewError.value = '';
  sheet.value = 'defectNew';
}
async function submitDefectNew(): Promise<void> {
  const t = defectNewTask.value;
  if (!t) {
    defectNewError.value = '请选择关联任务';
    return;
  }
  const qty = Number(defectNewQty.value);
  if (!Number.isInteger(qty) || qty <= 0) {
    defectNewError.value = '次品数量必须为大于 0 的整数';
    return;
  }
  if (qty > t.defectAvailable) {
    defectNewError.value = `该任务还可登记次品 ${t.defectAvailable} 件`;
    return;
  }
  if (!defectNewCode.value) {
    defectNewError.value = '请选择不良代码';
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    ov.value = await workerApi.createDefect({
      taskId: t.id,
      code: defectNewCode.value,
      qty,
      note: defectNewNote.value.trim() || undefined,
    });
    toast('次品单已提交，等待品质接收');
    detailId.value = t.id;
    detailInfoOpen.value = false;
    sheet.value = 'task';
  } catch (e) {
    defectNewError.value = errMsg(e);
  } finally {
    busy.value = false;
  }
}

const defectEditId = ref('');
const defectEditCode = ref('');
const defectEditQty = ref('1');
const defectEditNote = ref('');
const defectEditError = ref('');
function openDefectEdit(d: WorkerDefectView): void {
  defectEditId.value = d.id;
  defectEditCode.value = d.code;
  defectEditQty.value = String(d.qty);
  defectEditNote.value = d.note || '';
  defectEditError.value = '';
  sheet.value = 'defectEdit';
}
async function submitDefectEdit(): Promise<void> {
  const d = ov.value?.defectReports.find((x) => x.id === defectEditId.value);
  if (!d) return;
  const qty = Number(defectEditQty.value);
  if (!Number.isInteger(qty) || qty <= 0) {
    defectEditError.value = '次品数量必须为大于 0 的整数';
    return;
  }
  if (!defectEditCode.value) {
    defectEditError.value = '请选择不良代码';
    return;
  }
  if (busy.value) return;
  busy.value = true;
  const wasReturned = d.status === 'returned';
  try {
    ov.value = await workerApi.editDefect(d.id, {
      code: defectEditCode.value,
      qty,
      note: defectEditNote.value.trim() || undefined,
    });
    toast(wasReturned ? '已退回次品单已修改，请点“重新提交”' : '草稿已修改');
    detailId.value = d.taskId;
    detailInfoOpen.value = false;
    sheet.value = 'task';
  } catch (e) {
    defectEditError.value = errMsg(e);
  } finally {
    busy.value = false;
  }
}

// ---------- 小时报工 ----------
const hourlyTaskId = ref('');
const hourlySlot = ref('');
const hourlyQty = ref('');
const hourlyNote = ref('');
const hourlyDefectOn = ref(false);
const hourlyRows = ref<HourlyRow[]>([]);
const hourlyError = ref('');
const hourlyDefError = ref('');
const hourlyReturnToComplete = ref(false);

const hourlyTask = computed(() => ov.value?.tasks.find((t) => t.id === hourlyTaskId.value) ?? null);
const hourlyEdit = computed(() => hourlyTask.value?.hours.find((h) => h.slot === hourlySlot.value) ?? null);
const hourlyBase = computed(() => {
  const t = hourlyTask.value;
  if (!t) return 0;
  return t.reportedQty - (hourlyEdit.value?.qty ?? 0);
});
const hourlyOldRecs = computed<WorkerDefectView[]>(() => {
  const t = hourlyTask.value;
  if (!t) return [];
  return t.defects.filter((d) => d.source === 'hourly' && d.hourSlot === hourlySlot.value && d.status !== 'draft');
});
const hourlyOtherDefects = computed(() => {
  const t = hourlyTask.value;
  if (!t) return 0;
  const oldSum = hourlyOldRecs.value.reduce((acc, d) => acc + d.qty, 0);
  return Math.max(0, t.defectQty - oldSum);
});
const hourlyHasLocked = computed(() => hourlyRows.value.some((r) => r.locked));

function firstDefectCode(): string {
  return ov.value?.defectCodes[0]?.name ?? '';
}

function loadHourlyDraft(task: WorkerTask, slot: string): void {
  const recs = task.defects.filter((d) => d.source === 'hourly' && d.hourSlot === slot && d.status !== 'draft');
  hourlyDefectOn.value = recs.length > 0;
  hourlyRows.value = recs.length
    ? recs.map((d) => ({
        defectNo: d.defectNo,
        code: d.code,
        qty: String(d.qty),
        note: d.note || '',
        locked: !(d.status === 'pending_receive' && !d.received),
      }))
    : [{ code: firstDefectCode(), qty: '', note: '', locked: false }];
  const h = task.hours.find((x) => x.slot === slot);
  hourlyQty.value = h ? String(h.qty) : '';
  hourlyNote.value = '';
  hourlyError.value = '';
  hourlyDefError.value = '';
}

function openHourly(task: WorkerTask, slot = '', returnToComplete = false): void {
  hourlyTaskId.value = task.id;
  hourlyReturnToComplete.value = returnToComplete;
  const slotList = task.slots.map((s) => s.slot);
  let target = '';
  if (slot && slotList.includes(slot)) {
    target = slot;
  } else if (task.status === 'pending_report' || task.status === 'returned_todo') {
    const reported = task.hours
      .map((h) => h.slot)
      .filter((s) => slotList.includes(s))
      .sort((a, b) => a.localeCompare(b))
      .pop();
    target = reported || slotList[slotList.length - 1] || '';
  } else if (slotList.includes(currentSlot.value)) {
    target = currentSlot.value;
  } else {
    target = slotList[slotList.length - 1] || '';
  }
  hourlySlot.value = target;
  loadHourlyDraft(task, target);
  sheet.value = 'hourly';
}

function changeHourlySlot(value: string): void {
  hourlySlot.value = value;
  if (hourlyTask.value) loadHourlyDraft(hourlyTask.value, value);
}
function addHourlyDefectRow(): void {
  const used = hourlyRows.value.map((r) => r.code);
  const next = ov.value?.defectCodes.find((c) => !used.includes(c.name));
  if (!next) {
    toast('本时段已登记全部不良代码，可直接修改数量');
    return;
  }
  hourlyRows.value.push({ code: next.name, qty: '', note: '', locked: false });
}
function removeHourlyDefectRow(i: number): void {
  const r = hourlyRows.value[i];
  if (!r || r.locked || hourlyRows.value.length <= 1) return;
  hourlyRows.value.splice(i, 1);
}

interface ParsedDefects {
  err: string;
  list: Array<{ defectNo?: string; code: string; qty: number; note: string; locked: boolean }>;
  sum: number;
}
function parseHourlyRows(): ParsedDefects {
  if (!hourlyDefectOn.value) return { err: '', list: [], sum: 0 };
  const rows = hourlyRows.value;
  if (!rows.length) return { err: '请至少填写一条次品记录', list: [], sum: 0 };
  const list: ParsedDefects['list'] = [];
  const seen: Record<string, boolean> = {};
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const code = String(r.code || '');
    const qtyRaw = String(r.qty == null ? '' : r.qty).trim();
    const note = String(r.note || '').trim();
    if (r.locked) {
      if (code) seen[code] = true;
      list.push({ defectNo: r.defectNo, code, qty: Number(qtyRaw) || 0, note, locked: true });
      continue;
    }
    if (!qtyRaw) return { err: `第 ${i + 1} 行请填写次品数量`, list: [], sum: 0 };
    const q = Number(qtyRaw);
    if (!Number.isInteger(q) || q <= 0) return { err: `第 ${i + 1} 行次品数量必须为大于 0 的整数`, list: [], sum: 0 };
    if (!code) return { err: `第 ${i + 1} 行请选择不良代码`, list: [], sum: 0 };
    if (seen[code]) return { err: `不良代码“${code}”重复，请合并为一行`, list: [], sum: 0 };
    seen[code] = true;
    list.push({ defectNo: r.defectNo, code, qty: q, note, locked: false });
  }
  const sum = list.reduce((acc, x) => acc + (x.qty || 0), 0);
  return { err: '', list, sum };
}

const hourlyPreview = computed(() => {
  const defOn = hourlyDefectOn.value;
  const parsed: ParsedDefects = defOn ? parseHourlyRows() : { err: '', list: [], sum: 0 };
  let err = '';
  let defErr = '';
  let q: number | null = null;
  let newCum: number | null = null;
  const raw = String(hourlyQty.value ?? '').trim();
  if (raw) {
    q = Number(raw);
    if (!Number.isInteger(q) || q < 0) {
      err = '请输入非负整数完工数';
    } else {
      newCum = hourlyBase.value + q;
      if (newCum < hourlyOtherDefects.value) err = `累计已报不能低于其他次品 ${hourlyOtherDefects.value} 件`;
    }
  }
  if (defOn) {
    defErr = parsed.err;
    if (!defErr && newCum != null && !err) {
      const finalDef = hourlyOtherDefects.value + parsed.sum;
      if (finalDef > newCum) defErr = `次品累计 ${finalDef} 件不能超过累计完工 ${newCum} 件`;
    }
  }
  return { err, defErr, q, newCum, parsed, sum: parsed.sum, count: parsed.list.length };
});

async function submitHour(): Promise<void> {
  const t = hourlyTask.value;
  if (!t || busy.value) return;
  const returned = t.status === 'returned_todo';
  if (!returned) {
    const st = att.value?.status;
    if (st === 'not_started') {
      toast('先开工再报工');
      return;
    }
    if (st === 'off_duty') {
      toast('已下班，先重新开工');
      return;
    }
    if (st === 'resting') {
      toast('休息中不能报工，先点“继续开工”');
      return;
    }
  }
  const pv = hourlyPreview.value;
  if (pv.err) {
    hourlyError.value = pv.err;
    return;
  }
  if (pv.defErr) {
    hourlyDefError.value = pv.defErr;
    return;
  }
  if (pv.q == null || pv.newCum == null) {
    hourlyError.value = '请输入本时段完工数';
    return;
  }
  const defects: HourlyDefectInput[] = hourlyDefectOn.value
    ? pv.parsed.list.map((r) => ({ defectNo: r.defectNo, code: r.code, qty: r.qty, note: r.note || undefined }))
    : [];
  const wasEdit = !!hourlyEdit.value;
  const msg = `${wasEdit ? '已修改' : '已报'} ${hourlySlot.value} ${pv.q} 件${hourlyDefectOn.value && pv.sum ? `，次品 +${pv.sum}（${pv.count} 种）` : ''}，累计已报 ${pv.newCum} 件`;
  const ok = await runAction(
    () =>
      workerApi.saveHourly(t.id, {
        slot: hourlySlot.value,
        qty: pv.q as number,
        note: hourlyNote.value.trim() || undefined,
        defectOn: hourlyDefectOn.value,
        defects,
      }),
    msg,
  );
  if (!ok) return;
  const updated = ov.value?.tasks.find((x) => x.id === t.id);
  if (hourlyReturnToComplete.value && updated && ['pending_report', 'returned_todo'].includes(updated.status)) {
    openComplete(updated);
  } else {
    hourlyReturnToComplete.value = false;
    sheet.value = '';
  }
}

function deleteHourly(): void {
  const t = hourlyTask.value;
  if (!t || !hourlyEdit.value || busy.value) return;
  const slot = hourlySlot.value;
  const linkedCount = hourlyOldRecs.value.length;
  confirmAsk(
    `删除 ${slot} 报工？`,
    `删除后将自动重算累计已报与进度${linkedCount ? `，同时撤回本时段登记的 ${linkedCount} 条次品记录` : ''}。`,
    '删除',
    async () => {
      const ok = await runAction(() => workerApi.deleteHourly(t.id, slot), `已删除 ${slot} 报工`);
      if (!ok) return;
      const updated = ov.value?.tasks.find((x) => x.id === t.id);
      if (hourlyReturnToComplete.value && updated && ['pending_report', 'returned_todo'].includes(updated.status)) {
        openComplete(updated);
      } else {
        hourlyReturnToComplete.value = false;
        sheet.value = '';
      }
    },
  );
}

// ---------- 总报 ----------
const completeTaskId = ref('');
const completeOwe = ref('');
const completePhoto = ref('');
const completePhotoCount = ref<number | null>(null);
const completePhotoAt = ref('');
const completeError = ref('');
const completeTask = computed(() => ov.value?.tasks.find((t) => t.id === completeTaskId.value) ?? null);

function openComplete(task: WorkerTask): void {
  completeTaskId.value = task.id;
  completeOwe.value = task.status === 'returned_todo' ? task.oweReason || '' : '';
  completePhoto.value = '';
  completePhotoCount.value = null;
  completePhotoAt.value = '';
  completeError.value = '';
  sheet.value = 'complete';
}

const completeErr = computed(() => {
  const t = completeTask.value;
  if (!t) return '缺少任务信息';
  const total = t.reportedQty;
  if (total < t.defectQty) return `总报不能低于已登记次品数 ${t.defectQty}`;
  const floor = t.defectQty + t.returnedHoldQty + t.completionOccupied;
  if (total < floor) return `总报不能低于已报次品（含退回暂扣）与已入库占用 ${floor} 件`;
  if (t.photoRequired && !completePhoto.value) return '请先拍机器计数器照片，供班组长核对';
  if (t.photoRequired && completePhoto.value && (completePhotoCount.value == null || completePhotoCount.value !== total)) {
    return `照片计数器 ${String(completePhotoCount.value ?? '—').padStart(4, '0')} 与当前累计已报 ${total} 件不一致，请重拍`;
  }
  const needShift = t.status !== 'returned_todo';
  if (needShift) {
    const st = att.value?.status;
    if (st === 'resting') return '休息中，请先点顶部“继续开工”再提交总报';
    if (st === 'off_duty') return '今日已下班，请先点顶部“开工”再提交总报';
    if (st !== 'working') return '当前未在工作中，请先点顶部“开工”再提交总报';
  }
  if (total < t.plannedQty && !completeOwe.value.trim()) {
    return `总报比任务数少 ${t.plannedQty - total} 件，请填写欠数原因`;
  }
  return '';
});

function xmlEsc(s: string): string {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] as string);
}
function makeCounterPhoto(t: WorkerTask, owner: string, date: string, at: string): string {
  const count = t.reportedQty || 0;
  const padN = String(count).padStart(4, '0');
  const machine = xmlEsc(t.machineCode || t.machineName || '—');
  const task = xmlEsc(t.taskNo || '');
  const ownerEsc = xmlEsc(owner);
  const meta = xmlEsc(`${date.slice(5)} ${at}`);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2c3438"/><stop offset="1" stop-color="#11171a"/></linearGradient></defs>' +
    '<rect width="640" height="320" fill="url(#g)"/>' +
    '<rect x="26" y="26" width="588" height="268" rx="18" fill="#1a2226" stroke="#3d4a4f" stroke-width="3"/>' +
    '<text x="56" y="72" font-family="Arial,sans-serif" font-size="22" fill="#8fa2a8" letter-spacing="3">MACHINE COUNTER</text>' +
    `<text x="584" y="72" text-anchor="end" font-family="Arial,sans-serif" font-size="22" fill="#8fa2a8">${machine}</text>` +
    '<rect x="56" y="94" width="528" height="126" rx="10" fill="#0a0e0f" stroke="#2f3a3e" stroke-width="2"/>' +
    `<text x="320" y="184" text-anchor="middle" font-family="Consolas,Menlo,monospace" font-size="96" font-weight="700" fill="#ff5b4d" letter-spacing="10">${padN}</text>` +
    `<text x="56" y="256" font-family="Arial,sans-serif" font-size="20" fill="#c8d6da">${task} · ${ownerEsc}</text>` +
    `<text x="584" y="256" text-anchor="end" font-family="Arial,sans-serif" font-size="20" fill="#c8d6da">${meta}</text>` +
    '<rect x="440" y="272" width="174" height="22" rx="11" fill="#f3c969" opacity="0.92"/>' +
    '<text x="527" y="288" text-anchor="middle" font-family="Arial,sans-serif" font-size="13" font-weight="700" fill="#3a2c07">演示拍照</text>' +
    '</svg>';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
function capturePhoto(): void {
  const t = completeTask.value;
  if (!t || !ov.value) return;
  completePhotoCount.value = t.reportedQty;
  completePhotoAt.value = hm(ov.value.now);
  completePhoto.value = makeCounterPhoto(t, ov.value.user.name, ov.value.date, completePhotoAt.value);
  toast(`已拍机器计数器照片（计数 ${String(t.reportedQty).padStart(4, '0')}），提交后由班组长核对`);
}
function clearPhoto(): void {
  completePhoto.value = '';
  completePhotoCount.value = null;
  completePhotoAt.value = '';
}

async function submitTotal(): Promise<void> {
  const t = completeTask.value;
  if (!t || busy.value) return;
  const err = completeErr.value;
  if (err) {
    completeError.value = err;
    toast(err);
    return;
  }
  completeError.value = '';
  const ok = await runAction(
    () =>
      workerApi.submitTotal(t.id, {
        totalQty: t.reportedQty,
        oweReason: completeOwe.value.trim() || undefined,
        photoCount: t.photoRequired ? completePhotoCount.value ?? undefined : undefined,
        photoDataUrl: t.photoRequired ? completePhoto.value : undefined,
      }),
    '总报已提交，待班组长确认；人还在工作中，可接下一单',
  );
  if (ok) {
    hourlyReturnToComplete.value = false;
    sheet.value = '';
  }
}

// ---------- 物料物流 ----------
const logDir = ref('领料');
const logTaskId = ref('');
const logProductCode = ref('');
const logProductInput = ref('');
const logProductQuery = ref('');
const logProductOpen = ref(false);
const logProductActive = ref(0);
const logFromCode = ref('');
const logToCode = ref('');
const logQty = ref('');
const logNote = ref('');
const logError = ref('');
const logDirs = computed(() => ['领料', '退料', ov.value?.rules.completionDir ?? '完工入库']);
const logIsComp = computed(() => logDir.value === (ov.value?.rules.completionDir ?? ''));
const warehouseName = (code: string): string => {
  if (code === 'WH-WIP') return '车间在制';
  return ov.value?.rules.warehouses.find((w) => w.code === code)?.name ?? code;
};
const logProductPool = computed(() => ov.value?.rules.products ?? []);
function logProductLabel(p: { code: string; name: string }): string {
  return `${p.code} · ${p.name}`;
}
const logProductItems = computed(() => {
  const pool = logProductPool.value;
  const keys = logProductQuery.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!keys.length) return pool;
  return pool.filter((p) => {
    const hay = `${p.code} ${p.name} ${p.code} · ${p.name}`.toLowerCase();
    return keys.every((k) => hay.includes(k));
  });
});
function resetLogProductCombo(): void {
  logProductQuery.value = '';
  logProductOpen.value = false;
  logProductActive.value = 0;
}
function setLogProductByCode(code: string): void {
  const p = logProductPool.value.find((x) => x.code === code);
  logProductCode.value = p?.code ?? '';
  logProductInput.value = p ? logProductLabel(p) : '';
  resetLogProductCombo();
}
function initLogDir(dir: string): void {
  const wsCode = ov.value?.user.workshopCode ?? '';
  logDir.value = dir;
  logTaskId.value = '';
  setLogProductByCode(ov.value?.rules.products[0]?.code ?? '');
  if (dir === '领料') {
    logFromCode.value = wsCode === 'CHAO_HAN' ? 'WH-WELD' : 'WH-HJ-FG';
    logToCode.value = wsCode === 'CHAO_HAN' ? 'WH-HJ-LINE' : 'WH-BB-LINE';
  } else if (dir === '退料') {
    logFromCode.value = wsCode === 'CHAO_HAN' ? 'WH-HJ-LINE' : 'WH-BB-LINE';
    logToCode.value = wsCode === 'CHAO_HAN' ? 'WH-WELD' : 'WH-HJ-FG';
  } else {
    const fg = ov.value?.rules.warehouses.find((w) => w.name === ov.value?.rules.completionTargetName);
    logFromCode.value = 'WH-WIP';
    logToCode.value = fg?.code ?? (wsCode === 'CHAO_HAN' ? 'WH-HJ-FG' : 'WH-BB-FG');
  }
}
function openLogistics(): void {
  logQty.value = '';
  logNote.value = '';
  logError.value = '';
  initLogDir('领料');
  sheet.value = 'logisticsNew';
}
function onLogProductFocus(e: FocusEvent): void {
  const inp = e.target as HTMLInputElement;
  const p = logProductPool.value.find((x) => x.code === logProductCode.value);
  // 已选中产品时，点进输入框自动全选，直接打字即可替换关键字
  if (p && inp.value === logProductLabel(p)) {
    window.setTimeout(() => {
      if (document.activeElement === inp) inp.select();
    }, 0);
  }
}
function onLogProductInput(e: Event): void {
  const v = String((e.target as HTMLInputElement).value ?? '');
  logProductInput.value = v;
  logError.value = '';
  const trimmed = v.trim();
  if (!trimmed) {
    logProductCode.value = '';
    logProductQuery.value = '';
    logProductOpen.value = false;
    return;
  }
  const lower = trimmed.toLowerCase();
  const exact = logProductPool.value.find(
    (p) => p.code.toLowerCase() === lower || p.name.toLowerCase() === lower || logProductLabel(p).toLowerCase() === lower,
  );
  logProductCode.value = exact?.code ?? '';
  logProductQuery.value = v;
  logProductOpen.value = true;
  const idx = logProductItems.value.findIndex((x) => x.code === logProductCode.value);
  logProductActive.value = idx >= 0 ? idx : 0;
}
function pickLogProduct(code: string): void {
  const p = logProductPool.value.find((x) => x.code === code);
  if (!p) return;
  logProductCode.value = p.code;
  logProductInput.value = logProductLabel(p);
  logError.value = '';
  resetLogProductCombo();
}
function clearLogProduct(): void {
  logProductCode.value = '';
  logProductInput.value = '';
  logError.value = '';
  resetLogProductCombo();
  window.setTimeout(() => {
    const inp = document.getElementById('lprodInput') as HTMLInputElement | null;
    if (inp) inp.focus();
  }, 0);
}
function onLogProductBlur(): void {
  window.setTimeout(() => {
    const inp = document.getElementById('lprodInput');
    if (document.activeElement !== inp) logProductOpen.value = false;
  }, 180);
}
function toggleLogProductCombo(): void {
  if (logProductOpen.value) {
    logProductOpen.value = false;
    return;
  }
  const p = logProductPool.value.find((x) => x.code === logProductCode.value);
  logProductQuery.value = p && logProductInput.value === logProductLabel(p) ? '' : logProductInput.value;
  logProductOpen.value = true;
  const idx = logProductItems.value.findIndex((x) => x.code === logProductCode.value);
  logProductActive.value = idx >= 0 ? idx : 0;
}
function onLogProductKey(e: KeyboardEvent): void {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!logProductOpen.value) {
      const p = logProductPool.value.find((x) => x.code === logProductCode.value);
      logProductQuery.value = p && logProductInput.value === logProductLabel(p) ? '' : logProductInput.value;
      logProductOpen.value = true;
      const idx = logProductItems.value.findIndex((x) => x.code === logProductCode.value);
      logProductActive.value = idx >= 0 ? idx : 0;
    }
    const list = logProductItems.value;
    if (!list.length) return;
    let idx = logProductActive.value;
    if (idx < 0 || idx >= list.length) idx = 0;
    else idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    logProductActive.value = idx;
    const el = document.getElementById(`lprod-opt-${idx}`);
    if (el && 'scrollIntoView' in el) el.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (e.key === 'Enter' && logProductOpen.value) {
    const item = logProductItems.value[logProductActive.value] || logProductItems.value[0];
    if (item) {
      e.preventDefault();
      pickLogProduct(item.code);
    }
    return;
  }
  if (e.key === 'Escape' && logProductOpen.value) {
    e.preventDefault();
    e.stopPropagation();
    logProductOpen.value = false;
  }
}
const logTaskOptions = computed<WorkerTask[]>(() => {
  if (logIsComp.value) {
    return allTasks.value.filter((t) => t.workshopCode === ov.value?.user.workshopCode && t.inboundable > 0 && t.status !== 'cancelled');
  }
  return allTasks.value.filter((t) => t.status !== 'cancelled');
});
const logTask = computed(() => allTasks.value.find((t) => t.id === logTaskId.value) ?? null);
function onLogDirClick(dir: string): void {
  initLogDir(dir);
}
function onLogTaskChange(): void {
  logError.value = '';
  if (!logTask.value) resetLogProductCombo();
}

function submitLogistics(): void {
  const o = ov.value;
  if (!o || busy.value) return;
  const qty = Number(logQty.value);
  if (!Number.isInteger(qty) || qty <= 0) {
    logError.value = '数量必须为大于 0 的整数';
    return;
  }
  const note = logNote.value.trim();
  const productName = o.rules.products.find((p) => p.code === logProductCode.value)?.name ?? '';
  let summary = '';
  if (logIsComp.value) {
    const t = logTask.value;
    if (!t) {
      logError.value = `${logDir.value}必须关联任务`;
      return;
    }
    if (t.inboundable <= 0) {
      logError.value = `该任务暂无可${logDir.value}数量，请先报工并确认累计已报后再提交`;
      return;
    }
    if (qty > t.inboundable) {
      logError.value = `这个任务最多还能${logDir.value} ${t.inboundable} 件（已扣次品和已提交的物料物流）`;
      return;
    }
    summary = `${logDir.value} · ${t.productName} × ${qty} 件 · 车间在制 → ${o.rules.completionTargetName} · 关联 ${t.taskNo}（${t.procLabel}）`;
    if (note) summary += ` · 备注：${note}`;
  } else {
    if (!logFromCode.value || !logToCode.value) {
      logError.value = '请选择调出仓和调入仓';
      return;
    }
    if (logFromCode.value === logToCode.value) {
      logError.value = '调出仓与调入仓不能相同';
      return;
    }
    const t = logTask.value;
    if (!t && !logProductCode.value) {
      logError.value = '请选择产品（输入料号或名称关键字搜索）';
      return;
    }
    const prodName = t ? t.productName : productName;
    summary = `${logDir.value} · ${prodName} × ${qty} 件 · ${warehouseName(logFromCode.value)} → ${warehouseName(logToCode.value)}`;
    if (t) summary += ` · 关联 ${t.taskNo}（${t.procLabel}）`;
    if (note) summary += ` · 备注：${note}`;
  }
  summary += '。提交后立即计入出入库；仓库确认只做记录，仍可驳回让你改数重提。';
  logError.value = '';
  confirmAsk('确认提交物料物流？', summary, '确认提交', async () => {
    if (busy.value) return;
    busy.value = true;
    try {
      ov.value = await workerApi.createLogistics({
        dir: logDir.value,
        taskId: logTaskId.value || undefined,
        fromCode: logIsComp.value ? undefined : logFromCode.value,
        toCode: logIsComp.value ? undefined : logToCode.value,
        productCode: logIsComp.value ? undefined : logProductCode.value || undefined,
        qty,
        note: note || undefined,
      });
      const newest = ov.value.logistics[0];
      toast(`已提交物料物流 ${newest?.logNo ?? ''}，出入库已生效；仓储确认仅作记录`);
      sheet.value = '';
    } catch (e) {
      logError.value = errMsg(e);
      sheet.value = 'logisticsNew';
    } finally {
      busy.value = false;
    }
  });
}

// ---------- 被驳回物流 / 返工 ----------
const rejDraft = reactive<Record<string, { qty: string; note: string }>>({});
function openRejectedLogs(): void {
  for (const l of rejectedLogs.value) {
    if (!rejDraft[l.id]) rejDraft[l.id] = { qty: String(l.qty), note: '' };
  }
  sheet.value = 'rejectedLogs';
}
async function resubmitLog(id: string): Promise<void> {
  const draft = rejDraft[id];
  if (!draft) return;
  const qty = Number(draft.qty);
  if (!Number.isInteger(qty) || qty <= 0) {
    toast('重提数量必须为大于 0 的整数');
    return;
  }
  const ok = await runAction(
    () => workerApi.resubmitLogistics(id, { qty, note: draft.note.trim() || undefined }),
    '已修改重提，新单等待仓储确认',
  );
  if (ok) delete rejDraft[id];
}

async function startRework(id: string, no: string): Promise<void> {
  await runAction(() => workerApi.startRework(id), `已开始返工任务 ${no}`);
}
async function finishRework(id: string, no: string): Promise<void> {
  await runAction(() => workerApi.finishRework(id), `已完成返工任务 ${no}`);
}

function isPollPaused(): boolean {
  return loading.value || busy.value || !!confirmState.value || !!sheet.value;
}

async function silentRefresh(): Promise<boolean> {
  if (isPollPaused()) return true;
  if (!sessionUser.value || sessionUser.value.roleCode !== 'worker') return true;
  try {
    const data = await workerApi.overview();
    if (isPollPaused()) return true;
    if (!sessionUser.value || sessionUser.value.roleCode !== 'worker') return true;
    ov.value = data;
    if (loadError.value) loadError.value = '';
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await router.replace('/h5/login');
      return false;
    }
    return false;
  }
}

useAutoRefresh(silentRefresh, { isPaused: isPollPaused });

onMounted(async () => {
  await session.ensureLoaded();
  if (!session.user) {
    await router.replace('/h5/login');
    return;
  }
  if (session.user.roleCode === 'worker') await loadOverview();
  else loading.value = false;
});
onBeforeUnmount(() => {
  if (toastTimer) window.clearTimeout(toastTimer);
});

// 暴露给模板使用的只读引用
const userName = computed(() => ov.value?.user.name ?? sessionUser.value?.name ?? '');
</script>

<template>
  <div v-if="!sessionUser" class="w-state-box">正在加载…</div>

  <div v-else-if="sessionUser.roleCode !== 'worker'" class="w-state-box" style="padding-top: 80px">
    <p>当前登录身份为「{{ sessionUser.roleLabel }}」，员工 H5 仅限员工账号使用。</p>
    <button type="button" class="w-btn primary" @click="logout">退出并切换账号</button>
  </div>

  <div v-else class="h5-stage worker-h5 app-shell">
    <div class="h5">
      <div class="h5-in" :class="{ 'sheet-open': !!sheet }">
        <div class="w-topbar">
          <div class="w-top-id">
            <span class="w-avatar">{{ userName.slice(0, 1) }}</span>
            <div>
              <div class="w-user">{{ userName }}</div>
              <div class="w-meta">{{ wsTitle }}车间</div>
            </div>
          </div>
          <div class="w-top-actions">
            <button type="button" class="w-top-btn primary" @click="openIdentity">切换</button>
          </div>
        </div>

        <div class="w-body">
          <div v-if="loading" class="w-state-box">正在加载今日任务…</div>
          <div v-else-if="loadError" class="w-state-box">
            <div>{{ loadError }}</div>
            <button type="button" class="w-btn primary" @click="loadOverview">重试</button>
          </div>
          <div v-else-if="ov" class="w-page">
            <div class="w-page-head">
              <div>
                <div class="w-page-title">今日任务</div>
                <div class="w-page-sub">{{ wsTitle }}车间 · {{ ov.date }} · 待办 {{ pendingTasks.length }} 个</div>
              </div>
            </div>

            <section class="w-att-card" :class="attClass" aria-label="今日出勤">
              <span class="w-att-state">{{ attLabel }}</span>
              <div class="w-att-actions">
                <template v-if="att?.status === 'not_started' || att?.status === 'off_duty'">
                  <button type="button" class="w-btn main" :disabled="busy" @click="onAttendance('start')">开工</button>
                </template>
                <template v-else-if="att?.status === 'working'">
                  <button type="button" class="w-btn outline" :disabled="busy" @click="onAttendance('rest')">休息</button>
                  <button type="button" class="w-btn main" :disabled="busy" @click="onAttendance('end')">下班</button>
                </template>
                <template v-else-if="att?.status === 'resting'">
                  <button type="button" class="w-btn main" :disabled="busy" @click="onAttendance('resume')">继续开工</button>
                  <button type="button" class="w-btn outline" :disabled="busy" @click="onAttendance('end')">下班</button>
                </template>
              </div>
            </section>

            <button type="button" class="w-log-apply" @click="openLogistics">
              <span class="w-log-apply-ico" v-html="icon('logistics')"></span>
              <span class="w-log-apply-text">
                <strong>物料物流</strong>
                <small>领料 · 退料 · {{ ov.rules.completionDir }}</small>
              </span>
              <span class="w-log-apply-arrow" v-html="icon('arrow')"></span>
            </button>

            <div v-if="rejectedReminder" class="w-report-remind w-return-remind" role="status">
              <span class="w-remind-badge">物料驳回</span>
              <div class="w-remind-text">
                <b>{{ rejectedReminder.title }}</b>
                <span>{{ rejectedReminder.sub }}</span>
              </div>
              <button type="button" class="w-remind-btn" @click="openRejectedLogs">去处理</button>
            </div>

            <div v-if="reportReminder" class="w-report-remind" role="status">
              <span class="w-remind-badge">小提醒</span>
              <div class="w-remind-text">
                <b>{{ reportReminder.title }}</b>
                <span>{{ reportReminder.detail }}</span>
              </div>
              <button
                type="button"
                class="w-remind-btn"
                @click="pendingTasks.find((x) => x.id === reportReminder?.taskId) && openHourly(pendingTasks.find((x) => x.id === reportReminder?.taskId) as WorkerTask, reportReminder?.slot)"
              >
                去报工
              </button>
            </div>

            <div v-if="returnedReminder" class="w-report-remind w-return-remind" role="status">
              <span class="w-remind-badge">报工退回</span>
              <div class="w-remind-text">
                <b>{{ returnedReminder.title }}</b>
                <span>{{ returnedReminder.sub }}</span>
              </div>
              <button
                type="button"
                class="w-remind-btn"
                @click="doneOpen = false; pendingTasks.find((x) => x.id === returnedReminder?.taskId) && openComplete(pendingTasks.find((x) => x.id === returnedReminder?.taskId) as WorkerTask)"
              >
                去修改
              </button>
            </div>

            <button v-if="ov.reworkTasks.length" type="button" class="w-log-apply" @click="sheet = 'rework'">
              <span class="w-log-apply-ico" v-html="icon('records')"></span>
              <span class="w-log-apply-text">
                <strong>返工任务</strong>
                <small>待接收 · 进行中 · 已完成</small>
              </span>
              <span class="w-pill pending">{{ ov.reworkTasks.filter((r) => r.status === 'pending_receive' || r.status === 'in_progress').length }} 个待办</span>
            </button>

            <div class="w-task-list">
              <template v-if="pendingTasks.length">
                <article
                  v-for="t in pendingTasks"
                  :key="t.id"
                  class="w-task-card"
                  :class="cardCls(t)"
                  :data-task="t.taskNo"
                  @click="openTask(t)"
                >
                  <div class="w-card-head">
                    <span class="w-code">{{ t.taskNo }}</span>
                    <div class="w-head-right">
                      <span class="w-pill" :class="pillClass(t.statusLabel)">{{ t.statusLabel }}</span>
                      <span class="w-chevron" v-html="icon('arrow')"></span>
                    </div>
                  </div>
                  <div class="w-task-main">{{ taskProd(t) }}</div>
                  <div class="w-task-sub">{{ t.procLabel }}<template v-if="t.machineCode"> · {{ t.machineCode }}</template></div>
                  <div v-if="t.startedAt" class="w-task-time" v-html="timeText(t)"></div>
                  <div class="w-task-nums">
                    <span>任务 <b>{{ t.plannedQty }}</b> 件</span>
                    <span>已报 <b class="reported">{{ t.reportedQty }}</b> 件</span>
                    <em>{{ pct(t) }}%</em>
                  </div>
                  <div class="w-progress"><i :style="{ width: pct(t) + '%' }"></i></div>
                  <div v-if="t.isInsert || (t.status === 'completed' && t.reportStatus === 'pending_leader_confirm') || (t.status === 'completed' && t.reportStatus === 'pending_stats_review') || t.defectQty > 0 || t.returnedHoldQty > 0 || t.status === 'returned_todo'" class="w-card-tags">
                    <span v-if="t.isInsert" class="w-tag blue">插单</span>
                    <span v-if="t.status === 'completed' && t.reportStatus === 'pending_leader_confirm'" class="w-tag blue">待班组长确认</span>
                    <span v-if="t.status === 'completed' && t.reportStatus === 'pending_stats_review'" class="w-tag blue">待统计复核</span>
                    <span v-if="t.defectQty > 0" class="w-tag red">次品 {{ t.defectQty }} 件</span>
                    <span v-if="t.returnedHoldQty > 0" class="w-tag red">退回待重报 {{ t.returnedHoldQty }} 件</span>
                    <span v-if="t.status === 'returned_todo'" class="w-tag red">报工退回 · 待修改重提</span>
                  </div>
                  <div v-if="t.status === 'pending_receive'" class="w-actions" @click.stop>
                    <button v-if="openTaskBlocker && openTaskBlocker.id !== t.id" type="button" class="w-btn outline full" disabled>先完成当前任务</button>
                    <button v-else type="button" class="w-btn primary full" :disabled="busy" @click="handleStartTask(t)">开始任务</button>
                  </div>
                  <div v-else-if="t.status === 'in_progress'" class="w-actions" @click.stop>
                    <button type="button" class="w-btn primary" :disabled="busy" @click="openHourly(t)">报工</button>
                    <button type="button" class="w-btn outline-primary" :disabled="busy" @click="handleFinishTask(t)">结束任务</button>
                  </div>
                  <div v-else-if="t.status === 'pending_report'" class="w-actions" @click.stop>
                    <button type="button" class="w-btn success full" :disabled="busy" @click="openComplete(t)">提交总报</button>
                  </div>
                  <div v-else-if="t.status === 'returned_todo'" class="w-actions" @click.stop>
                    <button type="button" class="w-btn primary full" :disabled="busy" @click="openComplete(t)">修改并重提</button>
                  </div>
                </article>
              </template>
              <div v-else class="w-empty">
                <div class="w-empty-ico" v-html="icon('tasks')"></div>
                <div>{{ doneTasks.length ? '当前没有待办任务' : '今天暂无任务' }}</div>
                <p>{{ doneTasks.length ? '已完成任务收在下方' : '等班组长派工后会显示在这里' }}</p>
              </div>
            </div>

            <div v-if="doneTasks.length" class="w-done-section">
              <button type="button" class="w-done-toggle" :aria-expanded="doneOpen ? 'true' : 'false'" @click="doneOpen = !doneOpen">
                <span class="w-done-label">
                  已完成任务
                  <small v-if="waitConfirmCount" class="w-done-wait">待班组长确认 {{ waitConfirmCount }}</small>
                  <small v-if="waitStatsCount" class="w-done-wait">待统计复核 {{ waitStatsCount }}</small>
                </span>
                <span class="w-done-right">
                  <span class="w-done-count">{{ doneTasks.length }}</span>
                  <span class="w-done-arrow" v-html="icon('arrow')"></span>
                </span>
              </button>
              <div v-if="doneOpen" class="w-task-list w-done-list">
                <article
                  v-for="t in doneTasks"
                  :key="t.id"
                  class="w-task-card done"
                  :data-task="t.taskNo"
                  @click="openTask(t)"
                >
                  <div class="w-card-head">
                    <span class="w-code">{{ t.taskNo }}</span>
                    <div class="w-head-right">
                      <span class="w-pill" :class="pillClass(t.statusLabel)">{{ t.statusLabel }}</span>
                      <span class="w-chevron" v-html="icon('arrow')"></span>
                    </div>
                  </div>
                  <div class="w-task-main">{{ taskProd(t) }}</div>
                  <div class="w-task-sub">{{ t.procLabel }}<template v-if="t.machineCode"> · {{ t.machineCode }}</template></div>
                  <div v-if="t.startedAt" class="w-task-time" v-html="timeText(t)"></div>
                  <div class="w-task-nums">
                    <span>任务 <b>{{ t.plannedQty }}</b> 件</span>
                    <span>已报 <b class="reported">{{ t.reportedQty }}</b> 件</span>
                    <em>{{ pct(t) }}%</em>
                  </div>
                  <div class="w-progress"><i :style="{ width: pct(t) + '%' }"></i></div>
                  <div v-if="t.reportStatus === 'pending_leader_confirm' || t.reportStatus === 'pending_stats_review' || t.reportStatus === 'reviewed' || t.defectQty > 0 || t.returnedHoldQty > 0" class="w-card-tags">
                    <span v-if="t.reportStatus === 'pending_leader_confirm'" class="w-tag blue">待班组长确认</span>
                    <span v-if="t.reportStatus === 'pending_stats_review'" class="w-tag blue">待统计复核</span>
                    <span v-if="t.reportStatus === 'reviewed'" class="w-tag">已复核封存</span>
                    <span v-if="t.defectQty > 0" class="w-tag red">次品 {{ t.defectQty }} 件</span>
                    <span v-if="t.returnedHoldQty > 0" class="w-tag red">退回待重报 {{ t.returnedHoldQty }} 件</span>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </div>

        <!-- 切换身份 -->
        <div v-if="sheet === 'identity'" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">切换演示身份</div>
              <div class="w-sheet-sub">当前：{{ shortWs(wsTitle) }}员工 {{ userName }}</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div class="w-switch-list">
                <button
                  v-for="a in identityAccounts"
                  :key="a.employeeNo"
                  type="button"
                  class="w-switch-item"
                  :class="{ on: isCurrentAccount(a) }"
                  @click="switchWorker(a)"
                >
                  <span>
                    <strong class="w-switch-name">{{ shortWs(a.workshopName) }} · {{ a.name }}</strong><br />
                    <small>{{ shortWs(a.workshopName) }}员工（演示） · 工号 {{ a.employeeNo }}</small>
                  </span>
                  <span>{{ isCurrentAccount(a) ? '✓' : '' }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- 任务详情 -->
        <div v-if="sheet === 'task' && detailTask" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">任务详情</div>
              <div class="w-sheet-sub">{{ detailTask.taskNo }} · {{ detailTask.procLabel }}</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div class="w-detail-hero">
                <div class="w-card-head">
                  <span class="w-code">{{ detailTask.taskNo }}</span>
                  <span class="w-pill" :class="pillClass(detailTask.statusLabel)">{{ detailTask.statusLabel }}</span>
                </div>
                <div class="w-detail-product">{{ taskProd(detailTask) }}</div>
                <div class="w-detail-sub">{{ detailTask.procLabel }}<template v-if="detailTask.machineCode"> · {{ detailTask.machineCode }}</template></div>
              </div>
              <div class="w-detail-stats">
                <div class="w-stat-cell"><span>任务数量</span><strong>{{ detailTask.plannedQty }}</strong></div>
                <div class="w-stat-cell"><span>已报</span><strong>{{ detailTask.reportedQty }}</strong></div>
                <div class="w-stat-cell" :class="{ danger: detailTask.defectQty > 0 }">
                  <span>次品</span>
                  <strong>
                    {{ detailTask.defectQty }}
                    <small v-if="detailTask.returnedHoldQty > 0" class="w-stat-sub">待重报 +{{ detailTask.returnedHoldQty }}</small>
                  </strong>
                </div>
              </div>
              <button type="button" class="w-detail-toggle" :aria-expanded="detailInfoOpen ? 'true' : 'false'" @click="detailInfoOpen = !detailInfoOpen">
                <span>{{ detailInfoOpen ? '收起任务信息' : '查看任务信息' }}</span>
                <span v-html="icon('arrow')"></span>
              </button>
              <div v-if="detailInfoOpen" class="w-info-card">
                <div v-for="row in detailRows" :key="row[0]" class="w-info-row">
                  <span>{{ row[0] }}</span><b>{{ row[1] }}</b>
                </div>
              </div>
              <div v-if="detailHint(detailTask)" class="w-form-hint" :class="detailTask.status === 'returned_todo' ? 'warn' : 'info'" style="margin-top: 10px">
                {{ detailHint(detailTask) }}
              </div>
              <template v-if="detailDefects.length">
                <div class="w-section-head">
                  <div class="w-section-title">次品记录</div>
                  <span class="w-list-count">共 {{ detailDefects.length }} 条</span>
                </div>
                <div class="w-defect-list">
                  <article v-for="d in detailDefects" :key="d.id" class="w-plain-card w-defect-card">
                    <div class="w-card-head">
                      <div class="w-defect-title-wrap">
                        <span class="w-kind-pill defect">次品</span>
                        <span class="w-item-title">{{ taskProd(detailTask) }}</span>
                        <strong class="w-defect-qty">{{ d.qty }} 件</strong>
                      </div>
                      <span class="w-pill" :class="pillClass(d.statusLabel)">{{ d.statusLabel }}</span>
                    </div>
                    <div class="w-defect-code-line">
                      {{ d.code }}<span v-if="defectCodeChip(d.code)" class="w-code-chip">{{ defectCodeChip(d.code) }}</span>
                    </div>
                    <div class="w-item-meta">
                      {{ d.defectNo }}<template v-if="shortDate(d.createdAt)"> · {{ shortDate(d.createdAt) }}</template> · {{ d.hourSlot ? `时段 ${d.hourSlot} · ` : '' }}任务 {{ d.taskNo }}
                    </div>
                    <div v-if="d.note" class="w-info-line">备注：{{ d.note }}</div>
                    <div v-if="d.received" class="w-info-box">
                      品质已接收 · 核对 {{ d.receivedQty != null ? d.receivedQty : d.qty }} 件{{ d.receiveNote ? ` · ${d.receiveNote}` : '' }}
                    </div>
                    <div v-if="d.status === 'judged'" class="w-decision" :class="d.judgeResult === 'rework' ? 'repair' : 'scrap'">
                      判定：{{ d.judgeResult === 'rework' ? '返修' : '报废' }}{{ d.disposition ? ` · ${d.disposition}` : '' }}
                    </div>
                    <div v-else-if="d.status === 'returned'" class="w-decision scrap">
                      品质退回并作废：请核对数量/不良代码后重新提交{{ d.returnReason ? `（${d.returnReason}）` : '' }}
                    </div>
                    <div v-if="!detailTask.reportReviewed && (d.status === 'pending_receive' && !d.received)" class="w-card-actions">
                      <button type="button" class="w-btn sm" :disabled="busy" @click="withdrawDefect(d)">撤回</button>
                    </div>
                    <div v-else-if="!detailTask.reportReviewed && (d.status === 'draft' || d.status === 'returned')" class="w-card-actions">
                      <button type="button" class="w-btn primary sm" :disabled="busy" @click="openDefectEdit(d)">修改数量/不良</button>
                      <button type="button" class="w-btn sm" :disabled="busy" @click="resubmitDefect(d)">按原样重新提交</button>
                    </div>
                  </article>
                </div>
              </template>
            </div>
            <div class="w-sheet-foot">
              <template v-if="detailTask.status === 'pending_receive'">
                <button v-if="openTaskBlocker && openTaskBlocker.id !== detailTask.id" type="button" class="w-btn outline" disabled>先完成当前任务</button>
                <button v-else type="button" class="w-btn primary full" :disabled="busy" @click="handleStartTask(detailTask)">开始任务</button>
              </template>
              <template v-else-if="detailTask.status === 'in_progress'">
                <button type="button" class="w-btn outline-primary" :disabled="busy" @click="openHourly(detailTask)">报工</button>
                <button type="button" class="w-btn primary" :disabled="busy" @click="handleFinishTask(detailTask)">结束任务</button>
              </template>
              <template v-else-if="detailTask.status === 'pending_report'">
                <button type="button" class="w-btn success" :disabled="busy" @click="openComplete(detailTask)">提交总报</button>
              </template>
              <template v-else-if="detailTask.status === 'returned_todo'">
                <button type="button" class="w-btn primary" :disabled="busy" @click="openComplete(detailTask)">修改并重提</button>
              </template>
              <template v-else-if="detailTask.canAddDefect">
                <button v-if="att?.status === 'working'" type="button" class="w-btn outline-primary" :disabled="busy" @click="openDefectNew(detailTask.id)">补登次品</button>
                <button v-else type="button" class="w-btn outline-primary" disabled>补登次品（需工作中）</button>
              </template>
            </div>
          </div>
        </div>

        <!-- 小时报工 -->
        <div v-if="sheet === 'hourly' && hourlyTask" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">报工</div>
              <div class="w-sheet-sub">{{ hourlyTask.taskNo }} · {{ taskProd(hourlyTask) }} · {{ hourlyTask.procLabel }}</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div class="w-summary-pair">
                <div class="w-summary-cell"><span>已报累计</span><strong>{{ hourlyTask.reportedQty }}</strong></div>
                <div class="w-summary-cell"><span>任务数量</span><strong>{{ hourlyTask.plannedQty }}</strong></div>
              </div>
              <div class="w-slot-row">
                <label for="hslot">报工时段</label>
                <select id="hslot" :value="hourlySlot" @change="changeHourlySlot(($event.target as HTMLSelectElement).value)">
                  <option v-for="s in hourlyTask.slots" :key="s.slot" :value="s.slot">
                    {{ s.slot }}{{ s.slot === currentSlot ? '（当前）' : '' }}{{ s.qty != null ? ` · 已报 ${s.qty} 件` : ' · 未报' }}
                  </option>
                </select>
              </div>
              <div v-if="hourlyTask.missingSlots.length" class="w-miss-hint">
                <span v-if="hourlyTask.missingSlots.includes(hourlySlot)">
                  已定位到未报时段 <b>{{ hourlySlot }}</b>，填完工数提交即可
                  <template v-if="hourlyTask.missingSlots.filter((s) => s !== hourlySlot).length">
                    ，还有 <b>{{ hourlyTask.missingSlots.filter((s) => s !== hourlySlot).length }}</b> 个时段未报
                  </template>
                </span>
                <span v-else>还有 <b>{{ hourlyTask.missingSlots.length }}</b> 个时段未报</span>
                <div class="w-miss-chips">
                  <button
                    v-for="s in hourlyTask.missingSlots.filter((x) => x !== hourlySlot)"
                    :key="s"
                    type="button"
                    class="w-miss-chip"
                    @click="changeHourlySlot(s)"
                  >
                    {{ s }}
                  </button>
                </div>
              </div>
              <div class="w-big-input">
                <div class="w-big-head">
                  <label for="hq">本时段完工数</label>
                  <button v-if="hourlyEdit" type="button" class="w-link-danger" :disabled="busy" @click="deleteHourly">删除该时段</button>
                </div>
                <input
                  id="hq"
                  v-model="hourlyQty"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  placeholder="输入件数"
                  @input="hourlyError = ''"
                />
                <div class="w-field-error" :class="{ on: !!hourlyError }">{{ hourlyError }}</div>
                <div v-if="!hourlyPreview.err && !hourlyPreview.defErr && hourlyPreview.q != null && hourlyPreview.newCum != null" class="w-preview-line">
                  {{ hourlyEdit ? '保存后累计 ' : '提交后累计 ' }}<strong>{{ hourlyPreview.newCum }}</strong> 件（{{ hourlySlot }} +{{ hourlyPreview.q }}<template v-if="hourlyDefectOn && hourlyPreview.sum"> · 次品 +{{ hourlyPreview.sum }}（{{ hourlyPreview.count }} 种）</template>）
                </div>
              </div>
              <div class="w-defect-block" :class="{ on: hourlyDefectOn }">
                <div class="w-defect-head">
                  <label class="w-defect-toggle" for="hdefOn">
                    <input id="hdefOn" v-model="hourlyDefectOn" type="checkbox" :disabled="hourlyHasLocked" />
                    本次有次品
                  </label>
                  <span class="w-defect-have">已登记次品 {{ hourlyTask.defectQty }} 件</span>
                </div>
                <div v-if="hourlyDefectOn" class="w-defect-fields">
                  <div v-for="(r, i) in hourlyRows" :key="i" class="w-hdef-row" :class="{ locked: r.locked }">
                    <div class="w-hdef-row-head">
                      <span class="w-hdef-no">次品 {{ i + 1 }}{{ r.locked ? ' · 品质已接收，锁定' : '' }}</span>
                      <button v-if="!r.locked && hourlyRows.length > 1" type="button" class="w-link-danger" @click="removeHourlyDefectRow(i)">移除</button>
                    </div>
                    <div class="w-field-col">
                      <label :for="`hcode_${i}`">不良代码*</label>
                      <select :id="`hcode_${i}`" v-model="r.code" :disabled="r.locked">
                        <option v-for="c in ov?.defectCodes ?? []" :key="c.id" :value="c.name">{{ c.code }} · {{ c.name }}</option>
                      </select>
                    </div>
                    <div class="w-qty-grid">
                      <div class="w-field-col">
                        <label :for="`hdq_${i}`">次品数量*</label>
                        <input :id="`hdq_${i}`" v-model="r.qty" type="number" min="1" inputmode="numeric" placeholder="例如 2" :disabled="r.locked" />
                      </div>
                      <div class="w-field-col">
                        <label :for="`hdnote_${i}`">次品备注</label>
                        <input :id="`hdnote_${i}`" v-model="r.note" type="text" maxlength="500" placeholder="选填" :disabled="r.locked" />
                      </div>
                    </div>
                  </div>
                  <div v-if="hourlyDefectOn && !hourlyPreview.parsed.err" class="w-hdef-sum">
                    本时段次品合计 <strong>{{ hourlyPreview.sum }}</strong> 件（{{ hourlyPreview.count }} 种）
                  </div>
                  <button type="button" class="w-add-defect" @click="addHourlyDefectRow">＋ 再加一种次品（填写不同不良代码）</button>
                  <div class="w-field-error" :class="{ on: !!(hourlyPreview.defErr || hourlyDefError) }">{{ hourlyPreview.defErr || hourlyDefError }}</div>
                </div>
              </div>
              <div class="w-form-section" style="margin-top: 10px">
                <div class="w-field-col" style="margin-top: 0">
                  <label for="hn">备注（选填）</label>
                  <textarea id="hn" v-model="hourlyNote" rows="2" maxlength="500" placeholder="换型、停机等，选填"></textarea>
                </div>
              </div>
            </div>
            <div class="w-sheet-foot">
              <button type="button" class="w-btn" @click="closeSheet">取消</button>
              <button
                type="button"
                class="w-btn primary"
                :disabled="busy || !!hourlyPreview.err || !!hourlyPreview.defErr || hourlyPreview.q == null || hourlyPreview.newCum == null"
                @click="submitHour"
              >
                {{ hourlyEdit ? '保存修改' : '提交报工' }}
              </button>
            </div>
          </div>
        </div>

        <!-- 总报 -->
        <div v-if="sheet === 'complete' && completeTask" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">{{ completeTask.status === 'returned_todo' ? '修改并重新提交总报' : '提交总报' }}</div>
              <div class="w-sheet-sub">{{ completeTask.taskNo }} · {{ taskProd(completeTask) }} · {{ completeTask.procLabel }}</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div class="w-summary-pair">
                <div class="w-summary-cell"><span>已报累计</span><strong>{{ completeTask.reportedQty }}</strong></div>
                <div class="w-summary-cell"><span>任务数量</span><strong>{{ completeTask.plannedQty }}</strong></div>
              </div>
              <div v-if="completeTask.status === 'returned_todo'" class="w-form-hint warn" style="margin-top: 8px">
                {{ completeTask.returnedRoleLabel ? `${completeTask.returnedRoleLabel}已退回` : '报工已退回' }}{{ completeTask.returnedReason ? `：${completeTask.returnedReason}` : '' }}。可修改小时报工后重新提交总报，原任务工时保持不变。
              </div>
              <div class="w-form-section">
                <div class="w-field-col" style="margin-top: 0">
                  <label for="tq">总报数量（= 已报累计）</label>
                  <input id="tq" :value="completeTask.reportedQty" type="number" inputmode="numeric" readonly style="background: #f0f6ff; color: #10233b; font-weight: 750; font-size: 18px" />
                </div>
                <div class="w-form-error" :class="{ on: !!(completeError || completeErr) }">{{ completeError || completeErr }}</div>
                <div v-if="completeTask.reportedQty < completeTask.plannedQty" class="w-field-col w-reason-block on">
                  <label for="to">欠数原因*</label>
                  <textarea id="to" v-model="completeOwe" rows="2" maxlength="500" placeholder="总报小于任务数量，必填"></textarea>
                </div>
                <div v-if="completeTask.photoRequired" class="w-photo-block">
                  <div class="w-photo-head">
                    <label>机器计数器照片*</label>
                    <span class="w-photo-tag">人员校验</span>
                  </div>
                  <div v-if="completePhoto" class="w-photo-preview">
                    <img :src="completePhoto" alt="机器计数器照片" />
                    <div class="w-photo-bar">
                      <span class="w-photo-ok">已拍照 {{ completePhotoAt }} · 照片计数 {{ String(completePhotoCount ?? 0).padStart(4, '0') }}</span>
                      <button type="button" class="w-link-primary" @click="capturePhoto">重拍</button>
                      <button type="button" class="w-link-danger" @click="clearPhoto">移除</button>
                    </div>
                  </div>
                  <button v-else type="button" class="w-photo-btn" @click="capturePhoto">
                    <span class="w-photo-ico" v-html="icon('camera')"></span>
                    <span class="w-photo-btn-text">
                      <strong>拍照</strong>
                      <small>拍摄机器计数器，供班组长核对</small>
                    </span>
                  </button>
                </div>
                <button type="button" class="w-text-link" @click="openHourly(completeTask, '', true)">
                  {{ completeTask.hours.length ? '报工数不对？修改小时报工' : '还没报工？补报小时报工' }}
                </button>
              </div>
            </div>
            <div class="w-sheet-foot">
              <button type="button" class="w-btn" @click="closeSheet">取消</button>
              <button type="button" class="w-btn success" :disabled="busy || !!completeErr" @click="submitTotal">
                {{ completeTask.status === 'returned_todo' ? '重新提交总报' : '提交总报' }}
              </button>
            </div>
          </div>
        </div>

        <!-- 登记次品 -->
        <div v-if="sheet === 'defectNew'" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">登记次品</div>
              <div class="w-sheet-sub">{{ wsTitle }}车间 · 提交后等待品质接收</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div class="w-form-section">
                <div class="w-field" style="margin-top: 0">
                  <span>关联任务*</span>
                  <select id="dtask" v-model="defectNewTaskId">
                    <option value="">选择已完成且未复核的任务</option>
                    <option v-for="t in defectEligibleTasks" :key="t.id" :value="t.id">{{ t.taskNo }} · {{ taskProd(t) }}</option>
                  </select>
                </div>
                <div v-if="defectNewTask" class="w-task-summary">
                  <div class="main">{{ defectNewTask.procLabel }} · {{ taskProd(defectNewTask) }}</div>
                  <div class="meta">
                    可登记 <strong>{{ defectNewTask.defectAvailable }}</strong> 件 · 已报 {{ defectNewTask.reportedQty }} · 已登记次品 {{ defectNewTask.defectQty }}
                  </div>
                </div>
                <div v-else-if="defectEligibleTasks.length === 0" class="w-form-hint warn">
                  {{
                    defectBlockedCount > 0
                      ? '有任务已提交完工交接单，暂不能登记次品；需先由仓储驳回/作废或走退货异常流程。'
                      : defectSealedCount > 0
                        ? '已复核封存的报工单不能再登记次品；如需修正请联系统计员直接改数留痕。'
                        : '暂无可登记任务：先完成任务并提交总报后再来登记。'
                  }}
                </div>
              </div>
              <div class="w-form-section">
                <div class="w-field" style="margin-top: 0">
                  <span>不良代码*</span>
                  <select id="dcode" v-model="defectNewCode">
                    <option v-for="c in ov?.defectCodes ?? []" :key="c.id" :value="c.name">{{ c.code }} · {{ c.name }}</option>
                  </select>
                </div>
                <div class="w-qty-grid">
                  <div class="w-field-col">
                    <label for="dq">数量*</label>
                    <input id="dq" v-model="defectNewQty" type="number" min="1" inputmode="numeric" />
                  </div>
                  <div class="w-field-col">
                    <label for="dnote">备注</label>
                    <input id="dnote" v-model="defectNewNote" type="text" maxlength="500" placeholder="选填" />
                  </div>
                </div>
              </div>
              <div class="w-form-error" :class="{ on: !!defectNewError }">{{ defectNewError }}</div>
            </div>
            <div class="w-sheet-foot">
              <button type="button" class="w-btn" @click="closeSheet">取消</button>
              <button type="button" class="w-btn primary" :disabled="busy" @click="submitDefectNew">提交次品单</button>
            </div>
          </div>
        </div>

        <!-- 修改次品单 -->
        <div v-if="sheet === 'defectEdit'" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">修改次品单</div>
              <div class="w-sheet-sub">{{ ov?.defectReports.find((d) => d.id === defectEditId)?.defectNo }} · 任务 {{ ov?.defectReports.find((d) => d.id === defectEditId)?.taskNo }}</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div class="w-form-section">
                <div class="w-field" style="margin-top: 0">
                  <span>不良代码*</span>
                  <select id="edcode" v-model="defectEditCode">
                    <option v-for="c in ov?.defectCodes ?? []" :key="c.id" :value="c.name">{{ c.code }} · {{ c.name }}</option>
                  </select>
                </div>
                <div class="w-qty-grid">
                  <div class="w-field-col">
                    <label for="edq">数量*</label>
                    <input id="edq" v-model="defectEditQty" type="number" min="1" inputmode="numeric" />
                  </div>
                  <div class="w-field-col">
                    <label for="ednote">备注</label>
                    <input id="ednote" v-model="defectEditNote" type="text" maxlength="500" placeholder="选填" />
                  </div>
                </div>
              </div>
              <div class="w-form-error" :class="{ on: !!defectEditError }">{{ defectEditError }}</div>
            </div>
            <div class="w-sheet-foot">
              <button type="button" class="w-btn" @click="closeSheet">取消</button>
              <button type="button" class="w-btn primary" :disabled="busy" @click="submitDefectEdit">保存修改</button>
            </div>
          </div>
        </div>

        <!-- 物料物流 -->
        <div v-if="sheet === 'logisticsNew'" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">物料物流</div>
              <div class="w-sheet-sub">{{ wsTitle }}车间</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div class="w-form-section">
                <div class="w-section-label">类型</div>
                <div class="w-dir-chips">
                  <button
                    v-for="d in logDirs"
                    :key="d"
                    type="button"
                    class="w-dir-chip"
                    :class="{ on: logDir === d }"
                    @click="onLogDirClick(d)"
                  >
                    {{ d }}
                  </button>
                </div>
              </div>
              <div class="w-form-section">
                <div class="w-field" style="margin-top: 0">
                  <span>{{ logIsComp ? '关联任务*' : '关联任务' }}</span>
                  <select id="ltask" v-model="logTaskId" @change="onLogTaskChange">
                    <option value="">{{ logIsComp ? '选择对应任务' : '不关联任务（可选）' }}</option>
                    <option v-for="t in logTaskOptions" :key="t.id" :value="t.id">{{ t.taskNo }} · {{ taskProd(t) }} · {{ t.statusLabel }}</option>
                  </select>
                </div>
                <div v-if="logTask" class="w-task-summary">
                  <div class="main">{{ taskProd(logTask) }} · {{ logTask.procLabel }}</div>
                  <div v-if="logIsComp" class="meta">
                    {{ logTask.taskNo }} · {{ logTask.statusLabel }} · 已报 {{ logTask.reportedQty }} · 可{{ logDir === '成品入库' ? '成品入库' : '完工入库' }} <strong>{{ logTask.inboundable }}</strong> 件
                  </div>
                  <div v-else class="meta">{{ logTask.taskNo }} · 任务 {{ logTask.plannedQty }} · 已报 {{ logTask.reportedQty }}</div>
                </div>
                <div v-else-if="logIsComp && logTaskOptions.length === 0" class="w-form-hint warn">暂无可入库任务</div>
                <div v-if="!logIsComp && !logTask" class="w-field">
                  <span>产品</span>
                  <div class="w-combo" id="lprodCombo">
                    <div class="w-combo-control">
                      <input
                        id="lprodInput"
                        type="text"
                        autocomplete="off"
                        spellcheck="false"
                        :value="logProductInput"
                        placeholder="输入产品名称或料号关键字"
                        role="combobox"
                        :aria-expanded="logProductOpen ? 'true' : 'false'"
                        aria-autocomplete="list"
                        aria-controls="lprodList"
                        :aria-activedescendant="logProductOpen && logProductItems[logProductActive] ? `lprod-opt-${logProductActive}` : undefined"
                        @input="onLogProductInput"
                        @focus="onLogProductFocus"
                        @blur="onLogProductBlur"
                        @keydown="onLogProductKey"
                      />
                      <button
                        v-if="logProductInput"
                        type="button"
                        class="w-combo-clear"
                        aria-label="清空产品"
                        tabindex="-1"
                        @mousedown.prevent
                        @click="clearLogProduct"
                      >×</button>
                      <button
                        type="button"
                        class="w-combo-caret"
                        aria-label="展开产品列表"
                        tabindex="-1"
                        @mousedown.prevent
                        @click="toggleLogProductCombo"
                      >▾</button>
                    </div>
                    <div v-show="logProductOpen" class="w-combo-list" id="lprodList" role="listbox">
                      <template v-if="logProductItems.length">
                        <button
                          v-for="(p, i) in logProductItems"
                          :id="`lprod-opt-${i}`"
                          :key="p.code"
                          type="button"
                          class="w-combo-item"
                          :class="{ on: p.code === logProductCode, active: i === logProductActive }"
                          role="option"
                          :aria-selected="p.code === logProductCode ? 'true' : 'false'"
                          :data-code="p.code"
                          @mousedown.prevent
                          @click="pickLogProduct(p.code)"
                        >
                          <b>{{ p.code }} · {{ p.name }}</b>
                          <span v-if="p.code === logProductCode" class="w-combo-picked">当前</span>
                        </button>
                      </template>
                      <div v-else class="w-combo-empty">没有匹配的产品<br />换个料号或名称关键字</div>
                    </div>
                  </div>
                </div>
                <div v-if="!logIsComp && !logTask" class="w-field-hint w-combo-hint">
                  输入关键字筛选 · 共 {{ logProductPool.length }} 个产品
                </div>
              </div>
              <div class="w-form-section">
                <template v-if="logIsComp">
                  <div class="w-info-row" style="padding-top: 0"><span>调出</span><b>车间在制（虚拟节点）</b></div>
                  <div class="w-info-row"><span>调入</span><b>{{ ov?.rules.completionTargetName }}</b></div>
                </template>
                <template v-else>
                  <div class="w-field" style="margin-top: 0">
                    <span>调出仓</span>
                    <select id="lfrom" v-model="logFromCode">
                      <option v-for="w in ov?.rules.warehouses ?? []" :key="w.code" :value="w.code">{{ w.name }}</option>
                    </select>
                  </div>
                  <div class="w-field-hint" style="margin-left: 90px">本仓今日流水净额 {{ flowNet(logFromCode) }} 件</div>
                  <div class="w-field">
                    <span>调入仓</span>
                    <select id="lto" v-model="logToCode">
                      <option v-for="w in ov?.rules.warehouses ?? []" :key="w.code" :value="w.code">{{ w.name }}</option>
                    </select>
                  </div>
                </template>
                <div class="w-qty-grid">
                  <div class="w-field-col">
                    <label for="lq">数量*</label>
                    <input id="lq" v-model="logQty" type="number" min="1" inputmode="numeric" placeholder="例如 300" />
                  </div>
                  <div class="w-field-col">
                    <label for="lnote">备注</label>
                    <input id="lnote" v-model="logNote" type="text" maxlength="500" placeholder="选填" />
                  </div>
                </div>
              </div>
              <div class="w-form-error" :class="{ on: !!logError }">{{ logError }}</div>
            </div>
            <div class="w-sheet-foot">
              <button type="button" class="w-btn" @click="closeSheet">取消</button>
              <button type="button" class="w-btn primary" :disabled="busy" @click="submitLogistics">提交物料物流</button>
            </div>
          </div>
        </div>

        <!-- 被驳回物料物流 -->
        <div v-if="sheet === 'rejectedLogs'" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">被驳回物料物流</div>
              <div class="w-sheet-sub">{{ wsTitle }}车间 · 共 {{ rejectedLogs.length }} 条待处理</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div v-for="l in rejectedLogs" :key="l.id" class="w-form-section">
                <div class="w-task-summary">
                  <div class="main">{{ l.logNo }} · {{ l.dirLabel }} · {{ prodLabelOf(l.productName) }}</div>
                  <div class="meta">{{ l.fromName || '—' }} → {{ l.toName || '—' }} · 原数量 {{ l.qty }} 件{{ l.taskNo ? ` · 任务 ${l.taskNo}` : '' }}</div>
                </div>
                <div class="w-form-hint warn">驳回原因：{{ l.rejectReason || '未注明' }}</div>
                <div class="w-qty-grid">
                  <div class="w-field-col">
                    <label :for="`rjq_${l.id}`">重提数量*</label>
                    <input :id="`rjq_${l.id}`" v-model="rejDraft[l.id].qty" type="number" min="1" inputmode="numeric" />
                  </div>
                  <div class="w-field-col">
                    <label :for="`rjn_${l.id}`">备注</label>
                    <input :id="`rjn_${l.id}`" v-model="rejDraft[l.id].note" type="text" maxlength="500" placeholder="补充说明（选填）" />
                  </div>
                </div>
                <div style="margin-top: 8px">
                  <button type="button" class="w-btn primary full" :disabled="busy" @click="resubmitLog(l.id)">修改并重提</button>
                </div>
              </div>
              <div v-if="rejectedLogs.length === 0" class="w-empty">
                <div class="w-empty-ico" v-html="icon('logistics')"></div>
                <div>暂无被驳回的物料物流</div>
              </div>
            </div>
            <div class="w-sheet-foot">
              <button type="button" class="w-btn" @click="closeSheet">关闭</button>
            </div>
          </div>
        </div>

        <!-- 返工任务 -->
        <div v-if="sheet === 'rework'" class="w-sheet-mask" @click="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <div class="w-sheet-title">返工任务</div>
              <div class="w-sheet-sub">{{ wsTitle }}车间 · 共 {{ ov?.reworkTasks.length ?? 0 }} 条</div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
            </div>
            <div class="w-sheet-body">
              <div v-if="(ov?.reworkTasks.length ?? 0) > 0" class="w-defect-list">
                <article v-for="r in ov?.reworkTasks ?? []" :key="r.id" class="w-plain-card">
                  <div class="w-card-head">
                    <span class="w-code">{{ r.reworkNo }}</span>
                    <span class="w-pill" :class="pillClass(r.statusLabel)">{{ r.statusLabel }}</span>
                  </div>
                  <div class="w-item-title" style="margin-top: 8px">{{ prodLabelOf(r.productName) }} · {{ r.qty }} 件</div>
                  <div class="w-item-meta" style="margin-top: 4px">
                    来源退货单 {{ r.returnNo || '—' }} · 原任务 {{ r.originalTaskNo || '—' }}
                  </div>
                  <div v-if="r.reason" class="w-info-line">退货原因：{{ r.reason }}</div>
                  <div v-if="r.startedAt" class="w-item-meta">开始 {{ hm(r.startedAt) }}{{ r.completedAt ? ` · 完成 ${hm(r.completedAt)}` : '' }}</div>
                  <div v-if="r.status === 'pending_receive' || r.status === 'in_progress'" class="w-card-actions">
                    <button v-if="r.status === 'pending_receive'" type="button" class="w-btn primary sm" :disabled="busy" @click="startRework(r.id, r.reworkNo)">开始</button>
                    <button v-else type="button" class="w-btn success sm" :disabled="busy" @click="finishRework(r.id, r.reworkNo)">完成</button>
                  </div>
                </article>
              </div>
              <div v-else class="w-empty">
                <div class="w-empty-ico" v-html="icon('records')"></div>
                <div>暂无返工任务</div>
                <p>班组长派发返工任务后会显示在这里</p>
              </div>
            </div>
            <div class="w-sheet-foot">
              <button type="button" class="w-btn" @click="closeSheet">关闭</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <div v-if="toastText" class="w-toast" role="status">{{ toastText }}</div>

  <div v-if="confirmState" class="w-confirm-mask" @click.self="confirmState = null">
    <div class="w-confirm">
      <h3>{{ confirmState.title }}</h3>
      <p>{{ confirmState.message }}</p>
      <div class="w-confirm-acts">
        <button type="button" class="w-btn" @click="confirmState = null">取消</button>
        <button type="button" class="w-btn primary" :disabled="busy" @click="confirmOk">{{ confirmState.okText }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 页面布局在 h5-shell.css / v05_h5.css 中，这里只保留组件级小修 */
.worker-h5.app-shell :deep(.w-task-card) {
  cursor: pointer;
}
.worker-h5.app-shell :deep(.w-detail-toggle svg) {
  width: 15px;
  height: 15px;
  transition: transform 0.16s;
}
.worker-h5.app-shell :deep(.w-detail-toggle[aria-expanded='true'] svg) {
  transform: rotate(90deg);
}
.worker-h5.app-shell :deep(.w-done-toggle .w-done-label) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.worker-h5.app-shell :deep(.w-done-wait) {
  font-size: 11px;
  font-weight: 600;
  color: #1d4ed8;
  background: #e3edff;
  border-radius: 999px;
  padding: 1px 7px;
}
</style>