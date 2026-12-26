<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PcShell from '../components/PcShell.vue';
import { useSessionStore } from '@/shared/stores/session';
import { ApiError } from '@/shared/api/http';
import {
  qualityApi,
  type DecisionKind,
  type QualityDefect,
  type QualityInspection,
  type QualityOverview,
  type QualityTask,
} from '@/shared/api/quality';
import {
  QC_DISPOSALS,
  QC_REWORK_DESTS,
  QC_WS_LIST,
  qcDefaultBatch,
  qcDefectPillCls,
  qcInsLast,
  qcInsStatus,
  qcProcLabel,
} from '@/shared/composables/useQuality';
import { returnsApi, type ReturnOrderView, type ReturnsOverview } from '@/shared/api/returns';
import { rtOriginLine, rtStage, rtStagePill, rtTaskLabel } from '@/shared/composables/useReturns';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';

const router = useRouter();
const session = useSessionStore();

const ov = ref<QualityOverview | null>(null);
const loading = ref(true);
const loadError = ref('');
const busy = ref(false);
const pinnedNo = ref('');

const toastMsg = ref('');
let toastTimer: number | undefined;
function toast(msg: string): void {
  toastMsg.value = msg;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastMsg.value = '';
  }, 2800);
}
function errMsg(e: unknown, fallback = '操作失败，请重试'): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return fallback;
}

const recvDraft = reactive<Record<string, { qty: string; note: string }>>({});
const judgeDraft = reactive<Record<string, { dest: string; fs: string }>>({});

const todo = computed(() => (ov.value?.defects ?? []).filter((d) => d.status === '待品质接收'));
const done = computed(() => (ov.value?.defects ?? []).filter((d) => ['已判返修', '已判报废', '已退回'].includes(d.status)));

const pcInsWs = ref<'超焊' | '板包'>('超焊');
const pcInsTask = ref('');
const pcSample = ref('1');
const pcResult = ref('');
const pcReason = ref('');
const pcDisposal = ref('');

const inspectTasks = computed(() =>
  (ov.value?.tasks ?? []).filter((t) => QC_WS_LIST.includes(t.ws) && !['已撤回', '已取消'].includes(t.status)),
);
const wsTasks = computed(() => inspectTasks.value.filter((t) => t.ws === pcInsWs.value));
const selectedTask = computed<QualityTask | undefined>(
  () => wsTasks.value.find((t) => t.id === pcInsTask.value) ?? wsTasks.value[0],
);
const pcHint = computed(() => (selectedTask.value ? taskHint(selectedTask.value) : '请切换检测车间（单选）'));
const pcInspections = computed(() => {
  const list = (ov.value?.inspections ?? []).slice();
  if (!pinnedNo.value) return list;
  const idx = list.findIndex((i) => i.no === pinnedNo.value);
  if (idx <= 0) return list;
  return [list[idx], ...list.slice(0, idx), ...list.slice(idx + 1)];
});

function stateOf(task: QualityTask): { batch: string; existing: QualityInspection | null; status: string; nextRound: number } {
  const batch = qcDefaultBatch(task, ov.value?.date ?? '');
  const existing = (ov.value?.inspections ?? []).find((i) => i.task === task.id && (i.batch || '') === batch) ?? null;
  const status = existing ? qcInsStatus(existing) : '未首检';
  return { batch, existing, status, nextRound: existing ? (existing.attempts ?? []).length + 1 : 1 };
}
function taskHint(task: QualityTask): string {
  const st = stateOf(task);
  if (st.status === '未首检') return `默认批次 ${st.batch}`;
  if (st.status === '待复检') return `默认批次 ${st.batch} · 待复检（第 ${st.nextRound} 次）`;
  return `默认批次 ${st.batch} · 已首检合格（${st.existing?.no ?? ''}）`;
}
function optText(t: QualityTask): string {
  return `${t.id} · ${t.ws} · ${qcProcLabel(t)} · ${t.product} · ${stateOf(t).status}`;
}
function insDesc(i: QualityInspection): string {
  const attempts = i.attempts ?? [];
  const last = qcInsLast(i);
  const st = qcInsStatus(i);
  if (last && last.result === '不合格') return `不合格 · ${last.reason || '—'} / 处置 ${last.disposal || '—'}`;
  return `${st}${attempts.length > 1 ? ` · 复检 ${attempts.length - 1} 次` : ' · 首检'}`;
}
function insLastLine(i: QualityInspection): string {
  const last = qcInsLast(i);
  return `${last?.by || i.inspector || '—'} ${last?.at || i.createdAt || ''}`.trim();
}
function insRechecks(i: QualityInspection): number {
  return Math.max(0, (i.attempts ?? []).length - 1);
}

function syncDrafts(data: QualityOverview): void {
  for (const d of data.defects) {
    if (d.status === '待品质接收' && !d.received && !recvDraft[d.no]) {
      recvDraft[d.no] = { qty: String(d.qty), note: '' };
    }
    if (d.received && !judgeDraft[d.no]) {
      judgeDraft[d.no] = { dest: '', fs: '' };
    }
  }
  if (!wsTasks.value.some((t) => t.id === pcInsTask.value)) {
    pcInsTask.value = wsTasks.value[0]?.id ?? '';
  }
}

function pcSetWs(w: string): void {
  if ((w !== '超焊' && w !== '板包') || pcInsWs.value === w) return;
  pcInsWs.value = w;
  const list = inspectTasks.value.filter((t) => t.ws === w);
  if (list.length) {
    pcInsTask.value = list[0].id;
    pcSample.value = '1';
    pcResult.value = '';
    pcReason.value = '';
    pcDisposal.value = '';
  }
}

async function pcReceive(d: QualityDefect): Promise<void> {
  if (busy.value) return;
  const draft = recvDraft[d.no] ?? { qty: String(d.qty), note: '' };
  const q = Number(draft.qty);
  const note = (draft.note || '').trim();
  let e = '';
  if (!Number.isInteger(q) || q <= 0) e = '核对数量必须为大于 0 的整数';
  else if (q !== d.qty && !note) e = '核对数量与员工上报不一致，必须填写说明';
  if (e) {
    toast(e);
    return;
  }
  busy.value = true;
  try {
    const res = await qualityApi.receiveDefect(d.no, { checkQty: q, checkNote: note });
    ov.value = res;
    syncDrafts(res);
    toast(`${d.no} 已接收核对，可以判定`);
  } catch (e2) {
    toast(errMsg(e2));
  } finally {
    busy.value = false;
  }
}

function judgeError(d: QualityDefect, kind: DecisionKind, dest: string): string {
  if (kind === 'return' && d.reportLocked) return '关联报工单已复核封存，不能直接退回作废；请改判返修或报废';
  if (kind === 'repair' && !dest) return '判返修必须选择去向';
  return '';
}

async function pcJudge(d: QualityDefect, kind: DecisionKind): Promise<void> {
  if (busy.value) return;
  const jd = judgeDraft[d.no] ?? { dest: '', fs: '' };
  const dest = kind === 'scrap' ? '报废仓' : (jd.dest || '').trim();
  const fsVal = (jd.fs || '').trim();
  const e = judgeError(d, kind, dest);
  if (e) {
    toast(e);
    return;
  }
  const qcQty = d.received && d.checkQty != null ? d.checkQty : d.qty;
  const qcDelta = qcQty - d.qty;
  busy.value = true;
  try {
    const res = await qualityApi.judgeDefect(d.no, { decision: kind, dest, fs: fsVal });
    ov.value = res;
    syncDrafts(res);
    const diffNote =
      qcQty !== d.qty
        ? `（按核对 ${qcQty} 件，品质核定较上报${qcDelta > 0 ? `多 ${qcDelta}` : `少 ${Math.abs(qcDelta)}`} 件并同步调整合格数）`
        : '';
    const msg =
      kind === 'repair'
        ? `${d.no} 已判返修${diffNote}，返修在飞书闭环`
        : kind === 'scrap'
          ? `${d.no} 已判报废${diffNote}，默认入报废仓并留痕单号，从合格数与在制中扣除`
          : `${d.no} 已退回并作废，暂扣 ${d.qty} 件待重报，未重报前不增加可入库量`;
    toast(msg);
  } catch (e2) {
    toast(errMsg(e2));
  } finally {
    busy.value = false;
  }
}

async function pcSubmitInspection(): Promise<void> {
  if (busy.value) return;
  const t = selectedTask.value;
  const st = t ? stateOf(t) : null;
  const existing = st?.existing ?? null;
  const rawSample = String(pcSample.value ?? '').trim();
  const sample = rawSample === '' ? NaN : Number(rawSample);
  const reason = pcReason.value.trim();
  const disposal = pcDisposal.value.trim();
  const result = pcResult.value.trim();
  let e = '';
  if (!t) e = '请选择检测任务';
  else if (!QC_WS_LIST.includes(t.ws)) e = '首样件检测仅支持超焊/板包任务';
  else if (['已撤回', '已取消'].includes(t.status)) e = '已撤回/已取消任务不能登记首样件检测';
  else if (st && (st.status === '首检合格' || st.status === '复检合格')) {
    e = `该任务今日已首检合格（${existing?.no ?? ''}），无需重复登记`;
  } else if (!result) e = '请选择首样判定结果（合格 / 不合格）';
  else if (st?.status !== '待复检' && (!Number.isInteger(sample) || sample <= 0)) e = '首样件数必须为大于 0 的整数';
  else if (result === '不合格' && !reason) e = '判定不合格必须填写不良描述 / 原因';
  else if (result === '不合格' && !disposal) e = '判定不合格必须选择处置措施';
  if (e) {
    toast(e);
    return;
  }
  busy.value = true;
  try {
    const res = await qualityApi.createInspection({
      task: t!.id,
      sampleQty: st?.status === '待复检' ? existing?.sampleQty ?? 1 : sample,
      result,
      reason,
      disposal,
    });
    ov.value = res;
    const last = res.lastInspection;
    if (last && !last.recheck) pinnedNo.value = last.no;
    toast(
      last?.result === 'qualified'
        ? `${last.recheck ? '首样复检 ' : '首样件检测 '}${last.no} 已保存：${
            last.recheck ? `复检合格（第 ${last.round} 次），待复检已关闭` : '首检合格'
          }`
        : `${last?.recheck ? '首样复检 ' : '首样件检测 '}${last?.no ?? ''} 已保存：不合格，转待复检（${disposal}）`,
    );
    pcSample.value = '1';
    pcResult.value = '';
    pcReason.value = '';
    pcDisposal.value = '';
  } catch (e2) {
    toast(errMsg(e2));
  } finally {
    busy.value = false;
  }
}

// ---------- 退货返工（转序/入库后批量不良） ----------
const rt = ref<ReturnsOverview | null>(null);
const rtTaskId = ref('');
const rtQty = ref('');
const rtReason = ref('');
const rtCodeId = ref('');
const rtOriginalLogId = ref('');
const rtSelTask = computed(() => (rt.value?.eligibleTasks ?? []).find((t) => t.id === rtTaskId.value) ?? null);
const rtSelLogs = computed(() => rtSelTask.value?.completionLogs ?? []);
const rtSelectedLog = computed(
  () => rtSelLogs.value.find((l) => l.id === rtOriginalLogId.value) ?? (rtSelLogs.value.length === 1 ? rtSelLogs.value[0] : null),
);
const rtCancelTarget = ref<ReturnOrderView | null>(null);
const rtCancelReason = ref('');
const rtCancelBusy = ref(false);

watch(rtTaskId, (id) => {
  const task = (rt.value?.eligibleTasks ?? []).find((t) => t.id === id);
  rtOriginalLogId.value = task && task.completionLogs.length === 1 ? task.completionLogs[0].id : '';
});

async function loadReturns(): Promise<void> {
  try {
    const data = await returnsApi.overview();
    rt.value = data;
    if (rtTaskId.value && !data.eligibleTasks.some((t) => t.id === rtTaskId.value)) rtTaskId.value = '';
  } catch {
    rt.value = null;
  }
}

async function pcCreateReturn(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    const res = await returnsApi.create({
      taskId: rtTaskId.value,
      qty: String(rtQty.value ?? '').trim(),
      reason: rtReason.value.trim(),
      defectCodeId: rtCodeId.value || undefined,
      originalLogisticsId: rtOriginalLogId.value || undefined,
    });
    rt.value = res;
    const c = res.lastCreated;
    toast(`退货单 ${c?.returnNo ?? ''} 已创建，同步品质异常 ${c?.exceptionNo ?? ''}；待仓储确认`);
    rtTaskId.value = '';
    rtQty.value = '';
    rtReason.value = '';
    rtCodeId.value = '';
    rtOriginalLogId.value = '';
  } catch (e) {
    toast(errMsg(e));
  } finally {
    busy.value = false;
  }
}

function openWithdraw(r: ReturnOrderView): void {
  if (!r.canCancel) return;
  rtCancelTarget.value = r;
  rtCancelReason.value = '';
}

function closeWithdraw(): void {
  if (rtCancelBusy.value) return;
  rtCancelTarget.value = null;
}

async function submitWithdraw(): Promise<void> {
  const r = rtCancelTarget.value;
  if (!r || rtCancelBusy.value) return;
  const reason = rtCancelReason.value.trim();
  if (!reason) {
    toast('撤回原因必填');
    return;
  }
  rtCancelBusy.value = true;
  try {
    const res = await returnsApi.cancel(r.id, { reason });
    rt.value = res;
    rtCancelTarget.value = null;
    toast(`退货单 ${r.no} 已撤回，可退数量已释放，品质异常 ${r.exception?.no ?? ''} 待主管关闭`);
  } catch (e) {
    toast(errMsg(e));
  } finally {
    rtCancelBusy.value = false;
  }
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const data = await qualityApi.overview();
    ov.value = data;
    syncDrafts(data);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await router.replace('/login');
      return;
    }
    loadError.value = errMsg(e, '加载失败，请稍后重试');
  } finally {
    loading.value = false;
  }
}

const userLine = computed(() => `${session.user?.name ?? '孙七'} · 品质 · PC / H5`);

function isPollPaused(): boolean {
  return loading.value || busy.value || rtCancelBusy.value || !!rtCancelTarget.value;
}

function applyReturnsSilent(data: ReturnsOverview): void {
  rt.value = data;
  if (rtTaskId.value && !data.eligibleTasks.some((t) => t.id === rtTaskId.value)) rtTaskId.value = '';
}

async function silentRefresh(): Promise<boolean> {
  if (isPollPaused()) return true;
  let ok = true;
  try {
    const data = await qualityApi.overview();
    if (isPollPaused()) return true;
    ov.value = data;
    syncDrafts(data);
    if (loadError.value) loadError.value = '';
  } catch {
    ok = false;
  }
  if (isPollPaused()) return true;
  try {
    const data = await returnsApi.overview();
    if (isPollPaused()) return true;
    applyReturnsSilent(data);
  } catch {
    ok = false;
  }
  return ok;
}

useAutoRefresh(silentRefresh, { isPaused: isPollPaused });

onMounted(() => {
  void load();
  void loadReturns();
});
onBeforeUnmount(() => {
  if (toastTimer) window.clearTimeout(toastTimer);
});
</script>

<template>
  <PcShell>
    <div v-if="loading" class="qc-pc">
      <div class="card"><div class="empty">正在加载品质待办…</div></div>
    </div>
    <div v-else-if="loadError" class="qc-pc">
      <div class="card">
        <div class="empty">
          {{ loadError }}
          <div style="margin-top: 10px"><button type="button" class="btn sm primary" @click="load()">重试</button></div>
        </div>
      </div>
    </div>
    <div v-else-if="ov" class="qc-pc">
      <div class="page-head qc-pc-head">
        <h2>品质待办</h2>
        <span class="sub">{{ userLine }}</span>
      </div>

      <section class="card">
        <h3>待接收</h3>
        <div class="tablewrap">
          <table style="min-width: 1000px">
            <thead>
              <tr>
                <th>单号</th>
                <th>任务</th>
                <th>员工</th>
                <th>数量</th>
                <th>不良代码</th>
                <th>说明</th>
                <th>状态</th>
                <th>判定</th>
              </tr>
            </thead>
            <tbody>
              <template v-if="todo.length">
                <tr v-for="d in todo" :key="d.no">
                  <td class="num">{{ d.no }}</td>
                  <td class="num">{{ d.task }}</td>
                  <td>{{ d.owner }}</td>
                  <td class="num">{{ d.qty }}</td>
                  <td>{{ d.code }}</td>
                  <td>{{ d.note || '—' }}</td>
                  <td>
                    <span class="pill" :class="qcDefectPillCls(d.status) === 'amber' ? 'p-amber' : 'p-gray'">{{ d.status }}</span>
                    <div class="small muted">等待 {{ d.waitMin }} 分</div>
                  </td>
                  <td style="min-width: 300px">
                    <template v-if="!d.received">
                      <div style="display: flex; gap: 6px; margin-bottom: 6px">
                        <input
                          :id="`qc_${d.no}`"
                          v-model="recvDraft[d.no].qty"
                          type="number"
                          style="width: 82px"
                          :aria-label="`核对数量 ${d.no}`"
                        />
                        <input :id="`qn_${d.no}`" v-model="recvDraft[d.no].note" placeholder="数量不一致说明" />
                      </div>
                      <button class="btn sm primary" :disabled="busy" @click="pcReceive(d)">接收并核对</button>
                    </template>
                    <template v-else>
                      <div class="hint" style="margin: 0 0 6px">
                        已核对 <b>{{ d.checkQty != null ? d.checkQty : d.qty }}</b> 件{{ d.checkNote ? ` · ${d.checkNote}` : '' }}
                      </div>
                      <select :id="`to_${d.no}`" v-model="judgeDraft[d.no].dest" style="margin-bottom: 6px">
                        <option value="">返修去向（判返修必选；判报废默认报废仓）</option>
                        <option v-for="x in QC_REWORK_DESTS" :key="x" :value="x">{{ x }}</option>
                      </select>
                      <input :id="`fs_${d.no}`" v-model="judgeDraft[d.no].fs" placeholder="飞书单号（非必填）" style="margin-bottom: 6px" />
                      <button class="btn sm primary" :disabled="busy" @click="pcJudge(d, 'repair')">判返修</button>
                      <button class="btn sm" :disabled="busy" @click="pcJudge(d, 'scrap')">判报废</button>
                      <button class="btn sm danger" :disabled="busy || d.reportLocked" @click="pcJudge(d, 'return')">退回</button>
                    </template>
                  </td>
                </tr>
              </template>
              <tr v-else>
                <td colspan="8" class="empty">没有待接收的次品单</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card">
        <h3>已判定</h3>
        <div class="tablewrap">
          <table style="min-width: 700px">
            <thead>
              <tr>
                <th>单号</th>
                <th>任务</th>
                <th>数量</th>
                <th>不良代码</th>
                <th>状态</th>
                <th>去向</th>
              </tr>
            </thead>
            <tbody>
              <template v-if="done.length">
                <tr v-for="d in done" :key="d.no">
                  <td class="num">{{ d.no }}</td>
                  <td class="num">{{ d.task }}</td>
                  <td class="num">{{ d.qty }}</td>
                  <td>{{ d.code }}</td>
                  <td>
                    <span class="pill" :class="d.status === '已判返修' ? 'p-purple' : 'p-red'">{{ d.status }}</span>
                  </td>
                  <td>{{ d.to || '—' }}</td>
                </tr>
              </template>
              <tr v-else>
                <td colspan="6" class="empty">还没有已判定的次品</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card">
        <h3>首样件检测记录</h3>
        <div class="grid2">
          <div>
            <div
              class="pc-qc-ws-filter"
              role="radiogroup"
              aria-label="检测车间（单选）"
              style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 0 0 8px"
            >
              <span style="font-size: 12px; font-weight: 650; color: #46544a">检测车间（单选）</span>
              <button
                v-for="w in QC_WS_LIST"
                :key="w"
                type="button"
                class="btn sm"
                :class="{ primary: pcInsWs === w }"
                role="radio"
                :data-qc-ins-ws="w"
                :aria-checked="pcInsWs === w"
                @click="pcSetWs(w)"
              >
                {{ pcInsWs === w ? '✓ ' : '' }}{{ w }}
              </button>
            </div>
            <label for="itask">检测任务（超焊 / 板包）</label>
            <select id="itask" v-model="pcInsTask">
              <option v-if="!wsTasks.length" value="">当前车间筛选下暂无可检任务</option>
              <option v-for="t in wsTasks" :key="t.id" :value="t.id">{{ optText(t) }}</option>
            </select>
            <div id="ipcHint" class="hint" style="margin: 6px 0 0">{{ pcHint }}</div>
            <label for="isample">首样件数（首次首检）</label>
            <input id="isample" v-model="pcSample" type="number" min="1" />
          </div>
          <div>
            <label for="iresult">首样判定</label>
            <select id="iresult" v-model="pcResult">
              <option value="">请选择 合格 / 不合格</option>
              <option value="合格">合格</option>
              <option value="不合格">不合格</option>
            </select>
            <label for="ireason">不良描述 / 原因（不合格必填）</label>
            <input id="ireason" v-model="pcReason" placeholder="如：焊线偏位 / 外观划伤" />
            <label for="idisposal">处置措施（不合格必选）</label>
            <select id="idisposal" v-model="pcDisposal">
              <option value="">请选择处置措施</option>
              <option v-for="x in QC_DISPOSALS" :key="x" :value="x">{{ x }}</option>
            </select>
            <div class="hacts">
              <button class="btn primary" :disabled="busy" @click="pcSubmitInspection">保存首样检记录</button>
            </div>
          </div>
        </div>
        <div style="margin-top: 10px">
          <div class="tablewrap">
            <table style="min-width: 1200px">
              <thead>
                <tr>
                  <th>记录号</th>
                  <th>日期</th>
                  <th>任务</th>
                  <th>车间 · 工序</th>
                  <th>批次</th>
                  <th>首样件数</th>
                  <th>当前状态</th>
                  <th>复检次数</th>
                  <th>判定 / 原因与处置</th>
                  <th>检验人 / 时间</th>
                </tr>
              </thead>
              <tbody>
                <template v-if="pcInspections.length">
                  <tr v-for="i in pcInspections" :key="i.no">
                    <td class="num">{{ i.no }}</td>
                    <td class="num">{{ i.date }}</td>
                    <td class="num">{{ i.task }}</td>
                    <td>{{ i.ws || '—' }} · {{ qcProcLabel(i) }}</td>
                    <td>{{ i.batch || '—' }}</td>
                    <td class="num">{{ i.sampleQty || 1 }}</td>
                    <td>{{ qcInsStatus(i) }}</td>
                    <td class="num">{{ insRechecks(i) }}</td>
                    <td>{{ insDesc(i) }}</td>
                    <td>{{ insLastLine(i) }}</td>
                  </tr>
                </template>
                <tr v-else>
                  <td colspan="10" class="empty">还没有首样件记录</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section class="card rt-card" data-rt="quality-returns">
        <div class="rt-head">
          <h3>退货返工（转序/入库后批量不良）</h3>
          <div v-if="rt" class="rt-stats">
            <span class="pill p-amber">待仓储确认 {{ rt.stats.pendingConfirm }}</span>
            <span class="pill p-blue">待派返工 {{ rt.stats.pendingRework }}</span>
            <span class="pill p-purple">返工待办 {{ rt.stats.reworkTodo }}</span>
            <span class="pill p-green">返工完成 {{ rt.stats.reworkDone }}</span>
          </div>
        </div>
        <div class="hint rt-tip">
          转序 / 入库后发现批量不良：品质在此创建退货单并自动生成“品质异常”，仓储在退货页签确认，班组长在“返工派工”派给员工，员工在 H5 返工；不良品未完工交接的仍走次品登记。
        </div>
        <template v-if="rt">
          <div class="rt-form">
            <div class="rt-f-task">
              <label for="rt_task">退货任务（已完工交接且可退）</label>
              <select id="rt_task" v-model="rtTaskId">
                <option value="">请选择原任务</option>
                <option v-for="t in rt.eligibleTasks" :key="t.id" :value="t.id">{{ rtTaskLabel(t) }}</option>
              </select>
              <div v-if="rtSelLogs.length > 1" class="rt-log-pick">
                <label for="rt_original_log">原完工物流（多条，必选）</label>
                <select id="rt_original_log" v-model="rtOriginalLogId" data-rt="original-log">
                  <option value="">请选择原物流</option>
                  <option v-for="l in rtSelLogs" :key="l.id" :value="l.id">
                    {{ l.no }} · {{ l.qty }} 件 · {{ l.status === 'confirmed' ? '已确认' : '待确认' }} · WMS {{ l.wmsLabel }}
                  </option>
                </select>
              </div>
            </div>
            <div>
              <label for="rt_qty">退货数量</label>
              <input
                id="rt_qty"
                v-model="rtQty"
                type="number"
                min="1"
                step="1"
                :placeholder="rtSelTask ? `最多 ${rtSelectedLog ? rtSelectedLog.qty : rtSelTask.availableQty} 件` : '件数'"
              />
            </div>
            <div>
              <label for="rt_code">不良代码（可选）</label>
              <select id="rt_code" v-model="rtCodeId">
                <option value="">不指定</option>
                <option v-for="c in rt.defectCodes" :key="c.id" :value="c.id">{{ c.code }} {{ c.name }}</option>
              </select>
            </div>
            <div class="rt-f-reason">
              <label for="rt_reason">退货原因（必填）</label>
              <input id="rt_reason" v-model="rtReason" maxlength="200" placeholder="如：装配后发现批量虚焊" />
            </div>
            <div class="rt-f-act">
              <button class="btn primary" :disabled="busy" @click="pcCreateReturn">创建退货单</button>
            </div>
          </div>
          <div v-if="rtSelTask" class="hint rt-sel-hint">
            已选 {{ rtSelTask.taskNo }}（{{ rtSelTask.ws }} · {{ rtSelTask.assigneeName || '—' }}）：完工 {{ rtSelTask.completedQty }} · 已退
            {{ rtSelTask.returnedQty }} · 可退 <b>{{ rtSelTask.availableQty }}</b> 件{{
              rtSelLogs.length > 1 ? ' · 该任务有多条完工物流，请选择原物流，本单数量不得超过所选物流数量' : ''
            }}{{
              rtSelectedLog?.wmsStatus === 'entered' || (rtSelLogs.length <= 1 && rtSelTask.wmsRequired)
                ? ' · 原完工物流已录入 WMS，仓储确认时须登记线下冲减结果与备注'
                : ''
            }}
          </div>
          <div v-if="!rt.eligibleTasks.length" class="empty rt-empty-tasks">暂无可退任务：需要先有完工交接（转序 / 入库）记录</div>
          <div style="margin-top: 10px">
            <div class="tablewrap">
              <table style="min-width: 1140px">
                <thead>
                  <tr>
                    <th>退货单号</th>
                    <th>原任务</th>
                    <th>车间</th>
                    <th>产品</th>
                    <th>数量</th>
                    <th>原因 / 不良代码</th>
                    <th>原物流 / 异常</th>
                    <th>状态</th>
                    <th>返工</th>
                    <th>创建</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-if="rt.returns.length">
                    <tr v-for="r in rt.returns" :key="r.id">
                      <td class="num">{{ r.no }}</td>
                      <td class="num">{{ r.taskNo }}</td>
                      <td>{{ r.ws }}</td>
                      <td>{{ r.product }}</td>
                      <td class="num">{{ r.qty }}</td>
                      <td>{{ r.reason }}<div class="small muted">{{ r.defectCode || '未指定不良代码' }}</div></td>
                      <td>{{ rtOriginLine(r) || '—' }}</td>
                      <td><span class="pill" :class="rtStagePill(r)">{{ rtStage(r) }}</span></td>
                      <td>
                        <template v-if="r.rework">
                          <span class="num">{{ r.rework.no }}</span>
                          <div class="small muted">{{ r.rework.assigneeName }} · {{ r.rework.statusLabel }}</div>
                        </template>
                        <span v-else class="muted">—</span>
                      </td>
                      <td>{{ r.createdBy }}<div class="small muted">{{ r.createdAt }}</div></td>
                      <td>
                        <button
                          v-if="r.canCancel"
                          type="button"
                          class="btn sm"
                          :data-rt-withdraw="r.no"
                          @click="openWithdraw(r)"
                        >撤回</button>
                        <span v-else class="muted">{{ r.status === '已取消' ? '已取消' : '—' }}</span>
                      </td>
                    </tr>
                  </template>
                  <tr v-else>
                    <td colspan="11" class="empty">还没有退货单</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </template>
        <div v-else class="empty">
          退货返工数据加载失败
          <div style="margin-top: 10px"><button type="button" class="btn sm primary" @click="loadReturns()">重试</button></div>
        </div>
      </section>
    </div>
    <div v-if="rtCancelTarget" class="rt-modal-mask" @click.self="closeWithdraw">
      <div class="rt-modal" role="dialog" aria-modal="true" aria-label="撤回避货单" data-rt="withdraw-modal">
        <div class="rt-modal-head">
          <h3>撤回避货单 {{ rtCancelTarget.no }}</h3>
          <button type="button" class="rt-modal-x" aria-label="关闭" @click="closeWithdraw">×</button>
        </div>
        <div class="rt-modal-body">
          <div class="rt-kv"><span>原任务</span><b>{{ rtCancelTarget.taskNo }} · {{ rtCancelTarget.product }}</b></div>
          <div class="rt-kv"><span>数量</span><b>{{ rtCancelTarget.qty }} 件</b></div>
          <div class="rt-kv"><span>品质异常</span><b>{{ rtCancelTarget.exception?.no || '—' }} · {{ rtCancelTarget.exception?.statusLabel || '—' }}</b></div>
          <div class="rt-modal-warn">
            仅待仓储确认的退货单可撤回；撤回后释放占用的可退数量，退货单标记“已取消”。已生成的品质异常保留，由主管确认后关闭。
          </div>
          <label for="rt_withdraw_reason">撤回原因（必填）</label>
          <input
            id="rt_withdraw_reason"
            v-model="rtCancelReason"
            maxlength="200"
            placeholder="如：不良代码选错 / 数量填错"
            data-rt="cancel-reason"
          />
        </div>
        <div class="rt-modal-foot">
          <button type="button" class="btn" :disabled="rtCancelBusy" @click="closeWithdraw">取消</button>
          <button
            type="button"
            class="btn primary"
            :disabled="rtCancelBusy"
            data-rt="cancel-submit"
            @click="submitWithdraw"
          >{{ rtCancelBusy ? '撤回中…' : '确认撤回' }}</button>
        </div>
      </div>
    </div>
    <div v-if="toastMsg" class="qc-pc-toast">{{ toastMsg }}</div>
  </PcShell>
</template>