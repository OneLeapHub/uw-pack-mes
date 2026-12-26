<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useSessionStore } from '@/shared/stores/session';
import { ApiError } from '@/shared/api/http';
import { qualityApi, type DecisionKind, type QualityDefect, type QualityInspection, type QualityOverview, type QualityTask } from '@/shared/api/quality';
import {
  QC_DISPOSALS,
  QC_REWORK_DESTS,
  QC_WS_LIST,
  qcDefectPillCls,
  qcDefectStatusCls,
  qcDefaultBatch,
  qcIconSvg,
  qcInsLast,
  qcInsPillCls,
  qcInsStatus,
  qcMatchQuery,
  qcProcLabel,
  qcTaskMeta,
  qcWaitText,
} from '@/shared/composables/useQuality';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';

const router = useRouter();
const session = useSessionStore();

const ov = ref<QualityOverview | null>(null);
const loading = ref(true);
const loadError = ref('');
const busy = ref(false);

const tab = ref<'todo' | 'inspect'>('todo');
const recTab = ref<'defect' | 'inspection'>('inspection');
const recQuery = ref('');
const searchDraft = ref('');
const recAll = ref(false);
const pinnedNo = ref('');

const sheet = ref<'' | 'defect' | 'inspect'>('');
const targetNo = ref('');
const err = ref('');

// 次品接收 / 判定弹层
const checkQty = ref('');
const checkNote = ref('');
const decision = ref<DecisionKind>('repair');
const dest = ref('');
const fsInput = ref('');

// 首样检测弹层
const insWs = ref<'超焊' | '板包'>('超焊');
const insTask = ref('');
const insSample = ref('1');
const insResult = ref<'' | 'ok' | 'ng'>('');
const insReason = ref('');
const insDisposal = ref('');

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
function icon(kind: string): string {
  return qcIconSvg(kind);
}

const uname = computed(() => session.user?.name ?? '品质员');
const avatar = computed(() => uname.value.slice(0, 1) || '品');
const dateText = computed(() => ov.value?.date ?? '');

const defects = computed(() => ov.value?.defects ?? []);
const pending = computed(() => defects.value.filter((d) => d.status === '待品质接收'));
const pendingUnrec = computed(() =>
  pending.value
    .filter((d) => !d.received)
    .slice()
    .sort((a, b) => b.waitMin - a.waitMin),
);
const pendingRec = computed(() =>
  pending.value
    .filter((d) => d.received)
    .slice()
    .sort((a, b) => String(a.receivedAt || '').localeCompare(String(b.receivedAt || ''))),
);
const defectRecords = computed(() => defects.value.filter((d) => ['已判返修', '已判报废', '已退回'].includes(d.status)));

const inspections = computed(() => {
  const list = (ov.value?.inspections ?? []).slice();
  if (!pinnedNo.value) return list;
  const idx = list.findIndex((i) => i.no === pinnedNo.value);
  if (idx <= 0) return list;
  return [list[idx], ...list.slice(0, idx), ...list.slice(idx + 1)];
});
const openRecheckCount = computed(() => inspections.value.filter((i) => qcInsStatus(i) === '待复检').length);
const todayInspections = computed(() => inspections.value.filter((i) => i.date === ov.value?.date));
const todayPassed = computed(() => todayInspections.value.filter((i) => qcInsStatus(i) !== '待复检').length);

const taskMap = computed(() => new Map((ov.value?.tasks ?? []).map((t) => [t.id, t])));
const inspectTasks = computed(() =>
  (ov.value?.tasks ?? []).filter((t) => QC_WS_LIST.includes(t.ws) && !['已撤回', '已取消'].includes(t.status)),
);
const wsTasks = computed(() => inspectTasks.value.filter((t) => t.ws === insWs.value));

function taskOf(id: string): QualityTask | undefined {
  return taskMap.value.get(id);
}
function defectMeta(d: QualityDefect): string {
  return qcTaskMeta(d);
}
function insRechecks(i: QualityInspection): number {
  return Math.max(0, (i.attempts ?? []).length - 1);
}
function insLast(i: QualityInspection) {
  return qcInsLast(i) ?? { result: '', reason: '', disposal: '', by: '', at: '' };
}
function insTag(a: { kind?: string; round?: number }, idx: number): string {
  return `${a.kind || (idx === 0 ? '首检' : '复检')} 第${a.round || idx + 1}次`;
}
function checkQtyOf(d: QualityDefect): number {
  return d.checkQty != null ? d.checkQty : d.qty;
}

const filteredRecords = computed(() => {
  const q = recQuery.value.trim();
  if (recTab.value === 'inspection') {
    const all = inspections.value;
    if (!q) return all;
    return all.filter((i) => {
      const attempts = (i.attempts ?? []).map((a) => [a.kind, a.result, a.reason, a.disposal, a.by].join(' ')).join(' ');
      const t = taskOf(i.task);
      return qcMatchQuery(
        [i.no, i.task, i.product, i.process, i.smallProc || '', i.batch, i.inspector, i.note, i.date, i.ws, qcInsStatus(i), attempts, t?.ws, t?.order],
        q,
      );
    });
  }
  const all = defectRecords.value;
  if (!q) return all;
  return all.filter((d) => {
    const t = taskOf(d.task);
    return qcMatchQuery(
      [d.no, d.task, d.owner, d.qty, d.code, d.note, d.status, d.to, d.fs, d.date, d.product, t?.product, t?.order],
      q,
    );
  });
});
const totalRecords = computed(() => filteredRecords.value.length);
const shownRecords = computed(() => {
  if (recQuery.value.trim() || recAll.value) return filteredRecords.value;
  return filteredRecords.value.slice(0, 6);
});
const canMore = computed(() => !recQuery.value.trim() && totalRecords.value > 6);
const shownInspections = computed<QualityInspection[]>(() =>
  recTab.value === 'inspection' ? (shownRecords.value as QualityInspection[]) : [],
);
const shownDefects = computed<QualityDefect[]>(() =>
  recTab.value === 'defect' ? (shownRecords.value as QualityDefect[]) : [],
);

function setTab(t: 'todo' | 'inspect'): void {
  tab.value = t;
  sheet.value = '';
  targetNo.value = '';
  err.value = '';
}
function setRecTab(k: 'defect' | 'inspection'): void {
  recTab.value = k;
  recQuery.value = '';
  searchDraft.value = '';
  recAll.value = false;
}
function applySearch(): void {
  recQuery.value = searchDraft.value.trim();
  recAll.value = false;
}
function clearSearch(): void {
  recQuery.value = '';
  searchDraft.value = '';
  recAll.value = false;
}
function toggleRecAll(): void {
  recAll.value = !recAll.value;
}
function showDefectRecords(): void {
  tab.value = 'inspect';
  recTab.value = 'defect';
  recQuery.value = '';
  searchDraft.value = '';
  recAll.value = false;
  sheet.value = '';
  err.value = '';
}

// ---------- 次品弹层 ----------
const target = computed<QualityDefect | undefined>(() => defects.value.find((d) => d.no === targetNo.value));
const isJudgeSheet = computed(() => sheet.value === 'defect' && !!target.value && target.value.received);
const sheetTitle = computed(() => {
  if (sheet.value === 'inspect') return sheetInspectTitle.value;
  if (!target.value) return '';
  return `${target.value.received ? '判定处置' : '接收核对'} ${target.value.no}`;
});
const sheetSub = computed(() => {
  if (sheet.value === 'inspect') return sheetInspectSub.value;
  if (!target.value) return '';
  return target.value.received ? '第 2 步 / 共 2 步' : '第 1 步 / 共 2 步';
});

const qtyNum = computed(() => Number(checkQty.value));
const qtyInvalid = computed(() => !Number.isInteger(qtyNum.value) || qtyNum.value <= 0);
const mismatch = computed(() => !qtyInvalid.value && !!target.value && qtyNum.value !== target.value.qty);
const mismatchHint = computed(() =>
  qtyInvalid.value ? '请输入大于 0 的整数' : mismatch.value ? '与员工上报数量不一致，需在下方填写说明' : '与员工上报数量一致',
);
const judgeLocked = computed(() => !!target.value?.reportLocked);
const judgeCheckQty = computed(() => (target.value ? checkQtyOf(target.value) : 0));
const judgeDiff = computed(() => !!target.value && target.value.checkQty != null && target.value.checkQty !== target.value.qty);

function openDefect(no: string): void {
  const d = defects.value.find((x) => x.no === no);
  if (!d || d.status !== '待品质接收') {
    toast('该单已处理或不存在');
    return;
  }
  sheet.value = 'defect';
  targetNo.value = no;
  err.value = '';
  if (!d.received) {
    checkQty.value = String(d.qty);
    checkNote.value = '';
  } else {
    checkQty.value = String(d.checkQty != null ? d.checkQty : d.qty);
    checkNote.value = d.checkNote || '';
  }
  decision.value = 'repair';
  dest.value = '';
  fsInput.value = '';
}
function closeSheet(): void {
  sheet.value = '';
  targetNo.value = '';
  err.value = '';
}
function stepQty(delta: number): void {
  const d = target.value;
  let n = Number(checkQty.value);
  if (!Number.isFinite(n)) n = d ? d.qty : 1;
  n = Math.max(1, Math.min(999999, n + delta));
  checkQty.value = String(n);
  err.value = '';
}
function pickDecision(kind: DecisionKind): void {
  if (!['repair', 'scrap', 'return'].includes(kind)) return;
  if (kind === 'return' && judgeLocked.value) {
    err.value = '关联报工单已复核封存，不能直接退回作废；请改判返修或报废';
    toast(err.value);
    return;
  }
  decision.value = kind;
  dest.value = kind === 'scrap' ? '报废仓' : '';
  err.value = '';
}

async function submitReceive(): Promise<void> {
  if (busy.value || !target.value) return;
  const d = target.value;
  const q = Number(checkQty.value);
  const note = checkNote.value.trim();
  let e = '';
  if (!Number.isInteger(q) || q <= 0) e = '核对数量必须为大于 0 的整数';
  else if (q !== d.qty && !note) e = '核对数量与员工上报不一致，必须填写说明';
  if (e) {
    err.value = e;
    toast(e);
    return;
  }
  busy.value = true;
  try {
    const res = await qualityApi.receiveDefect(d.no, { checkQty: q, checkNote: note });
    ov.value = res;
    checkQty.value = String(q);
    checkNote.value = note;
    decision.value = 'repair';
    dest.value = '';
    fsInput.value = '';
    err.value = '';
    toast(`${d.no} 已接收核对，继续选择判定`);
  } catch (e2) {
    const m = errMsg(e2);
    err.value = m;
    toast(m);
  } finally {
    busy.value = false;
  }
}

async function submitJudge(): Promise<void> {
  if (busy.value || !target.value) return;
  const d = target.value;
  const dec = decision.value || 'repair';
  const rawDest = dest.value || '';
  const toVal = dec === 'scrap' ? '报废仓' : rawDest;
  const fsVal = fsInput.value.trim();
  let e = '';
  if (dec === 'return' && judgeLocked.value) e = '关联报工单已复核封存，不能直接退回作废；请改判返修或报废';
  else if (dec === 'repair' && !toVal) e = '判返修必须选择去向';
  if (e) {
    err.value = e;
    toast(e);
    return;
  }
  const qcQty = checkQtyOf(d);
  const qcDelta = qcQty - d.qty;
  busy.value = true;
  try {
    const res = await qualityApi.judgeDefect(d.no, { decision: dec, dest: toVal, fs: fsVal });
    ov.value = res;
    closeSheet();
    const diffNote =
      qcQty !== d.qty
        ? `（按核对 ${qcQty} 件，品质核定较上报${qcDelta > 0 ? `多 ${qcDelta}` : `少 ${Math.abs(qcDelta)}`} 件并同步调整合格数）`
        : '';
    const msg =
      dec === 'repair'
        ? `${d.no} 已判返修${diffNote}，返修在飞书闭环`
        : dec === 'scrap'
          ? `${d.no} 已判报废${diffNote}，默认入报废仓并留痕单号，从合格数与在制中扣除`
          : `${d.no} 已退回并作废，暂扣 ${d.qty} 件待重报，未重报前不增加可入库量`;
    toast(msg);
  } catch (e2) {
    const m = errMsg(e2);
    err.value = m;
    toast(m);
  } finally {
    busy.value = false;
  }
}
// ---------- 首样检测弹层 ----------
const curTask = computed<QualityTask | undefined>(() => {
  const list = wsTasks.value;
  return list.find((x) => x.id === insTask.value) ?? list[0];
});
const curState = computed(() => {
  const t = curTask.value;
  if (!t) return { batch: '', existing: null as QualityInspection | null, status: '未首检', recheck: false, done: false, nextRound: 1 };
  const batch = qcDefaultBatch(t, dateText.value);
  const existing = inspections.value.find((i) => i.task === t.id && (i.batch || '') === batch) ?? null;
  const status = existing ? qcInsStatus(existing) : '未首检';
  return {
    batch,
    existing,
    status,
    recheck: status === '待复检',
    done: status === '首检合格' || status === '复检合格',
    nextRound: existing ? (existing.attempts ?? []).length + 1 : 1,
  };
});
const curLast = computed(() => (curState.value.existing ? qcInsLast(curState.value.existing) : null));
const sheetInspectTitle = computed(() => (curState.value.recheck ? '首样复检' : '新建首样件检测'));
const sheetInspectSub = computed(() => {
  const t = curTask.value;
  if (!t) return '';
  return `任务 ${t.id} · ${t.ws} · ${qcProcLabel(t)} · ${t.product}${curState.value.recheck ? ` · 第 ${curState.value.nextRound} 次复检` : ''}`;
});

function openInspect(): void {
  const all = inspectTasks.value;
  if (!all.length) {
    toast('暂无可检的超焊 / 板包任务');
    return;
  }
  sheet.value = 'inspect';
  targetNo.value = '';
  err.value = '';
  insWs.value = all[0].ws === '板包' ? '板包' : '超焊';
  const first = all.find((t) => t.ws === insWs.value) ?? all[0];
  insTask.value = first.id;
  insSample.value = '1';
  insResult.value = '';
  insReason.value = '';
  insDisposal.value = '';
}
function openRecheck(no: string): void {
  const i = inspections.value.find((x) => x.no === no);
  if (!i) {
    toast('首样记录不存在');
    return;
  }
  if (qcInsStatus(i) !== '待复检') {
    toast('该记录已合格关闭，无需复检');
    return;
  }
  insTask.value = i.task;
  insWs.value = i.ws === '板包' ? '板包' : '超焊';
  insSample.value = '1';
  insResult.value = '';
  insReason.value = '';
  insDisposal.value = '';
  err.value = '';
  sheet.value = 'inspect';
  targetNo.value = '';
  tab.value = 'inspect';
}
function setInsWs(ws: '超焊' | '板包'): void {
  if (!QC_WS_LIST.includes(ws) || insWs.value === ws) return;
  insWs.value = ws;
  const list = inspectTasks.value.filter((t) => t.ws === ws);
  if (list.length && !list.some((t) => t.id === insTask.value)) {
    insTask.value = list[0].id;
    insSample.value = '1';
    insResult.value = '';
    insReason.value = '';
    insDisposal.value = '';
  }
  err.value = '';
}
function onInsWsClick(ws: string): void {
  if (ws === '超焊' || ws === '板包') setInsWs(ws);
}
function onTaskSelect(e: Event): void {
  const next = String((e.target as HTMLSelectElement).value || '');
  if (next !== insTask.value) {
    insTask.value = next;
    insSample.value = '1';
    insResult.value = '';
    insReason.value = '';
    insDisposal.value = '';
  }
  err.value = '';
}
function pickInsResult(v: 'ok' | 'ng'): void {
  insResult.value = v;
  if (v === 'ok') {
    insReason.value = '';
    insDisposal.value = '';
  }
  err.value = '';
}
function optText(x: QualityTask): string {
  const batch = qcDefaultBatch(x, dateText.value);
  const existing = inspections.value.find((i) => i.task === x.id && (i.batch || '') === batch);
  const st = existing ? qcInsStatus(existing) : '未首检';
  return `${x.id} · ${x.ws} · ${qcProcLabel(x)} · ${st}`;
}
async function submitInspection(): Promise<void> {
  if (busy.value) return;
  const t = curTask.value;
  const st = curState.value;
  const existing = st.existing;
  const rawSample = String(insSample.value ?? '').trim();
  const sample = rawSample === '' ? NaN : Number(rawSample);
  const reason = insReason.value.trim();
  const disposal = insDisposal.value.trim();
  let e = '';
  if (!t) e = '请选择检测任务';
  else if (!QC_WS_LIST.includes(t.ws)) e = '首样件检测仅支持超焊/板包任务';
  else if (['已撤回', '已取消'].includes(t.status)) e = '已撤回/已取消任务不能登记首样件检测';
  else if (st.done && existing) e = `该任务今日已首检合格（${existing.no}），无需重复登记`;
  else if (!insResult.value) e = '请选择首样判定结果（合格 / 不合格）';
  else if (!st.recheck && (!Number.isInteger(sample) || sample <= 0)) e = '首样件数必须为大于 0 的整数';
  else if (insResult.value === 'ng' && !reason) e = '判定不合格必须填写不良描述 / 原因';
  else if (insResult.value === 'ng' && !disposal) e = '判定不合格必须选择处置措施';
  if (e) {
    err.value = e;
    toast(e);
    return;
  }
  busy.value = true;
  try {
    const res = await qualityApi.createInspection({
      task: t!.id,
      sampleQty: st.recheck ? existing?.sampleQty ?? 1 : sample,
      result: insResult.value,
      reason,
      disposal,
    });
    ov.value = res;
    const last = res.lastInspection;
    if (last && !last.recheck) pinnedNo.value = last.no;
    sheet.value = '';
    targetNo.value = '';
    err.value = '';
    insTask.value = '';
    insSample.value = '1';
    insResult.value = '';
    insReason.value = '';
    insDisposal.value = '';
    tab.value = 'inspect';
    recTab.value = 'inspection';
    recQuery.value = '';
    searchDraft.value = '';
    recAll.value = false;
    const no = last?.no ?? '';
    const recheck = !!last?.recheck;
    const round = last?.round ?? 1;
    const result = last?.result ?? 'qualified';
    if (result === 'qualified') {
      toast(
        `${recheck ? '首样复检 ' : '首样件检测 '}${no} 已保存：${
          recheck ? `复检合格（第 ${round} 次），待复检已关闭` : '首检合格'
        }`,
      );
    } else {
      toast(`${recheck ? '首样复检 ' : '首样件检测 '}${no} 已保存：不合格，转待复检（${disposal}）`);
    }
  } catch (e2) {
    const m = errMsg(e2);
    err.value = m;
    toast(m);
  } finally {
    busy.value = false;
  }
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    ov.value = await qualityApi.overview();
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

function isPollPaused(): boolean {
  return loading.value || busy.value || !!sheet.value;
}

async function silentRefresh(): Promise<boolean> {
  if (isPollPaused()) return true;
  try {
    const data = await qualityApi.overview();
    if (isPollPaused()) return true;
    ov.value = data;
    if (loadError.value) loadError.value = '';
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await router.replace('/h5/login');
    }
    return false;
  }
}

useAutoRefresh(silentRefresh, { isPaused: isPollPaused });

onMounted(() => {
  void load();
});
onBeforeUnmount(() => {
  if (toastTimer) window.clearTimeout(toastTimer);
});
</script>

<template>
  <div class="h5-stage quality-h5 app-shell">
    <div class="h5">
      <div class="h5-in" :class="{ 'sheet-open': !!sheet }">
        <div class="w-topbar">
          <div class="w-top-id">
            <div class="w-avatar">{{ avatar }}</div>
            <div>
              <div class="w-user">{{ uname }}</div>
              <div class="w-meta">品质员 · 超焊 / 板包 · {{ dateText }}</div>
            </div>
          </div>
        </div>

        <div v-if="loading" class="w-body">
          <div class="w-state-box">正在加载品质工作台…</div>
        </div>
        <div v-else-if="loadError" class="w-body">
          <div class="w-state-box">
            {{ loadError }}
            <button type="button" class="w-btn sm outline-primary" @click="load()">重试</button>
          </div>
        </div>
        <div v-else-if="ov" class="w-body">
          <!-- 待判页 -->
          <div v-if="tab === 'todo'" class="qc-page">
            <div class="qc-head">
              <div><div class="w-page-title">待判次品</div></div>
              <span class="qc-date-tag">业务日 {{ ov.date }}</span>
            </div>
            <div class="qc-stat-row">
              <div class="qc-stat amber"><div class="k">待接收</div><div class="v">{{ pendingUnrec.length }}</div></div>
              <div class="qc-stat blue"><div class="k">待判定</div><div class="v">{{ pendingRec.length }}</div></div>
              <div class="qc-stat" :class="openRecheckCount > 0 ? 'red' : 'green'"><div class="k">待复检</div><div class="v">{{ openRecheckCount }}</div></div>
            </div>

            <template v-if="!pending.length">
              <div class="qc-card">
                <div class="qc-empty">
                  <div class="qc-empty-ico" v-html="icon('empty')"></div>
                  <b>待判队列已清空</b>
                  <span>员工提交次品单后会在这里等待核对与判定</span>
                  <button type="button" class="w-btn sm outline-primary" @click="showDefectRecords">查看判定记录</button>
                </div>
              </div>
            </template>
            <template v-else>
              <template v-if="pendingUnrec.length">
                <div class="qc-sec-head">
                  <span class="qc-sec-title">待接收核对</span>
                  <span class="qc-sec-count">{{ pendingUnrec.length }} 单</span>
                </div>
                <article
                  v-for="d in pendingUnrec"
                  :key="d.no"
                  class="qc-card pending"
                  :data-qc-card="d.no"
                  data-qc-stage="receive"
                >
                  <div class="qc-card-top">
                    <span class="qc-no">{{ d.no }}</span>
                    <span class="qc-top-right">
                      <span class="qc-wait">等待 {{ qcWaitText(d.waitMin) }}</span>
                      <span class="w-pill pending">待接收</span>
                    </span>
                  </div>
                  <div class="qc-main">
                    <div class="qc-qty"><b>{{ d.qty }}</b><span>件</span></div>
                    <div class="qc-prod">
                      {{ d.product }}
                      <div class="qc-sub">任务 {{ d.task }} · {{ defectMeta(d) }} · 上报 {{ d.owner }}</div>
                    </div>
                  </div>
                  <div class="qc-code-row">
                    <span class="qc-code-pill">{{ d.code || '未分类' }}</span>
                    <span class="qc-note-text">{{ d.note || '无补充说明' }}</span>
                  </div>
                  <div class="qc-card-foot">
                    <span class="qc-time">{{ d.createdAt || '—' }} 提交 · 等待品质核对</span>
                    <button type="button" class="w-btn primary" data-qc-action="receive" @click="openDefect(d.no)">接收核对</button>
                  </div>
                </article>
              </template>

              <template v-if="pendingRec.length">
                <div class="qc-sec-head">
                  <span class="qc-sec-title">待判定处置</span>
                  <span class="qc-sec-count">{{ pendingRec.length }} 单</span>
                </div>
                <article
                  v-for="d in pendingRec"
                  :key="d.no"
                  class="qc-card ready"
                  :data-qc-card="d.no"
                  data-qc-stage="judge"
                >
                  <div class="qc-card-top">
                    <span class="qc-no">{{ d.no }}</span>
                    <span class="qc-top-right">
                      <span class="qc-wait done">已核对 {{ checkQtyOf(d) }} 件</span>
                      <span class="w-pill report">待判定</span>
                    </span>
                  </div>
                  <div class="qc-main">
                    <div class="qc-qty"><b>{{ d.qty }}</b><span>件</span></div>
                    <div class="qc-prod">
                      {{ d.product }}
                      <div class="qc-sub">任务 {{ d.task }} · {{ defectMeta(d) }} · 上报 {{ d.owner }}</div>
                    </div>
                  </div>
                  <div class="qc-code-row">
                    <span class="qc-code-pill">{{ d.code || '未分类' }}</span>
                    <span class="qc-note-text">{{ d.note || '无补充说明' }}</span>
                  </div>
                  <div class="qc-check-line" :class="{ warn: d.checkQty != null && d.checkQty !== d.qty }">
                    <span>品质核对 <b>{{ checkQtyOf(d) }}</b> 件 · 上报 <b>{{ d.qty }}</b> 件</span>
                    <em v-if="d.checkQty != null && d.checkQty !== d.qty">
                      差 {{ checkQtyOf(d) - d.qty > 0 ? '+' : '' }}{{ checkQtyOf(d) - d.qty }} 件
                    </em>
                    <span v-else>数量一致</span>
                  </div>
                  <div v-if="d.checkNote" class="qc-diff"><b>核对差异说明</b>{{ d.checkNote }}</div>
                  <div class="qc-card-foot">
                    <span class="qc-time">
                      {{ d.createdAt || '—' }} 提交 · {{ d.receivedBy || '品质' }} {{ d.receivedAt || '' }} 已核对
                    </span>
                    <button type="button" class="w-btn primary" data-qc-action="judge" @click="openDefect(d.no)">判定处置</button>
                  </div>
                </article>
              </template>
            </template>
          </div>

          <!-- 首样检测页（含品质记录） -->
          <div v-else class="qc-page">
            <div class="qc-head">
              <div>
                <div class="w-page-title">首样件检测</div>
                <div class="w-page-sub">超焊 / 板包首样判定与复检；下方为品质记录</div>
              </div>
              <span class="qc-date-tag">业务日 {{ ov.date }}</span>
            </div>
            <div class="qc-stat-row">
              <div class="qc-stat green"><div class="k">今日首检</div><div class="v">{{ todayInspections.length }}</div></div>
              <div class="qc-stat blue"><div class="k">今日合格</div><div class="v">{{ todayPassed }}</div></div>
              <div class="qc-stat" :class="openRecheckCount > 0 ? 'red' : ''"><div class="k">待复检</div><div class="v">{{ openRecheckCount }}</div></div>
            </div>

            <section class="qc-hero">
              <div class="qc-hero-top">
                <div class="qc-hero-ico" v-html="icon('inspect')"></div>
                <div class="qc-hero-main">
                  <b>新建首样件检测记录</b>
                  <span>整体判定合格 / 不合格 + 不良描述；不合格转待复检，重送首样复检合格关闭</span>
                </div>
              </div>
              <button type="button" class="w-btn primary" data-qc-open-inspect @click="openInspect">登记首样检测</button>
            </section>

            <div class="qc-sec-head qc-records-head">
              <span class="qc-sec-title">品质记录</span>
              <span class="qc-sec-count">次品判定 / 首样记录</span>
            </div>

            <div class="qc-records-block" data-qc-records>
              <div class="qc-seg">
                <button type="button" :class="{ on: recTab === 'defect' }" data-qc-rec-tab="defect" @click="setRecTab('defect')">
                  次品判定 <b>{{ defectRecords.length }}</b>
                </button>
                <button type="button" :class="{ on: recTab === 'inspection' }" data-qc-rec-tab="inspection" @click="setRecTab('inspection')">
                  首样记录 <b>{{ inspections.length }}</b>
                </button>
              </div>
              <form class="qc-search" @submit.prevent="applySearch">
                <span class="qc-search-ico" v-html="icon('search')"></span>
                <input
                  id="qcSearch"
                  v-model="searchDraft"
                  :placeholder="recTab === 'inspection' ? '搜索单号 / 任务 / 批次 / 状态 / 不良描述' : '搜索单号 / 任务 / 员工 / 代码 / 状态'"
                />
                <button type="submit">搜索</button>
                <button v-if="recQuery" type="button" class="qc-search-clear" @click="clearSearch">清除</button>
              </form>
              <div class="qc-count">
                共 <b>{{ totalRecords }}</b> 条
                <template v-if="recQuery"> · 当前显示 <b>{{ shownRecords.length }}</b> 条</template>
              </div>

              <template v-if="recTab === 'inspection'">
                <template v-if="shownInspections.length">
                  <article
                    v-for="i in shownInspections"
                    :key="i.no"
                    class="qc-card ins"
                    :class="{ ng: qcInsStatus(i) === '待复检' }"
                    :data-qc-ins="i.no"
                    :data-qc-ins-status="qcInsStatus(i)"
                  >
                    <div class="qc-card-top">
                      <span class="qc-no">{{ i.no }}</span>
                      <span class="qc-top-right">
                        <span class="w-pill" :class="qcInsPillCls(i)">{{ qcInsStatus(i) }}</span>
                      </span>
                    </div>
                    <div class="qc-prod" style="margin-top: 8px">
                      {{ i.product }}
                      <div class="qc-sub">{{ i.ws }} · 任务 {{ i.task }} · {{ qcProcLabel(i) }} · 批次 {{ i.batch || '—' }}</div>
                    </div>
                    <div class="qc-metrics">
                      <div class="qc-metric"><b>{{ i.sampleQty || 1 }}</b><span>首样件数</span></div>
                      <div class="qc-metric" :class="insLast(i).result === '合格' ? 'ok' : 'bad'">
                        <b>{{ insLast(i).result || '—' }}</b><span>最近判定</span>
                      </div>
                      <div class="qc-metric"><b>{{ insRechecks(i) }}</b><span>复检次数</span></div>
                    </div>
                    <div v-if="(i.attempts || []).length" class="qc-ins-log">
                      <template v-for="(a, idx) in i.attempts" :key="idx">
                        <div v-if="a.result === '合格'"><b>{{ insTag(a, idx) }} 合格</b> · {{ a.by || '—' }} {{ a.at || '' }}</div>
                        <div v-else class="ng">
                          <b>{{ insTag(a, idx) }} 不合格</b> · {{ a.reason || '—' }} · 处置：{{ a.disposal || '—' }}
                          <span>{{ a.by || '—' }} {{ a.at || '' }}</span>
                        </div>
                      </template>
                    </div>
                    <div class="qc-card-foot">
                      <span class="qc-time">
                        {{ i.inspector || '—' }} · {{ i.date || '—' }}{{ i.createdAt ? ` ${i.createdAt}` : '' }}
                      </span>
                      <button
                        v-if="qcInsStatus(i) === '待复检'"
                        type="button"
                        class="w-btn primary"
                        :data-qc-recheck="i.no"
                        @click="openRecheck(i.no)"
                      >
                        复检登记
                      </button>
                    </div>
                  </article>
                </template>
                <div v-else class="qc-card">
                  <div class="qc-empty">
                    <div class="qc-empty-ico" v-html="icon('empty')"></div>
                    <b>{{ recQuery ? '没有匹配的首样记录' : '还没有首样件检测记录' }}</b>
                    <span>{{ recQuery ? '换个单号 / 任务 / 批次 / 状态 / 不良描述关键词试试' : '点上方“登记首样检测”登记首条记录' }}</span>
                    <button v-if="recQuery" type="button" class="w-btn sm outline-primary" @click="clearSearch">清除搜索</button>
                    <button v-else type="button" class="w-btn sm outline-primary" @click="openInspect">登记首样检测</button>
                  </div>
                </div>
              </template>

              <template v-else>
                <template v-if="shownDefects.length">
                  <article
                    v-for="d in shownDefects"
                    :key="d.no"
                    class="qc-card"
                    :class="qcDefectStatusCls(d.status)"
                    :data-qc-rec-defect="d.no"
                  >
                    <div class="qc-card-top">
                      <span class="qc-no">{{ d.no }}</span>
                      <span class="qc-top-right">
                        <span class="qc-status-pill" :class="qcDefectPillCls(d.status)">{{ d.status }}</span>
                      </span>
                    </div>
                    <div class="qc-prod" style="margin-top: 8px">
                      {{ d.product }}
                      <div class="qc-sub">任务 {{ d.task }} · {{ defectMeta(d) }} · 上报 {{ d.owner }}</div>
                    </div>
                    <div class="qc-code-row">
                      <span class="qc-code-pill">{{ d.code || '未分类' }}</span>
                      <span class="qc-note-text">{{ d.note || '无补充说明' }}</span>
                    </div>
                    <div class="qc-meta-line">
                      <template v-if="d.received && d.checkQty != null">
                        核对 <b>{{ d.checkQty }}</b> 件 / 上报 <b>{{ d.qty }}</b> 件{{ d.checkQty !== d.qty ? '（差异已说明）' : '（一致）' }}
                      </template>
                      <template v-else>上报 <b>{{ d.qty }}</b> 件</template>
                    </div>
                    <div v-if="d.status === '已退回'" class="qc-meta-line">处理：<b>退回并作废</b> · 任务次品数已回退</div>
                    <div v-else class="qc-meta-line">
                      去向：<b>{{ d.to || '—' }}</b><template v-if="d.fs"> · 飞书单 <b>{{ d.fs }}</b></template>
                    </div>
                    <div v-if="d.judgeBy || d.judgeAt" class="qc-card-foot">
                      <span class="qc-time">{{ d.judgeBy || '品质' }}{{ d.judgeAt ? ` ${d.judgeAt}` : '' }} 判定</span>
                    </div>
                  </article>
                </template>
                <div v-else class="qc-card">
                  <div class="qc-empty">
                    <div class="qc-empty-ico" v-html="icon('empty')"></div>
                    <b>{{ recQuery ? '没有匹配的判定记录' : '还没有已判定次品' }}</b>
                    <span>{{ recQuery ? '换个单号 / 任务 / 员工 / 代码 / 状态关键词试试' : '完成次品核对与判定后会自动留痕在这里' }}</span>
                    <button v-if="recQuery" type="button" class="w-btn sm outline-primary" @click="clearSearch">清除搜索</button>
                    <button v-else type="button" class="w-btn sm outline-primary" @click="setTab('todo')">去待判</button>
                  </div>
                </div>
              </template>

              <button v-if="canMore" type="button" class="qc-more" data-qc-rec-all @click="toggleRecAll">
                {{ recAll ? '收起，只看前 6 条' : `展开全部 ${totalRecords} 条` }}
              </button>
            </div>
          </div>
        </div>

        <nav class="h5-nav two" aria-label="品质底部导航">
          <button type="button" :class="{ on: tab === 'todo' }" data-qc-tab="todo" @click="setTab('todo')">
            <span class="ico" v-html="icon('todo')"></span>待判
            <span v-if="pending.length > 0" class="l-nav-badge">{{ pending.length }}</span>
          </button>
          <button type="button" :class="{ on: tab === 'inspect' }" data-qc-tab="inspect" @click="setTab('inspect')">
            <span class="ico" v-html="icon('inspect')"></span>首样检测
          </button>
        </nav>

        <!-- 次品接收 / 判定弹层 -->
        <div
          v-if="sheet === 'defect' && target"
          class="qc-sheet-mask w-sheet-mask"
          @click.self="closeSheet"
        >
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
              <div class="w-sheet-title">{{ sheetTitle }}</div>
              <div class="w-sheet-sub">{{ sheetSub }}</div>
            </div>

            <!-- 第 1 步：接收核对 -->
            <template v-if="!isJudgeSheet">
              <div class="w-sheet-body">
                <div class="qc-steps">
                  <div class="qc-step on"><span>1</span>核对接收</div>
                  <div class="qc-step-line"></div>
                  <div class="qc-step"><span>2</span>判定处置</div>
                </div>
                <div class="qc-sheet-summary">
                  <div class="qc-card-top">
                    <span class="qc-no">{{ target.no }}</span>
                    <span class="qc-top-right"><span class="w-pill pending">次品单</span></span>
                  </div>
                  <div class="qc-main">
                    <div class="qc-qty"><b>{{ target.qty }}</b><span>件</span></div>
                    <div class="qc-prod">
                      {{ target.product }}
                      <div class="qc-sub">任务 {{ target.task }} · {{ defectMeta(target) }}</div>
                    </div>
                  </div>
                  <div class="qc-code-row">
                    <span class="qc-code-pill">{{ target.code || '未分类' }}</span>
                    <span class="qc-note-text">{{ target.note || '无补充说明' }}</span>
                  </div>
                  <div class="qc-meta-line">上报人 <b>{{ target.owner }}</b> · {{ target.createdAt || '—' }} 提交</div>
                </div>
                <div class="w-form-error" :class="{ on: !!err }" role="alert">{{ err }}</div>
                <div class="qc-form-card">
                  <div class="w-field-col" style="margin-top: 0">
                    <label for="qcQty">核对数量（件）</label>
                    <div class="qc-qty-row">
                      <div class="qc-stepper">
                        <button type="button" data-qc-step="-1" aria-label="减少" @click="stepQty(-1)">−</button>
                        <input
                          id="qcQty"
                          v-model="checkQty"
                          class="qc-num-input"
                          type="number"
                          inputmode="numeric"
                          min="1"
                          @input="err = ''"
                        />
                        <button type="button" data-qc-step="1" aria-label="增加" @click="stepQty(1)">+</button>
                      </div>
                      <span class="qc-qty-unit">员工上报 {{ target.qty }} 件</span>
                    </div>
                    <div id="qcMismatch" class="qc-mismatch" :class="{ warn: mismatch }">{{ mismatchHint }}</div>
                  </div>
                </div>
                <div class="qc-form-card">
                  <div class="w-field-col" style="margin-top: 0">
                    <label id="qcNoteLabel" for="qcNote">数量差异说明{{ mismatch ? '（必填）' : '（选填）' }}</label>
                    <textarea
                      id="qcNote"
                      v-model="checkNote"
                      maxlength="200"
                      placeholder="核对数量与员工上报不一致时必填，说明差异原因"
                      @input="err = ''"
                    ></textarea>
                  </div>
                </div>
              </div>
              <div class="w-sheet-foot">
                <button type="button" class="w-btn" @click="closeSheet">取消</button>
                <button type="button" class="w-btn primary" data-qc-receive :disabled="busy" @click="submitReceive">接收并核对</button>
              </div>
            </template>

            <!-- 第 2 步：判定处置 -->
            <template v-else>
              <div class="w-sheet-body">
                <div class="qc-steps">
                  <div class="qc-step done"><span>✓</span>核对接收</div>
                  <div class="qc-step-line"></div>
                  <div class="qc-step on"><span>2</span>判定处置</div>
                </div>
                <div class="qc-sheet-summary">
                  <div class="qc-card-top">
                    <span class="qc-no">{{ target.no }}</span>
                    <span class="qc-top-right"><span class="w-pill pending">次品单</span></span>
                  </div>
                  <div class="qc-main">
                    <div class="qc-qty"><b>{{ target.qty }}</b><span>件</span></div>
                    <div class="qc-prod">
                      {{ target.product }}
                      <div class="qc-sub">任务 {{ target.task }} · {{ defectMeta(target) }}</div>
                    </div>
                  </div>
                  <div class="qc-code-row">
                    <span class="qc-code-pill">{{ target.code || '未分类' }}</span>
                    <span class="qc-note-text">{{ target.note || '无补充说明' }}</span>
                  </div>
                  <div class="qc-meta-line">上报人 <b>{{ target.owner }}</b> · {{ target.createdAt || '—' }} 提交</div>
                </div>
                <div v-if="judgeDiff" class="qc-check-strip warn">
                  <span>已核对 <b>{{ judgeCheckQty }}</b> 件 · 上报 <b>{{ target.qty }}</b> 件</span>
                  <em>差 {{ judgeCheckQty - target.qty > 0 ? '+' : '' }}{{ judgeCheckQty - target.qty }} 件 · {{ target.checkNote || '未填说明' }}</em>
                </div>
                <div v-else class="qc-check-strip">
                  <span>已核对 <b>{{ judgeCheckQty }}</b> 件 · 上报 <b>{{ target.qty }}</b> 件</span>
                  <span>数量一致</span>
                </div>
                <div class="w-form-error" :class="{ on: !!err }" role="alert">{{ err }}</div>
                <div class="qc-form-card">
                  <div class="w-field-col" style="margin-top: 0">
                    <label>判定结果</label>
                    <div class="qc-dec-grid">
                      <button type="button" class="qc-dec" :class="{ on: decision === 'repair' }" data-qc-decision="repair" @click="pickDecision('repair')">
                        <b>返修</b>
                      </button>
                      <button type="button" class="qc-dec" :class="{ on: decision === 'scrap' }" data-qc-decision="scrap" @click="pickDecision('scrap')">
                        <b>报废</b>
                      </button>
                      <button
                        type="button"
                        class="qc-dec"
                        :class="{ on: decision === 'return' }"
                        data-qc-decision="return"
                        :disabled="judgeLocked"
                        :aria-disabled="judgeLocked ? 'true' : undefined"
                        @click="pickDecision('return')"
                      >
                        <b>{{ judgeLocked ? '退回（已复核禁用）' : '退回' }}</b>
                      </button>
                    </div>
                    <div v-if="judgeLocked" class="w-form-hint warn">
                      关联报工单已复核封存：不能退回作废已封存数据；返修 / 报废仍可判定并留痕。
                    </div>
                    <template v-if="decision === 'return' && !judgeLocked">
                      <div class="qc-warn-strong">
                        <b>退回即作废：</b>任务与报工单的已报次品数将回退 {{ target.qty }} 件，并暂扣 {{ target.qty }} 件待重报；未重报前不增加可入库数量，员工需重新提交次品单；本次核对与退回记录保留。
                      </div>
                    </template>
                    <template v-else-if="decision !== 'return'">
                      <div v-if="decision === 'repair'" class="w-field-col">
                        <label for="qcDest">返修去向（必选）</label>
                        <select id="qcDest" v-model="dest" @change="err = ''">
                          <option value="">请选择返修去向</option>
                          <option v-for="x in QC_REWORK_DESTS" :key="x" :value="x">{{ x }}</option>
                        </select>
                      </div>
                      <div v-else class="w-field-col">
                        <label>报废去向（默认）</label>
                        <div id="qcScrapDest" class="qc-readonly-field" data-qc-scrap-dest="报废仓"><b>报废仓</b></div>
                      </div>
                      <div class="w-field-col">
                        <label for="qcFs">飞书单号（选填）</label>
                        <input
                          id="qcFs"
                          v-model="fsInput"
                          maxlength="64"
                          :placeholder="decision === 'repair' ? '返修单流转飞书单号' : '报废处置飞书单号'"
                        />
                      </div>
                    </template>
                  </div>
                </div>
              </div>
              <div class="w-sheet-foot">
                <button type="button" class="w-btn" @click="closeSheet">取消</button>
                <button
                  type="button"
                  :class="decision === 'repair' ? 'w-btn primary' : 'w-btn danger-solid'"
                  data-qc-judge
                  :disabled="busy || (judgeLocked && decision === 'return')"
                  @click="submitJudge"
                >
                  {{ decision === 'repair' ? '确认判返修' : decision === 'scrap' ? '确认判报废' : '确认退回作废' }}
                </button>
              </div>
            </template>
          </div>
        </div>

        <!-- 首样件检测 / 复检弹层 -->
        <div v-if="sheet === 'inspect'" class="qc-sheet-mask w-sheet-mask" @click.self="closeSheet">
          <div class="w-sheet" @click.stop>
            <div class="w-sheet-head">
              <div class="w-sheet-handle"></div>
              <button type="button" class="w-sheet-close" aria-label="关闭" @click="closeSheet">×</button>
              <div class="w-sheet-title">{{ sheetTitle }}</div>
              <div class="w-sheet-sub">{{ sheetSub }}</div>
            </div>

            <template v-if="!inspectTasks.length">
              <div class="w-sheet-body">
                <div class="qc-info-box">当前没有可登记的超焊 / 板包任务。</div>
              </div>
              <div class="w-sheet-foot">
                <button type="button" class="w-btn primary" @click="closeSheet">知道了</button>
              </div>
            </template>

            <template v-else-if="!wsTasks.length">
              <div class="w-sheet-body">
                <div class="w-form-error" :class="{ on: !!err }" role="alert">{{ err }}</div>
                <div class="qc-form-card">
                  <div class="w-field-col qc-ins-ws-filter" style="margin-top: 0">
                    <label>检测车间</label>
                    <div class="qc-ws-chips" role="radiogroup" aria-label="检测车间（单选）">
                      <button
                        v-for="w in QC_WS_LIST"
                        :key="w"
                        type="button"
                        class="qc-ws-chip"
                        :class="{ on: insWs === w }"
                        role="radio"
                        :data-qc-ins-ws="w"
                        :aria-checked="insWs === w"
                        @click="onInsWsClick(w)"
                      >
                        {{ w }}
                      </button>
                    </div>
                  </div>
                </div>
                <div class="qc-info-box">请切换检测车间（单选）后选择任务。</div>
              </div>
              <div class="w-sheet-foot">
                <button type="button" class="w-btn" @click="closeSheet">关闭</button>
              </div>
            </template>

            <template v-else-if="curTask">
              <div class="w-sheet-body">
                <div class="w-form-error" :class="{ on: !!err }" role="alert">{{ err }}</div>
                <div class="qc-form-card">
                  <div class="w-field-col qc-ins-ws-filter" style="margin-top: 0">
                    <label>检测车间</label>
                    <div class="qc-ws-chips" role="radiogroup" aria-label="检测车间（单选）">
                      <button
                        v-for="w in QC_WS_LIST"
                        :key="w"
                        type="button"
                        class="qc-ws-chip"
                        :class="{ on: insWs === w }"
                        role="radio"
                        :data-qc-ins-ws="w"
                        :aria-checked="insWs === w"
                        @click="onInsWsClick(w)"
                      >
                        {{ w }}
                      </button>
                    </div>
                  </div>
                  <div class="w-field-col">
                    <label for="qiTask">检测任务（超焊 / 板包）</label>
                    <select id="qiTask" :value="insTask" @change="onTaskSelect">
                      <option v-for="x in wsTasks" :key="x.id" :value="x.id">{{ optText(x) }}</option>
                    </select>
                    <div class="w-field-hint">{{ curTask.product }} · {{ curTask.ws }} · {{ qcProcLabel(curTask) }} · 工单 {{ curTask.order || '—' }}</div>
                  </div>
                  <div class="w-field-col">
                    <label>批次号（默认）</label>
                    <div id="qiBatchDefault" class="qc-readonly-field" :data-qc-default-batch="curState.batch">
                      <b>{{ curState.batch }}</b>
                    </div>
                  </div>
                  <template v-if="curState.done && curState.existing">
                    <div class="qc-readonly-field">
                      <b>首样件数 {{ curState.existing.sampleQty || 1 }} 件</b>
                      <span>{{ curState.status }}</span>
                    </div>
                  </template>
                  <template v-else-if="curState.recheck && curState.existing">
                    <div id="qiSampleReadonly" class="qc-readonly-field">
                      <b>沿用首检 {{ curState.existing.sampleQty || 1 }} 件</b>
                      <span>复检重送首样</span>
                    </div>
                  </template>
                  <template v-else>
                    <div class="w-field-col">
                      <label for="qiSample">首样件数（件）</label>
                      <input
                        id="qiSample"
                        v-model="insSample"
                        class="qc-num-input"
                        type="number"
                        inputmode="numeric"
                        min="1"
                        placeholder="大于 0"
                        @input="err = ''"
                      />
                    </div>
                  </template>
                </div>

                <template v-if="curState.recheck && curLast">
                  <div class="qc-warn-strong" data-qc-recheck-banner>
                    <b>该任务当前为待复检（第 {{ curState.nextRound }} 次复检）</b><br />
                    首检不合格 · 原因：{{ curLast.reason || '—' }} · 处置：{{ curLast.disposal || '—' }} · {{ curLast.by || '—' }} {{ curLast.at || '' }}
                  </div>
                </template>

                <template v-if="curState.done && curState.existing">
                  <div class="qc-info-box" data-qc-ins-done>
                    <b>该任务今日已首检合格（{{ curState.existing.no }}）</b><br />
                    最近判定 合格 · 复检 {{ insRechecks(curState.existing) }} 次 · {{ (curLast && curLast.by) || curState.existing.inspector || '—' }}
                    {{ (curLast && curLast.at) || curState.existing.createdAt || '' }}
                  </div>
                </template>
                <template v-else>
                  <div class="qc-form-card">
                    <div class="w-field-col" style="margin-top: 0">
                      <label>首样判定（必选）</label>
                      <div class="qc-ins-result-grid">
                        <button
                          type="button"
                          class="qc-ins-result ok"
                          :class="{ on: insResult === 'ok' }"
                          data-qc-ins-result="ok"
                          @click="pickInsResult('ok')"
                        >
                          <b>合格</b>
                        </button>
                        <button
                          type="button"
                          class="qc-ins-result ng"
                          :class="{ on: insResult === 'ng' }"
                          data-qc-ins-result="ng"
                          @click="pickInsResult('ng')"
                        >
                          <b>不合格</b>
                        </button>
                      </div>
                    </div>
                  </div>
                  <div id="qcInsNgExtra" class="qc-form-card" :style="{ display: insResult === 'ng' ? 'block' : 'none' }">
                    <div class="w-field-col" style="margin-top: 0">
                      <label for="qiReason">不良描述 / 原因（必填）</label>
                      <textarea
                        id="qiReason"
                        v-model="insReason"
                        rows="2"
                        placeholder="如：焊线偏位 / 端盖压合不实 / 外观划伤"
                        @input="err = ''"
                      ></textarea>
                    </div>
                    <div class="w-field-col">
                      <label for="qiDisposal">处置措施（必选）</label>
                      <select id="qiDisposal" v-model="insDisposal" @change="err = ''">
                        <option value="">请选择处置措施</option>
                        <option v-for="x in QC_DISPOSALS" :key="x" :value="x">{{ x }}</option>
                      </select>
                    </div>
                  </div>
                </template>
              </div>

              <div class="w-sheet-foot">
                <template v-if="curState.done">
                  <button type="button" class="w-btn primary" @click="closeSheet">关闭</button>
                </template>
                <template v-else>
                  <button type="button" class="w-btn" @click="closeSheet">取消</button>
                  <button type="button" class="w-btn primary" data-qc-save-ins :disabled="busy" @click="submitInspection">
                    {{ curState.recheck ? '保存复检结果' : '保存首样检记录' }}
                  </button>
                </template>
              </div>
            </template>
          </div>
        </div>

        <div v-if="toastMsg" class="w-toast">{{ toastMsg }}</div>
      </div>
    </div>
  </div>
</template>