<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import PcShell from '../components/PcShell.vue';
import { ApiError } from '@/shared/api/http';
import {
  leaderApi,
  type LeaderOverview,
  type LeaderPendingReport,
  type LeaderRouteStep,
  type LeaderSchedule,
  type LeaderTask,
} from '@/shared/api/leader';
import { returnsApi, type ReturnOrderView, type ReturnsOverview } from '@/shared/api/returns';
import { rtOriginLine, rtStage, rtStagePill } from '@/shared/composables/useReturns';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';

type TabKey = 'work' | 'attendance' | 'rework';
type ModalKind = 'return' | 'withdraw' | 'complete';

interface ModalState {
  kind: ModalKind;
  id: string;
  title: string;
  message: string;
  okText: string;
  requireReason?: boolean;
  taskNo?: string;
  scheduleNo?: string;
  reportNo?: string;
}

const PILL_MAP: Record<string, string> = {
  待接收: 'p-amber',
  进行中: 'p-blue',
  待总报: 'p-amber',
  已完成: 'p-green',
  已撤回: 'p-gray',
  已取消: 'p-gray',
  草稿: 'p-gray',
  待接收排产: 'p-amber',
  已接收: 'p-blue',
  已退回: 'p-red',
  执行中: 'p-teal',
  待班组长确认: 'p-amber',
  待统计复核: 'p-purple',
  已复核: 'p-teal',
  已审核: 'p-teal',
  已锁定: 'p-gray',
  未上班: 'p-gray',
  上班中: 'p-blue',
  休息中: 'p-amber',
  已下班: 'p-gray',
};

const overview = ref<LeaderOverview | null>(null);
const loading = ref(true);
const loadError = ref('');
const activeTab = ref<TabKey>('work');
const selectedScheduleId = ref('');
const busyAction = ref('');

const form = reactive({
  assigneeId: '',
  processId: '',
  smallProc: '',
  machineLineId: '',
  plannedQty: '',
  planTime: '',
  note: '',
  isInsert: false,
});

const modal = ref<ModalState | null>(null);
const modalReason = ref('');
const modalErr = ref('');
const modalBusy = ref(false);

const toastMsg = ref('');
let toastTimer: ReturnType<typeof setTimeout> | undefined;

function toast(msg: string): void {
  toastMsg.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastMsg.value = ''), 2800);
}

function errMsg(e: unknown): string {
  if (e instanceof ApiError || e instanceof Error) return e.message || '操作失败';
  return '操作失败';
}

const roleName = computed(() => (overview.value ? `班组长 · ${overview.value.user.name}` : '班组长'));
const shortDate = computed(() => (overview.value ? overview.value.date.slice(5) : '—'));
const isBanBao = computed(() => overview.value?.user.workshopCode === 'BAN_BAO');
const currentSchedule = computed<LeaderSchedule | null>(() => {
  if (!overview.value) return null;
  return overview.value.acceptedSchedules.find((s) => s.id === selectedScheduleId.value) ?? null;
});
const teamWorkers = computed(() => overview.value?.team.filter((m) => m.roleCode === 'worker') ?? []);
const selectedWorker = computed(() => teamWorkers.value.find((w) => w.id === form.assigneeId) ?? null);
const busyTask = computed(() => selectedWorker.value?.currentTask ?? null);
const selectedStep = computed<LeaderRouteStep | null>(
  () => currentSchedule.value?.route.find((r) => r.processId === form.processId) ?? null,
);

function normSmall(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toLowerCase();
}

const dupSmall = computed(() => {
  if (!isBanBao.value || !selectedStep.value) return null;
  const n = normSmall(form.smallProc);
  if (!n) return null;
  return selectedStep.value.smalls.find((s) => s.norm === n) ?? null;
});

const smallLeft = computed(() => {
  const sch = currentSchedule.value;
  const step = selectedStep.value;
  if (!sch || !step) return 0;
  const n = normSmall(form.smallProc);
  const used = (overview.value?.tasks ?? [])
    .filter(
      (t) =>
        t.scheduleId === sch.id &&
        t.processId === step.processId &&
        !t.isInsert &&
        (!isBanBao.value || (t.smallProcNorm ?? '') === n),
    )
    .reduce((a, t) => a + t.plannedQty, 0);
  return Math.max(0, sch.qty - used);
});

const submitLeft = computed(() => {
  if (!selectedStep.value) return 0;
  return isBanBao.value ? smallLeft.value : selectedStep.value.left;
});

const canDispatch = computed(() => {
  if (!currentSchedule.value || !selectedStep.value) return false;
  if (selectedStep.value.locked) return false;
  if (!form.assigneeId || busyTask.value) return false;
  if (!form.machineLineId) return false;
  if (isBanBao.value && (!form.smallProc.trim() || !!dupSmall.value)) return false;
  return true;
});

function pillClass(label: string): string {
  return PILL_MAP[label] ?? 'p-gray';
}

function routeStepClass(state: string): string {
  return state === 'done' || state === 'doing' || state === 'ready' ? state : 'todo';
}

function routeStepSub(st: LeaderRouteStep): string {
  return st.dispatched || st.qualified ? `派 ${st.dispatched} · 合格 ${st.qualified}` : st.stateLabel;
}

function setMachineDefault(): void {
  const step = selectedStep.value;
  const ms = overview.value?.machines ?? [];
  if (!step) {
    form.machineLineId = '';
    return;
  }
  const def = step.defaultMachineId;
  if (def && ms.some((m) => m.id === def)) {
    form.machineLineId = def;
  } else if (!ms.some((m) => m.id === form.machineLineId)) {
    form.machineLineId = ms[0]?.id ?? '';
  }
}

function ensureMachineValid(): void {
  const ms = overview.value?.machines ?? [];
  if (ms.some((m) => m.id === form.machineLineId)) return;
  setMachineDefault();
}

function syncDispatchSelection(): void {
  const sch = currentSchedule.value;
  if (!sch) {
    form.processId = '';
    form.smallProc = '';
    form.machineLineId = '';
    form.assigneeId = '';
    return;
  }
  const curStep = sch.route.find((r) => r.processId === form.processId);
  if (!curStep || curStep.locked) {
    const next = sch.route.find((r) => !r.locked) ?? sch.route[0] ?? null;
    const changed = form.processId !== (next?.processId ?? '');
    form.processId = next?.processId ?? '';
    form.smallProc = '';
    if (changed) setMachineDefault();
  }
  const workers = teamWorkers.value;
  const curWorker = workers.find((w) => w.id === form.assigneeId);
  if (!curWorker) {
    // 与 v0.5 原型一致：默认选中本班组第一位员工；若其有未结束任务，显示红色提示并禁用下发
    form.assigneeId = workers[0]?.id ?? '';
  }
  ensureMachineValid();
}

function applyOverview(data: LeaderOverview, preferId?: string): void {
  overview.value = data;
  const accepted = data.acceptedSchedules;
  let pick = preferId || selectedScheduleId.value;
  if (!pick || !accepted.some((s) => s.id === pick)) {
    let saved = '';
    try {
      saved = localStorage.getItem(`mes_v05_leader_schedule_${data.user.workshopCode}`) ?? '';
    } catch {
      saved = '';
    }
    if (saved && accepted.some((s) => s.id === saved)) pick = saved;
  }
  if (!pick || !accepted.some((s) => s.id === pick)) pick = accepted[0]?.id ?? '';
  selectedScheduleId.value = pick;
  if (pick) {
    try {
      localStorage.setItem(`mes_v05_leader_schedule_${data.user.workshopCode}`, pick);
    } catch {
      /* 忽略存储异常 */
    }
  }
  syncDispatchSelection();
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const data = await leaderApi.overview();
    applyOverview(data);
  } catch (e) {
    loadError.value = errMsg(e);
  } finally {
    loading.value = false;
  }
}

function selectSchedule(id: string): void {
  if (!overview.value?.acceptedSchedules.some((s) => s.id === id)) {
    toast('只有已接收/执行中的排产单能切换');
    return;
  }
  selectedScheduleId.value = id;
  try {
    localStorage.setItem(`mes_v05_leader_schedule_${overview.value.user.workshopCode}`, id);
  } catch {
    /* 忽略存储异常 */
  }
  syncDispatchSelection();
  const s = overview.value.acceptedSchedules.find((x) => x.id === id);
  if (s) toast(`当前排产单已切到 ${s.scheduleNo} · ${s.materialCode} ${s.productName}`);
}

async function receiveSchedule(s: LeaderSchedule): Promise<void> {
  if (busyAction.value) return;
  busyAction.value = `receive-${s.id}`;
  try {
    const data = await leaderApi.receiveSchedule(s.id);
    applyOverview(data, s.id);
    toast(`${s.scheduleNo} 已接收，并切换为当前排产单，可以开始派工`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busyAction.value = '';
  }
}

async function dispatch(): Promise<void> {
  if (busyAction.value) return;
  const sch = currentSchedule.value;
  const step = selectedStep.value;
  if (!sch || !step) {
    toast('当前没有已接收的排产单，不能派工；先接收主管下发的排产单');
    return;
  }
  if (step.locked) {
    toast(`工序“${step.name}”已完成并锁定，不能再派同工序`);
    return;
  }
  const emp = selectedWorker.value;
  if (!emp) {
    toast('请选择本车间员工');
    return;
  }
  if (busyTask.value) {
    toast(`${emp.name} 还有未结束任务 ${busyTask.value.taskNo}（${busyTask.value.statusLabel}），任务结束后才能再次派工`);
    return;
  }
  if (!form.machineLineId) {
    toast('请选择本车间启用的机台/线体；停用项不能派工');
    return;
  }
  const qty = Number(form.plannedQty);
  if (!Number.isInteger(qty) || qty <= 0) {
    toast('派工数量必须大于 0');
    return;
  }
  const small = form.smallProc.trim();
  if (isBanBao.value) {
    if (!small) {
      toast('请先手打小工序');
      return;
    }
    if (small.length > 24) {
      toast('小工序名称最多 24 个字');
      return;
    }
    if (dupSmall.value) {
      toast(`本排产单已派过 ${step.name} / ${small}（任务 ${dupSmall.value.taskNo}），小工序不能重复派工`);
      return;
    }
  }
  if (!form.isInsert && qty > submitLeft.value) {
    toast(`${isBanBao.value ? '本小工序' : '本工序'}按排产数量计算的剩余可派量为 ${submitLeft.value}；如为额外任务请勾选紧急插单`);
    return;
  }
  const beforeIds = new Set((overview.value?.tasks ?? []).map((t) => t.id));
  const insert = form.isInsert;
  const procLabel = isBanBao.value && small ? `${step.name} / ${small}` : step.name;
  busyAction.value = 'dispatch';
  try {
    const data = await leaderApi.dispatchTask({
      scheduleId: sch.id,
      assigneeId: emp.id,
      processId: step.processId,
      machineLineId: form.machineLineId,
      plannedQty: qty,
      planTime: form.planTime.trim() || undefined,
      note: form.note.trim() || undefined,
      isInsert: insert,
      smallProc: isBanBao.value ? small : undefined,
    });
    const created = data.tasks.find((t) => !beforeIds.has(t.id));
    form.plannedQty = '';
    form.smallProc = '';
    form.planTime = '';
    form.note = '';
    form.isInsert = false;
    applyOverview(data);
    // 派工成功后自动切到下一个空闲员工，方便连续派工
    const nextIdle = overview.value?.team.find((m) => m.roleCode === 'worker' && !m.currentTask);
    if (nextIdle) form.assigneeId = nextIdle.id;
    toast(`${insert ? '已插单 ' : '已派工 '}${created?.taskNo ?? ''} 给 ${emp.name}，工序“${procLabel}”，等员工开始`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busyAction.value = '';
  }
}

function openWithdraw(t: LeaderTask): void {
  if (!t.canWithdraw) {
    toast('只有待接收的任务能撤回');
    return;
  }
  modalReason.value = '';
  modalErr.value = '';
  modal.value = {
    kind: 'withdraw',
    id: t.id,
    taskNo: t.taskNo,
    title: `取消任务 ${t.taskNo}？`,
    message: '取消后数量回到本工序未派池，员工端不再显示；操作会记录操作人和时间。',
    okText: '确认取消',
  };
}

function openReturn(r: LeaderPendingReport): void {
  modalReason.value = '';
  modalErr.value = '';
  modal.value = {
    kind: 'return',
    id: r.id,
    reportNo: r.reportNo,
    taskNo: r.taskNo,
    title: `退回报工单 ${r.reportNo}`,
    message: `退回后任务 ${r.taskNo} 改为“已退回待改”，保留原工时；员工可修改后重新提交。`,
    okText: '确认退回',
    requireReason: true,
  };
}

async function confirmReport(r: LeaderPendingReport): Promise<void> {
  if (busyAction.value) return;
  busyAction.value = `confirm-${r.id}`;
  try {
    const data = await leaderApi.confirmReport(r.id);
    applyOverview(data);
    toast(`已确认 ${r.reportNo}，转统计复核`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busyAction.value = '';
  }
}

function onCompleteClick(): void {
  const s = currentSchedule.value;
  if (!s) return;
  if (s.completeBlockReason) {
    toast(s.completeBlockReason);
    return;
  }
  modalReason.value = '';
  modalErr.value = '';
  modal.value = {
    kind: 'complete',
    id: s.id,
    scheduleNo: s.scheduleNo,
    title: `确认排产单完工 ${s.scheduleNo}？`,
    message: '工序不固定，系统不按最后一道工序自动结单；完工后该单不能继续派工。',
    okText: '确认完工',
  };
}

function closeModal(): void {
  if (modalBusy.value) return;
  modal.value = null;
  modalErr.value = '';
  modalReason.value = '';
}

async function confirmModal(): Promise<void> {
  const m = modal.value;
  if (!m || modalBusy.value) return;
  if (m.requireReason) {
    const reason = modalReason.value.trim();
    if (!reason) {
      modalErr.value = '退回原因必填';
      return;
    }
    modalBusy.value = true;
    try {
      const data = await leaderApi.returnReport(m.id, reason);
      applyOverview(data);
      modal.value = null;
      modalReason.value = '';
      modalErr.value = '';
      toast(`已退回 ${m.reportNo ?? ''}，任务改为“已退回待改”，保留原工时，员工可修改重提`);
    } catch (e) {
      modalErr.value = errMsg(e);
    } finally {
      modalBusy.value = false;
    }
    return;
  }
  modalBusy.value = true;
  try {
    if (m.kind === 'withdraw') {
      const data = await leaderApi.withdrawTask(m.id);
      applyOverview(data);
      modal.value = null;
      toast(`已取消 ${m.taskNo ?? ''}`);
    } else if (m.kind === 'complete') {
      const data = await leaderApi.completeSchedule(m.id);
      applyOverview(data);
      modal.value = null;
      toast(`${m.scheduleNo ?? ''} 已完工`);
    }
  } catch (e) {
    modal.value = null;
    toast(errMsg(e));
  } finally {
    modalBusy.value = false;
  }
}

// ---------- 返工派工（转序/入库后批量不良） ----------
const rt = ref<ReturnsOverview | null>(null);
const rtLoading = ref(false);
const rtLoadError = ref('');
const rtBusy = ref('');
const rtAssignee = reactive<Record<string, string>>({});
const rtRemark = reactive<Record<string, string>>({});
const rtCancelTarget = ref<ReturnOrderView | null>(null);
const rtCancelReason = ref('');
const rtCancelBusy = ref(false);

const rtWaitAssign = computed(() => (rt.value?.returns ?? []).filter((r) => r.canRework));
const rtAssigned = computed(() => (rt.value?.returns ?? []).filter((r) => !!r.rework));

function setTab(t: TabKey): void {
  activeTab.value = t;
  if (t === 'rework') void loadReturns();
}

async function loadReturns(): Promise<void> {
  rtLoading.value = true;
  rtLoadError.value = '';
  try {
    const data = await returnsApi.overview();
    rt.value = data;
    for (const r of data.returns) {
      if (rtAssignee[r.id] === undefined) rtAssignee[r.id] = '';
      if (rtRemark[r.id] === undefined) rtRemark[r.id] = '';
    }
  } catch (e) {
    rtLoadError.value = errMsg(e);
  } finally {
    rtLoading.value = false;
  }
}

async function assignRework(r: ReturnOrderView): Promise<void> {
  if (rtBusy.value) return;
  const assigneeId = rtAssignee[r.id] || '';
  if (!assigneeId) {
    toast('请选择本车间员工');
    return;
  }
  rtBusy.value = r.id;
  try {
    const res = await returnsApi.rework(r.id, { assigneeId, remark: (rtRemark[r.id] || '').trim() || undefined });
    rt.value = res;
    rtAssignee[r.id] = '';
    rtRemark[r.id] = '';
    const lr = res.lastRework;
    toast(`返工任务 ${lr?.no ?? ''} 已派给 ${lr?.assigneeName ?? ''}，员工在 H5 开始并完成返工`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    rtBusy.value = '';
  }
}

function openCancelRework(r: ReturnOrderView): void {
  if (r.rework?.status !== 'pending_receive') return;
  rtCancelTarget.value = r;
  rtCancelReason.value = '';
}
function closeCancelRework(): void {
  if (rtCancelBusy.value) return;
  rtCancelTarget.value = null;
}
async function submitCancelRework(): Promise<void> {
  const r = rtCancelTarget.value;
  if (!r?.rework || rtCancelBusy.value) return;
  const reason = rtCancelReason.value.trim();
  if (!reason) {
    toast('取消原因必填');
    return;
  }
  rtCancelBusy.value = true;
  try {
    const res = await returnsApi.cancelRework(r.rework.id, { reason });
    rt.value = res;
    rtCancelTarget.value = null;
    rtAssignee[r.id] = '';
    toast(`返工任务 ${r.rework.no} 已取消派工，退货单 ${r.no} 回到待派返工，可重新派给本车间员工`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    rtCancelBusy.value = false;
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && modal.value) closeModal();
}

watch(
  () => form.processId,
  () => setMachineDefault(),
);

onMounted(async () => {
  document.body.classList.add('hb-blue', 'hb-leader');
  window.addEventListener('keydown', onKeydown);
  await load();
});

function hasPendingDispatchDraft(): boolean {
  return (
    String(form.plannedQty ?? '').trim() !== '' ||
    !!form.smallProc.trim() ||
    !!form.planTime.trim() ||
    !!form.note.trim() ||
    form.isInsert
  );
}

function hasPendingReworkDraft(): boolean {
  return (
    Object.values(rtAssignee).some((v) => !!String(v || '').trim()) ||
    Object.values(rtRemark).some((v) => !!String(v || '').trim())
  );
}

function isPollPaused(): boolean {
  return (
    loading.value ||
    !!busyAction.value ||
    modalBusy.value ||
    !!modal.value ||
    !!rtCancelTarget.value ||
    rtCancelBusy.value ||
    !!rtBusy.value ||
    hasPendingDispatchDraft() ||
    (activeTab.value === 'rework' && hasPendingReworkDraft())
  );
}

function isReworkTab(): boolean {
  return activeTab.value === 'rework';
}

async function silentRefresh(): Promise<boolean> {
  if (isPollPaused()) return true;
  if (isReworkTab()) {
    try {
      const data = await returnsApi.overview();
      if (isPollPaused() || !isReworkTab()) return true;
      rt.value = data;
      for (const r of data.returns) {
        if (rtAssignee[r.id] === undefined) rtAssignee[r.id] = '';
        if (rtRemark[r.id] === undefined) rtRemark[r.id] = '';
      }
      if (rtLoadError.value) rtLoadError.value = '';
      return true;
    } catch {
      return false;
    }
  }
  try {
    const data = await leaderApi.overview();
    if (isPollPaused() || isReworkTab()) return true;
    applyOverview(data);
    if (loadError.value) loadError.value = '';
    return true;
  } catch {
    return false;
  }
}

useAutoRefresh(silentRefresh, { isPaused: isPollPaused });

onBeforeUnmount(() => {
  document.body.classList.remove('hb-blue', 'hb-leader');
  window.removeEventListener('keydown', onKeydown);
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<template>
  <PcShell :role-name="roleName" mode-text="PC">
    <div v-if="loading" class="card lp-loading">加载班组长工作台…</div>
    <div v-else-if="loadError" class="card lp-loading">
      <div>{{ loadError }}</div>
      <button type="button" class="btn primary lp-retry" @click="load">重新加载</button>
    </div>

    <div v-else-if="overview" class="lp-page">
      <div class="page-head">
        <h2>班组长工作台</h2>
        <div class="sub">{{ overview.user.name }} · {{ overview.user.workshopName }}车间 · 数据范围仅本车间</div>
      </div>

      <div class="seg three" role="tablist">
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'work'"
          :class="{ on: activeTab === 'work' }"
          @click="setTab('work')"
        >
          工作台
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'attendance'"
          :class="{ on: activeTab === 'attendance' }"
          @click="setTab('attendance')"
        >
          车间考勤
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'rework'"
          :class="{ on: activeTab === 'rework' }"
          data-lp-tab="rework"
          @click="setTab('rework')"
        >
          返工派工<span v-if="rt && rt.stats.pendingRework" class="lp-tab-badge">{{ rt.stats.pendingRework }}</span>
        </button>
      </div>

      <!-- 返工派工 -->
      <template v-if="activeTab === 'rework'">
        <div class="chips" style="margin-bottom: 12px">
          <span class="chip">范围 <b>{{ overview.user.workshopName }} 车间</b></span>
          <span class="chip">待派返工 <b>{{ rt?.stats.pendingRework ?? 0 }}</b></span>
          <span class="chip">返工待办 <b>{{ rt?.stats.reworkTodo ?? 0 }}</b></span>
          <span class="chip">返工完成 <b>{{ rt?.stats.reworkDone ?? 0 }}</b></span>
        </div>
        <div v-if="rtLoading && !rt" class="card lp-loading">加载退货返工…</div>
        <div v-else-if="rtLoadError" class="card lp-loading">
          <div>{{ rtLoadError }}</div>
          <button type="button" class="btn primary lp-retry" @click="loadReturns()">重试</button>
        </div>
        <template v-else-if="rt">
          <section class="card rt-lp-card">
            <div class="rt-head">
              <h3>待派返工（仓储已确认退货）</h3>
              <span class="small muted">只显示本车间退货单；派工后员工在 H5 返工；待接收派工可取消后重派</span>
            </div>
            <div v-if="!rtWaitAssign.length" class="empty">暂无待派返工的退货单</div>
            <div v-else class="tablewrap">
              <table style="min-width: 1080px" data-rt="leader-rework-wait">
                <thead>
                  <tr>
                    <th>退货单号</th>
                    <th>原任务</th>
                    <th>产品</th>
                    <th>数量</th>
                    <th>原因 / 不良代码</th>
                    <th>确认</th>
                    <th style="min-width: 340px">派工给本车间员工</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in rtWaitAssign" :key="r.id" :data-rt-row="r.no">
                    <td class="num">{{ r.no }}</td>
                    <td class="num">{{ r.taskNo }}</td>
                    <td>{{ r.product }}</td>
                    <td class="num">{{ r.qty }}</td>
                    <td>{{ r.reason }}<div class="small muted">{{ r.defectCode || '未指定不良代码' }}</div></td>
                    <td>
                      <div class="small">{{ r.confirmedBy }} · {{ r.confirmedAt }}</div>
                      <div v-if="r.wmsOfflineRequired" class="small rt-warn-text">
                        线下冲减：{{ r.wmsOfflineResult }} / {{ r.wmsOfflineNote }}
                      </div>
                      <div class="small muted">{{ rtOriginLine(r) }}</div>
                    </td>
                    <td>
                      <div class="rt-assign">
                        <select
                          :id="`rt_assignee_${r.id}`"
                          v-model="rtAssignee[r.id]"
                          :aria-label="`选择返工员工 ${r.no}`"
                          style="flex: 1; min-width: 110px"
                        >
                          <option value="">选择本车间员工</option>
                          <option v-for="w in rt.workers" :key="w.id" :value="w.id">{{ w.name }}（{{ w.employeeNo }}）</option>
                        </select>
                        <input
                          :id="`rt_remark_${r.id}`"
                          v-model="rtRemark[r.id]"
                          placeholder="派工备注（可选）"
                          maxlength="200"
                          style="flex: 1.2; min-width: 120px"
                        />
                        <button
                          type="button"
                          class="btn sm primary"
                          :disabled="!!rtBusy"
                          :data-rt-assign="r.no"
                          @click="assignRework(r)"
                        >{{ rtBusy === r.id ? '派工中…' : '派返工' }}</button>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="card rt-lp-card">
            <div class="rt-head">
              <h3>返工任务进度</h3>
              <span class="small muted">共 {{ rtAssigned.length }} 条</span>
            </div>
            <div v-if="!rtAssigned.length" class="empty">还没有返工任务</div>
            <div v-else class="tablewrap">
              <table style="min-width: 1040px" data-rt="leader-rework-list">
                <thead>
                  <tr>
                    <th>返工单号</th>
                    <th>退货单号</th>
                    <th>原任务</th>
                    <th>产品</th>
                    <th>数量</th>
                    <th>返工原因</th>
                    <th>员工</th>
                    <th>状态</th>
                    <th>接收 / 开始 / 完成</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in rtAssigned" :key="r.id" :data-rt-row="r.no">
                    <td class="num">{{ r.rework?.no }}</td>
                    <td class="num">{{ r.no }}</td>
                    <td class="num">{{ r.taskNo }}</td>
                    <td>{{ r.product }}</td>
                    <td class="num">{{ r.qty }}</td>
                    <td>{{ r.reason }}</td>
                    <td>{{ r.rework?.assigneeName }}</td>
                    <td><span class="pill" :class="rtStagePill(r)">{{ rtStage(r) }}</span></td>
                    <td class="small">
                      派工 {{ r.rework?.assignedAt }}
                      <template v-if="r.rework?.startedAt"><br />开始 {{ r.rework.startedAt }}</template>
                      <template v-if="r.rework?.completedAt"><br />完成 {{ r.rework.completedAt }}</template>
                    </td>
                    <td>
                      <button
                        v-if="r.rework?.status === 'pending_receive'"
                        type="button"
                        class="btn sm"
                        :data-rt-cancel-rework="r.rework.no"
                        @click="openCancelRework(r)"
                      >取消派工</button>
                      <span v-else class="muted">—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </template>
      </template>

      <!-- 车间考勤 -->
      <template v-else-if="activeTab === 'attendance'">
        <div class="chips" style="margin-bottom: 12px">
          <span class="chip">业务日期 <b>{{ shortDate }}</b></span>
          <span class="chip">范围 <b>{{ overview.user.workshopName }} 车间</b></span>
        </div>
        <section class="card">
          <h3>考勤记录</h3>
          <div class="tablewrap">
            <table class="lp-tbl-attn">
              <thead>
                <tr>
                  <th>车间</th>
                  <th>姓名</th>
                  <th>工号</th>
                  <th>角色</th>
                  <th>状态</th>
                  <th>上班</th>
                  <th>下班</th>
                  <th>有效工时</th>
                  <th>休息</th>
                  <th>时段明细</th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="!overview.team.length">
                  <td colspan="10" class="empty">暂无考勤记录</td>
                </tr>
                <tr v-for="m in overview.team" :key="m.id">
                  <td>{{ overview.user.workshopName }}</td>
                  <td>{{ m.name }}</td>
                  <td class="num">{{ m.employeeNo }}</td>
                  <td>{{ m.roleLabel }}</td>
                  <td><span class="pill" :class="pillClass(m.shift.statusLabel)">{{ m.shift.statusLabel }}</span></td>
                  <td class="num">{{ m.shift.clockInAt }}</td>
                  <td class="num">{{ m.shift.clockOutAt }}</td>
                  <td class="num">{{ m.shift.effectiveHours.toFixed(1) }} h</td>
                  <td class="num">{{ m.shift.restMinutes }} 分</td>
                  <td class="small">{{ m.shift.segmentsText }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <!-- 工作台 -->
      <template v-else>
        <section class="card">
          <h3>排产接收</h3>
          <template v-if="overview.pendingSchedules.length">
            <div v-for="s in overview.pendingSchedules" :key="s.id" class="receipt">
              <div class="receipt-head">
                <div>
                  <b class="num">{{ s.scheduleNo }}</b>
                  <span class="tag lp-receipt-tag">待接收</span>
                </div>
                <span class="small muted">下发 {{ s.issuedAt }}</span>
              </div>
              <div class="hmeta">
                {{ s.orderNo || '未绑工单' }} · {{ overview.user.workshopName }} · {{ s.materialCode }} {{ s.productName }}
                · {{ s.qty }} 件 · 交期 {{ s.dueDate }} · 优先级 {{ s.priorityLabel }}
              </div>
              <div class="route">
                <div v-for="st in s.route" :key="st.processId" class="rstep" :class="routeStepClass(st.state)">
                  <span class="ri"></span>
                  <div class="rt">
                    <b>{{ st.name }}</b>
                    <small>{{ routeStepSub(st) }}</small>
                  </div>
                </div>
              </div>
              <div class="receipt-acts">
                <button
                  type="button"
                  class="btn primary"
                  :disabled="busyAction === `receive-${s.id}`"
                  @click="receiveSchedule(s)"
                >
                  接收排产
                </button>
              </div>
            </div>
          </template>
          <div v-else class="empty" style="padding: 14px">当前没有待接收的排产单</div>
          <div v-if="overview.acceptedSchedules.length" class="chips lp-accepted-chips">
            <span class="small muted" style="align-self: center">已接收排产：</span>
            <button
              v-for="s in overview.acceptedSchedules"
              :key="s.id"
              type="button"
              class="btn sm"
              :class="{ primary: s.id === selectedScheduleId }"
              @click="selectSchedule(s.id)"
            >
              {{ s.scheduleNo }} · {{ s.materialCode }} {{ s.productName }}
            </button>
          </div>
        </section>

        <!-- 无已接收排产单 -->
        <template v-if="!currentSchedule">
          <section class="card">
            <h3>暂无已接收排产单</h3>
            <div class="card-sub">
              {{
                overview.pendingSchedules.length
                  ? '先把上方待接收排产单接收，再派工。'
                  : '等主管下发排产单；下发后先接收，才能派工。'
              }}
            </div>
          </section>
          <section class="card">
            <h3>本班组任务</h3>
            <div class="tablewrap">
              <table class="lp-tbl-tasks">
                <thead>
                  <tr>
                    <th>任务</th>
                    <th>排产单</th>
                    <th>员工</th>
                    <th>产品</th>
                    <th>工序</th>
                    <th>机台/线</th>
                    <th>需求</th>
                    <th>已报</th>
                    <th>在制</th>
                    <th>状态</th>
                    <th>完成类型</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="!overview.tasks.length">
                    <td colspan="12" class="empty">暂无任务</td>
                  </tr>
                  <tr v-for="t in overview.tasks" :key="t.id">
                    <td class="num">
                      {{ t.taskNo }}
                      <span v-if="t.shortageQty > 0" class="tag lp-tag-gap">缺料</span>
                    </td>
                    <td class="num">{{ t.scheduleNo || '—' }}</td>
                    <td>{{ t.assigneeName }}</td>
                    <td>{{ t.productCode }} {{ t.productName }}</td>
                    <td>{{ t.procLabel }}</td>
                    <td :title="t.machineName || ''">{{ t.machineCode || '—' }}</td>
                    <td class="num">{{ t.plannedQty }}</td>
                    <td class="num">{{ t.reportedQty }}</td>
                    <td class="num">{{ t.wip }}</td>
                    <td><span class="pill" :class="pillClass(t.statusLabel)">{{ t.statusLabel }}</span></td>
                    <td>{{ t.completionType || '—' }}</td>
                    <td>
                      <button
                        v-if="t.canWithdraw"
                        type="button"
                        class="btn sm"
                        :disabled="!!busyAction"
                        @click="openWithdraw(t)"
                      >
                        撤回
                      </button>
                      <span v-else>—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </template>

        <!-- 有已接收排产单 -->
        <template v-else>
          <div class="kpis" style="grid-template-columns: repeat(4, 1fr)">
            <div class="kpi" :class="{ warn: overview.pendingSchedules.length > 0 }">
              <div class="k">待接收排产</div>
              <div class="v num">{{ overview.pendingSchedules.length }}</div>
            </div>
            <div class="kpi">
              <div class="k">已派任务</div>
              <div class="v num">{{ currentSchedule.taskCount }}</div>
              <div class="d">计划 {{ currentSchedule.qty }} 件</div>
            </div>
            <div class="kpi">
              <div class="k">在制</div>
              <div class="v num">{{ currentSchedule.wip }}</div>
            </div>
            <div class="kpi" :class="{ warn: overview.pendingReports.length > 0 }">
              <div class="k">待确认报工</div>
              <div class="v num">{{ overview.pendingReports.length }}</div>
            </div>
          </div>

          <section class="card">
            <h3>当前排产单 · 工序进度</h3>
            <div class="card-sub">
              {{ currentSchedule.scheduleNo }} · {{ currentSchedule.materialCode }} {{ currentSchedule.productName }} · 工单
              {{ currentSchedule.orderNo || '未绑工单' }} · 交期 {{ currentSchedule.dueDate }}
            </div>
            <div class="route">
              <div
                v-for="st in currentSchedule.route"
                :key="st.processId"
                class="rstep"
                :class="routeStepClass(st.state)"
              >
                <span class="ri"></span>
                <div class="rt">
                  <b>{{ st.name }}</b>
                  <small>{{ routeStepSub(st) }}</small>
                </div>
              </div>
            </div>
            <div class="hacts" style="margin-top: 10px">
              <button
                type="button"
                class="btn sm"
                :title="currentSchedule.completeBlockReason || '完工结单'"
                @click="onCompleteClick"
              >
                完工结单
              </button>
            </div>
          </section>

          <div class="grid2">
            <section class="card">
              <h3>派工</h3>
              <div class="card-sub">{{ currentSchedule.scheduleNo }} · 交期 {{ currentSchedule.dueDate }}</div>

              <label for="lpEmp">员工</label>
              <select id="lpEmp" v-model="form.assigneeId">
                <option v-for="w in teamWorkers" :key="w.id" :value="w.id">{{ w.name }}</option>
              </select>
              <div v-if="busyTask" class="hint lp-busy-hint">
                {{ selectedWorker?.name }} 当前有未结束任务 {{ busyTask.taskNo }}（{{ busyTask.statusLabel }}），该任务结束或被撤回后才能再次派工。
              </div>

              <label for="lpProc">工序</label>
              <select id="lpProc" v-model="form.processId">
                <option
                  v-for="st in currentSchedule.route"
                  :key="st.processId"
                  :value="st.processId"
                  :disabled="st.locked"
                >
                  {{ st.name }}{{ st.locked ? ' · 已完成' : ` · 剩余可派 ${st.left}` }}
                </option>
              </select>

              <template v-if="isBanBao">
                <label for="lpSmall">小工序</label>
                <input
                  id="lpSmall"
                  v-model="form.smallProc"
                  type="text"
                  maxlength="24"
                  autocomplete="off"
                  placeholder="手打小工序，如 上卡爪O型圈"
                />
                <div v-if="form.smallProc.trim() && dupSmall" class="hint lp-dup-hint">
                  本排产单已派过 {{ selectedStep?.name }} / {{ form.smallProc.trim() }}（任务 {{ dupSmall.taskNo }}），小工序不能重复派工
                </div>
                <template v-else-if="selectedStep">
                  <div v-if="form.smallProc.trim()" class="hint">本小工序剩余可派 {{ smallLeft }} 件（非插单）</div>
                  <div v-else-if="selectedStep.recentSmalls.length" class="lp-recent">
                    <button
                      v-for="nm in selectedStep.recentSmalls"
                      :key="nm"
                      type="button"
                      @click="form.smallProc = nm"
                    >
                      {{ nm }}
                    </button>
                  </div>
                </template>
              </template>

              <label for="lpMachine">机台/线</label>
              <select id="lpMachine" v-model="form.machineLineId">
                <option v-for="m in overview.machines" :key="m.id" :value="m.id">
                  {{ m.code }} · {{ m.name }} · {{ m.lineType }}
                </option>
              </select>

              <label for="lpQty">数量</label>
              <input id="lpQty" v-model="form.plannedQty" type="number" min="1" placeholder="按本工序可派量填" />

              <label for="lpPlan">计划时间（选填）</label>
              <input id="lpPlan" v-model="form.planTime" maxlength="64" placeholder="如 今天 14:00 前" />

              <label for="lpNote">派工备注（选填）</label>
              <input id="lpNote" v-model="form.note" maxlength="200" placeholder="如 优先做急单" />

              <label class="lp-inline-check">
                <input id="lpIns" v-model="form.isInsert" type="checkbox" />
                紧急插单
              </label>

              <div style="margin-top: 12px">
                <button
                  type="button"
                  class="btn primary"
                  :disabled="!canDispatch || busyAction === 'dispatch'"
                  @click="dispatch"
                >
                  下发任务
                </button>
              </div>
            </section>

            <section class="card">
              <h3>本班组人员</h3>
              <div v-for="w in teamWorkers" :key="w.id" class="lp-person">
                <div class="hlist">
                  <div>
                    <div class="no">{{ w.name }} · {{ w.employeeNo }}</div>
                    <div class="sub2">
                      {{ w.currentTask ? `当前 ${w.currentTask.taskNo}` : '无进行中任务' }} · 今日报工
                      {{ w.todayReportedQty }} 件
                    </div>
                  </div>
                  <span class="pill" :class="pillClass(w.shift.statusLabel)">{{ w.shift.statusLabel }}</span>
                </div>
                <div class="chips" style="margin-top: 8px">
                  <span class="chip">上班 <b>{{ w.shift.clockInAt }}</b></span>
                  <span class="chip">有效 <b>{{ w.shift.effectiveHours.toFixed(1) }} h</b></span>
                </div>
              </div>
            </section>
          </div>

          <section class="card">
            <h3>待确认报工</h3>
            <div class="tablewrap">
              <table class="lp-tbl-reports">
                <thead>
                  <tr>
                    <th>单号</th>
                    <th>任务</th>
                    <th>员工</th>
                    <th>总报</th>
                    <th>次品</th>
                    <th>工时</th>
                    <th>差异原因</th>
                    <th>欠数原因</th>
                    <th>异常</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="!overview.pendingReports.length">
                    <td colspan="11" class="empty">没有待确认的报工单</td>
                  </tr>
                  <tr v-for="r in overview.pendingReports" :key="r.id">
                    <td class="num">{{ r.reportNo }}</td>
                    <td class="num">{{ r.taskNo }}</td>
                    <td>{{ r.ownerName }}</td>
                    <td class="num">{{ r.totalQty }}</td>
                    <td class="num">{{ r.defectQty }}</td>
                    <td class="num">{{ r.workHours.toFixed(1) }} h</td>
                    <td>{{ r.diffReason || '—' }}</td>
                    <td>{{ r.oweReason || '—' }}</td>
                    <td>{{ r.exceptionText || '—' }}</td>
                    <td><span class="pill" :class="pillClass(r.statusLabel)">{{ r.statusLabel }}</span></td>
                    <td>
                      <button
                        type="button"
                        class="btn sm primary"
                        :disabled="!!busyAction"
                        @click="confirmReport(r)"
                      >
                        确认
                      </button>
                      <button
                        type="button"
                        class="btn sm danger"
                        :disabled="!!busyAction"
                        @click="openReturn(r)"
                      >
                        退回
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="card">
            <h3>本班组任务</h3>
            <div class="tablewrap">
              <table class="lp-tbl-tasks">
                <thead>
                  <tr>
                    <th>任务</th>
                    <th>排产单</th>
                    <th>员工</th>
                    <th>产品</th>
                    <th>工序</th>
                    <th>机台/线</th>
                    <th>需求</th>
                    <th>已报</th>
                    <th>在制</th>
                    <th>状态</th>
                    <th>完成类型</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="!overview.tasks.length">
                    <td colspan="12" class="empty">暂无任务</td>
                  </tr>
                  <tr v-for="t in overview.tasks" :key="t.id">
                    <td class="num">
                      {{ t.taskNo }}
                      <span v-if="t.shortageQty > 0" class="tag lp-tag-gap">缺料</span>
                    </td>
                    <td class="num">{{ t.scheduleNo || '—' }}</td>
                    <td>{{ t.assigneeName }}</td>
                    <td>{{ t.productCode }} {{ t.productName }}</td>
                    <td>{{ t.procLabel }}</td>
                    <td :title="t.machineName || ''">{{ t.machineCode || '—' }}</td>
                    <td class="num">{{ t.plannedQty }}</td>
                    <td class="num">{{ t.reportedQty }}</td>
                    <td class="num">{{ t.wip }}</td>
                    <td><span class="pill" :class="pillClass(t.statusLabel)">{{ t.statusLabel }}</span></td>
                    <td>{{ t.completionType || '—' }}</td>
                    <td>
                      <button
                        v-if="t.canWithdraw"
                        type="button"
                        class="btn sm"
                        :disabled="!!busyAction"
                        @click="openWithdraw(t)"
                      >
                        撤回
                      </button>
                      <span v-else>—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </template>
      </template>
    </div>

    <Teleport to="body">
      <div v-if="rtCancelTarget" class="rt-modal-mask" @click.self="closeCancelRework">
        <div class="rt-modal" role="dialog" aria-modal="true" aria-label="取消返工派工" data-rt="cancel-rework-modal">
          <div class="rt-modal-head">
            <h3>取消返工派工 {{ rtCancelTarget.rework?.no }}</h3>
            <button type="button" class="rt-modal-x" aria-label="关闭" @click="closeCancelRework">×</button>
          </div>
          <div class="rt-modal-body">
            <div class="rt-kv"><span>退货单</span><b>{{ rtCancelTarget.no }} · {{ rtCancelTarget.product }}</b></div>
            <div class="rt-kv"><span>数量</span><b>{{ rtCancelTarget.qty }} 件</b></div>
            <div class="rt-kv"><span>已派员工</span><b>{{ rtCancelTarget.rework?.assigneeName || '—' }}</b></div>
            <div class="rt-modal-warn">
              仅“待接收”的返工派工可取消；员工已开始或已完成的不能取消。取消后该退货单回到“待派返工”，可重新派给本车间员工。
            </div>
            <label for="rt_cancel_rework_reason">取消原因（必填）</label>
            <input
              id="rt_cancel_rework_reason"
              v-model="rtCancelReason"
              maxlength="200"
              placeholder="如：派错员工 / 员工临时调岗"
              data-rt="cancel-rework-reason"
            />
          </div>
          <div class="rt-modal-foot">
            <button type="button" class="btn" :disabled="rtCancelBusy" @click="closeCancelRework">取消</button>
            <button
              type="button"
              class="btn primary"
              :disabled="rtCancelBusy"
              data-rt="cancel-rework-submit"
              @click="submitCancelRework"
            >{{ rtCancelBusy ? '取消中…' : '确认取消派工' }}</button>
          </div>
        </div>
      </div>

      <div v-if="modal" class="lp-modal-mask" @click.self="closeModal">
        <div class="lp-modal" role="dialog" aria-modal="true" :aria-label="modal.title">
          <div class="lp-modal-head">
            <div>
              <div class="lp-modal-kicker">班组长操作</div>
              <h3>{{ modal.title }}</h3>
            </div>
            <button type="button" class="lp-modal-close" aria-label="关闭" @click="closeModal">×</button>
          </div>
          <div class="lp-modal-body">
            <p class="lp-modal-msg">{{ modal.message }}</p>
            <label v-if="modal.requireReason" class="lp-field">
              <span>退回原因<em>*</em></span>
              <textarea v-model="modalReason" maxlength="255" placeholder="写清楚员工需要修改什么"></textarea>
            </label>
            <div v-if="modalErr" class="lp-req-err">{{ modalErr }}</div>
          </div>
          <div class="lp-modal-foot">
            <button type="button" class="btn" @click="closeModal">取消</button>
            <button type="button" class="btn primary" :disabled="modalBusy" @click="confirmModal">
              {{ modal.okText }}
            </button>
          </div>
        </div>
      </div>
      <div v-if="toastMsg" class="lp-toast" role="status">{{ toastMsg }}</div>
    </Teleport>
  </PcShell>
</template>