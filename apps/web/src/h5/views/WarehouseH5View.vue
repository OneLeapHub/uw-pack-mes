<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useWarehouse, whDirCls, whIconPath, whStatusPill, type WarehouseLog } from '@/shared/composables/useWarehouse';
import WarehouseSheet from '@/shared/components/WarehouseSheet.vue';
import { ApiError } from '@/shared/api/http';
import { returnsApi, type ReturnOrderView, type ReturnsOverview } from '@/shared/api/returns';
import { rtOriginLine, rtStage, rtStagePill } from '@/shared/composables/useReturns';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';

const wh = reactive(useWarehouse());

const svgIcon = (k: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${whIconPath(k)}</svg>`;

const counts = computed(() => wh.allCounts);
const pendingBatches = computed(() => wh.pendingBatches);
const todoWms = computed(() => counts.value.pendingGen + counts.value.pendingEnter);
const batchDist = computed(() => (pendingBatches.value.length > 1 ? `（${pendingBatches.value.length} 个批次）` : ''));
const uname = computed(() => wh.ov?.user.name ?? '仓储员');
const avatar = computed(() => uname.value.slice(0, 1) || '仓');

const fchips = computed(() => {
  const c = wh.scopeCounts;
  return [
    ['all', '全部', c.all],
    ['pendingGen', '待生成', c.pendingGen],
    ['pendingEnter', '待录入', c.pendingEnter],
    ['entered', '已录入', c.entered],
    ['diff', '差异', c.diff],
  ] as const;
});

const lastExp = computed(() => {
  const de = wh.dailyExport;
  if (!de.has) return '当日尚未导出 .xlsx · 合并当日全部批次';
  if (de.dirty) return `导出后已变更 · 上次导出 ${de.count} 行，需重新导出`;
  return `当日已导出 ${de.by} ${de.at} · ${de.count} 行 / ${de.batches} 个批次`;
});
const expLabel = computed(() => (wh.dailyExport.dirty ? '重新导出当日 .xlsx' : '导出当日 .xlsx'));

function stCls(st: string): string {
  return ({ '待生成': 'st-gen', '待录入': 'st-wait', '已录入': 'st-done', '差异': 'st-diff' } as Record<string, string>)[st] ?? 'st-gen';
}
function onSearchInput(e: Event): void {
  wh.queryDraft = (e.target as HTMLInputElement).value;
}
function onSelChange(d: WarehouseLog, e: Event): void {
  wh.toggleSel(d.no, (e.target as HTMLInputElement).checked);
}

// ---------- 退货确认（H5 第三页签） ----------
const rtTab = ref(false);
const rt = ref<ReturnsOverview | null>(null);
const rtLoading = ref(false);
const rtLoadError = ref('');
const rtBusy = ref(false);
const rtModal = ref<ReturnOrderView | null>(null);
const rtResult = ref('');
const rtNote = ref('');
const rtRejectModal = ref<ReturnOrderView | null>(null);
const rtRejectReason = ref('');
const rtRejectBusy = ref(false);
const rtMsg = ref('');
let rtTimer: number | undefined;
const rtResultOptions = ['已线下冲减库存', '已通知 WMS 人工冲减', '已线下退回供应商'];

function rtToast(msg: string): void {
  rtMsg.value = msg;
  if (rtTimer) window.clearTimeout(rtTimer);
  rtTimer = window.setTimeout(() => {
    rtMsg.value = '';
  }, 3200);
}
function rtErr(e: unknown, fallback = '操作失败，请重试'): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return fallback;
}

async function loadReturns(): Promise<void> {
  rtLoading.value = true;
  rtLoadError.value = '';
  try {
    rt.value = await returnsApi.overview();
  } catch (e) {
    rtLoadError.value = rtErr(e, '退货数据加载失败');
  } finally {
    rtLoading.value = false;
  }
}
function openReturnsTab(): void {
  rtTab.value = true;
  void loadReturns();
}
function goWhTab(t: 'confirm' | 'wms'): void {
  rtTab.value = false;
  wh.setTab(t);
}
function openConfirmModal(r: ReturnOrderView): void {
  if (!r.canConfirm) return;
  rtModal.value = r;
  rtResult.value = '';
  rtNote.value = '';
}
function closeConfirmModal(): void {
  if (rtBusy.value) return;
  rtModal.value = null;
}
async function submitConfirm(): Promise<void> {
  const r = rtModal.value;
  if (!r || rtBusy.value) return;
  rtBusy.value = true;
  try {
    const res = await returnsApi.confirm(r.id, {
      wmsOfflineResult: rtResult.value.trim() || undefined,
      wmsOfflineNote: rtNote.value.trim() || undefined,
    });
    rt.value = res;
    rtModal.value = null;
    rtToast(`退货单 ${r.no} 已确认，待${r.ws}班组长派返工`);
  } catch (e) {
    rtToast(rtErr(e));
  } finally {
    rtBusy.value = false;
  }
}
function openRejectModal(r: ReturnOrderView): void {
  if (!r.canCancel) return;
  rtRejectModal.value = r;
  rtRejectReason.value = '';
}
function closeRejectModal(): void {
  if (rtRejectBusy.value) return;
  rtRejectModal.value = null;
}
async function submitReject(): Promise<void> {
  const r = rtRejectModal.value;
  if (!r || rtRejectBusy.value) return;
  const reason = rtRejectReason.value.trim();
  if (!reason) {
    rtToast('驳回原因必填');
    return;
  }
  rtRejectBusy.value = true;
  try {
    const res = await returnsApi.cancel(r.id, { reason });
    rt.value = res;
    rtRejectModal.value = null;
    rtToast(`退货单 ${r.no} 已驳回，可退数量已释放`);
  } catch (e) {
    rtToast(rtErr(e));
  } finally {
    rtRejectBusy.value = false;
  }
}

watch(
  () => wh.tab,
  (t) => {
    if (t === 'wms') rtTab.value = false;
  },
);

function isReturnsPollPaused(): boolean {
  return rtLoading.value || rtBusy.value || rtRejectBusy.value || !!rtModal.value || !!rtRejectModal.value;
}

async function silentRefreshReturns(): Promise<boolean> {
  if (!rtTab.value || isReturnsPollPaused()) return true;
  try {
    const data = await returnsApi.overview();
    if (!rtTab.value || isReturnsPollPaused()) return true;
    rt.value = data;
    if (rtLoadError.value) rtLoadError.value = '';
    return true;
  } catch {
    return false;
  }
}

useAutoRefresh(silentRefreshReturns, { isPaused: isReturnsPollPaused });

onMounted(() => {
  void wh.load();
  void loadReturns();
});
</script>

<template>
  <div class="h5-stage warehouse-h5 app-shell">
    <div class="h5">
      <div class="h5-in" :class="{ 'sheet-open': !!wh.sheet }">
        <div class="w-topbar">
          <div class="w-top-id">
            <div class="w-avatar">{{ avatar }}</div>
            <div>
              <div class="w-user">{{ uname }}</div>
              <div class="w-meta">仓储员 · 超焊 / 板包 · {{ wh.ov?.date ?? '' }}</div>
            </div>
          </div>
        </div>

        <div class="w-body">
          <div v-if="wh.loading" class="w-state-box">正在加载仓储工作台…</div>
          <div v-else-if="wh.loadError" class="w-state-box">
            {{ wh.loadError }}
            <button type="button" class="w-btn sm outline-primary" @click="wh.load()">重试</button>
          </div>
          <template v-else-if="wh.ov">
            <!-- 待确认 -->
            <div v-if="!rtTab && wh.tab === 'confirm'" class="wh-page">
              <div class="wh-head">
                <div><div class="w-page-title">待确认</div></div>
                <span class="wh-date-tag">业务日 {{ wh.ov.date }}</span>
              </div>
              <button
                v-if="todoWms > 0 && (counts.pendingEnter || counts.pendingGen)"
                type="button"
                class="wh-jump"
                data-wh-jump-wms
                @click="wh.goWmsTodo()"
              >
                <span>录入表待处理：<template v-if="counts.pendingEnter">待录入 <b>{{ counts.pendingEnter }}</b>{{ batchDist }}</template><template v-if="counts.pendingEnter && counts.pendingGen"> · </template><template v-if="counts.pendingGen">待生成 <b>{{ counts.pendingGen }}</b></template></span>
                <span class="wh-jump-go">去处理 →</span>
              </button>
              <div v-if="wh.rejectedLogs.length" class="wh-notice warn">有 <b>{{ wh.rejectedLogs.length }}</b> 张物流单已驳回，等待发起人修改重提</div>

              <div v-if="!wh.pendingLogs.length" class="wh-log-card">
                <div class="wh-empty">
                  <div class="wh-empty-ico" v-html="svgIcon('empty')"></div>
                  <b>暂无待确认单据</b><span></span>
                  <button v-if="todoWms > 0" type="button" class="w-btn sm outline-primary" @click="wh.goWmsTodo()">去处理录入表</button>
                </div>
              </div>
              <template v-else>
                <article
                  v-for="d in wh.pendingLogs"
                  :key="d.no"
                  class="wh-log-card pending"
                  :data-wh-log="d.no"
                >
                  <div class="wh-log-top">
                    <span class="wh-no">{{ d.no }}</span>
                    <span class="wh-top-right"><span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span></span>
                  </div>
                  <div class="wh-log-main">
                    <div class="wh-qty"><b>{{ d.qty }}</b><span>件</span></div>
                    <div class="wh-prod">
                      {{ d.productName }}
                      <div class="wh-sub">{{ d.ws }} · 发起人 {{ d.owner }} · {{ d.createdAt }}</div>
                    </div>
                  </div>
                  <div class="wh-route">
                    <span class="wh-wh" :title="d.from">{{ d.from }}</span>
                    <span class="wh-arrow">→</span>
                    <span class="wh-wh" :title="d.to">{{ d.to }}</span>
                  </div>
                  <div class="wh-meta-line">{{ d.taskShort }}</div>
                  <div v-if="d.note" class="wh-note">备注：{{ d.note }}</div>
                  <div class="wh-actions">
                    <button type="button" class="w-btn plain-danger" @click="wh.openSheet('reject', d.no)">驳回</button>
                    <button type="button" class="w-btn primary" @click="wh.openSheet('confirm', d.no)">确认</button>
                  </div>
                </article>
              </template>
            </div>

            <!-- 录入表 -->
            <div v-else-if="!rtTab" class="wh-page">
              <div class="wh-head">
                <div><div class="w-page-title">录入表</div></div>
                <span class="wh-date-tag">业务日 {{ wh.ov.date }}</span>
              </div>

              <section
                v-if="wh.activeBatch"
                class="wh-batch-card"
                :class="{ 'wh-batch-dirty': wh.dailyExport.dirty, 'just-generated': wh.batchFlash }"
                :data-wh-batch="wh.activeBatch.no"
                :data-wh-export-state="wh.dailyExport.dirty ? 'dirty' : (wh.dailyExport.has ? 'clean' : 'none')"
              >
                <div class="wh-batch-top">
                  <div class="wh-batch-id">
                    <div class="wh-batch-kicker">当前录入批次</div>
                    <b>{{ wh.activeBatch.no }}</b>
                  </div>
                  <div class="wh-batch-top-right">
                    <span class="pill" :class="whStatusPill(wh.activeBatch.statusLabel)">{{ wh.activeBatch.statusLabel }}</span>
                    <button
                      v-if="wh.validBatches.length > 1"
                      type="button"
                      class="wh-batch-switch"
                      data-wh-batch-switch
                      @click="wh.openSheet('batchPick')"
                    >切换批次</button>
                  </div>
                </div>
                <div class="wh-batch-prog">
                  <div class="wh-batch-count"><b>{{ wh.activeBatch.entered }}</b><span> / {{ wh.activeBatch.total }} 行已录入</span></div>
                  <span class="wh-batch-pct">{{ wh.activeBatch.total ? Math.round((wh.activeBatch.entered / wh.activeBatch.total) * 100) : 0 }}%</span>
                </div>
                <div class="wh-progress"><i :style="{ width: `${wh.activeBatch.total ? Math.round((wh.activeBatch.entered / wh.activeBatch.total) * 100) : 0}%` }"></i></div>
                <div class="wh-batch-mini">
                  <span>待录 <b>{{ wh.activeBatch.pending }}</b></span>
                  <span>差异 <b>{{ wh.activeBatch.diff }}</b></span>
                  <span class="wh-batch-gen">生成 {{ wh.activeBatch.createdAt }} · {{ wh.activeBatch.createdBy }}</span>
                </div>
                <div class="wh-batch-export">
                  <span :class="{ 'wh-exp-stale': wh.dailyExport.dirty }" data-wh-batch-export-text>{{ lastExp }}</span>
                  <button
                    type="button"
                    class="w-btn sm outline-primary"
                    data-wh-export="top"
                    :disabled="!wh.dailyExport.count || wh.busy"
                    @click="wh.exportXlsx('daily')"
                  >{{ expLabel }}</button>
                </div>
              </section>
              <div v-else class="wh-batch-empty">还没有录入批次</div>

              <section class="wh-master-card wh-master-inline" data-wh-master-card>
                <div class="wh-master-main">
                  <b>历史总表 · .xlsx 多 Sheet</b>
                  <span>已确认流水累计 {{ wh.masterCount }} 条 · 6 表：超焊/板包 × 来料/成品/出库</span>
                </div>
                <button
                  type="button"
                  class="w-btn sm primary"
                  data-wh-export-master
                  :disabled="!wh.masterCount || wh.busy"
                  @click="wh.exportXlsx('history')"
                >导出历史总表 .xlsx</button>
              </section>

              <button
                v-if="wh.otherPending > 0 && wh.validBatches.length > 1"
                type="button"
                class="wh-other-batch"
                data-wh-other-batch
                @click="wh.openSheet('batchPick')"
              >
                <span>其他批次还有 <b>{{ wh.otherPending }}</b> 条待录入</span>
                <span>切换批次 →</span>
              </button>

              <button
                v-if="wh.pendingGenRows.length"
                type="button"
                class="wh-gen-btn"
                data-wh-gen
                @click="wh.openSheet('genBatch')"
              >
                <span class="wh-gen-ico" v-html="svgIcon('enter')"></span>
                <span><b>生成录入表</b><small>{{ wh.pendingGenRows.length }} 条待生成 · 预览批次 {{ wh.ov.nextBatchNo }}</small></span>
                <span class="wh-gen-arrow">→</span>
              </button>

              <div v-if="wh.activeBatch && wh.visiblePending.length" class="wh-bulk" data-wh-bulk>
                <div class="wh-bulk-info">
                  <b data-wh-bulk-count>已选 {{ wh.selN }} 条待录入</b>
                  <span v-if="wh.narrowed">当前可见 {{ wh.visiblePending.length }} / 本批 {{ wh.pendingInBatch.length }}</span>
                </div>
                <div class="wh-bulk-acts">
                  <button type="button" class="wh-link" data-wh-selall @click="wh.selectAllPending()">{{ wh.selN && wh.selN === wh.visiblePending.length ? '取消全选' : '全选当前待录入' }}</button>
                  <button
                    type="button"
                    class="w-btn sm primary"
                    data-wh-bulk-btn
                    :disabled="!wh.selN || wh.busy"
                    @click="wh.openSheet('bulkEntered')"
                  >批量标已录入（{{ wh.selN }}）</button>
                </div>
              </div>

              <div class="wh-filter-scroll">
                <button
                  v-for="[k, n, v] in fchips"
                  :key="k"
                  type="button"
                  class="wh-fchip"
                  :class="{ on: wh.filter === k }"
                  :data-wh-filter="k"
                  @click="wh.setFilter(k)"
                >{{ n }} <b>{{ v }}</b></button>
              </div>

              <form class="wh-search" @submit.prevent="wh.searchGo()">
                <span class="wh-search-ico" v-html="svgIcon('search')"></span>
                <input
                  id="whSearch"
                  :value="wh.queryDraft"
                  placeholder="搜索单号 / 产品 / 仓库 / 任务 / 发起人"
                  @input="onSearchInput"
                />
                <button type="submit">搜索</button>
                <button
                  type="button"
                  class="wh-search-clear"
                  data-wh-clear
                  v-show="wh.queryDraft"
                  @click="wh.clearQuery()"
                >清除</button>
              </form>

              <template v-if="!wh.filteredRows.length">
                <div class="wh-log-card">
                  <div v-if="wh.hasFilter" class="wh-empty">
                    <div class="wh-empty-ico" v-html="svgIcon('empty')"></div>
                    <b>当前筛选下暂无流水</b><span>切换状态或清除搜索试试</span>
                    <button type="button" class="w-btn sm outline-primary" @click="wh.resetFilter()">重置筛选</button>
                  </div>
                  <div v-else class="wh-empty">
                    <div class="wh-empty-ico" v-html="svgIcon('empty')"></div>
                    <b>还没有已确认流水</b><span>在“待确认”确认交接单后，会自动进入 WMS 手工录入范围</span>
                  </div>
                </div>
              </template>
              <template v-else>
                <template v-if="wh.collapseEntered">
                  <template v-for="d in wh.activeRows" :key="d.no">
                    <article class="wh-log-card wms" :class="stCls(d.wms)" :data-wh-log="d.no" :data-wh-wms="d.wms">
                      <div class="wh-log-top">
                        <div class="wh-log-id">
                          <label v-if="wh.canSelect(d)" class="wh-pick" title="选择该待录入流水">
                            <input
                              type="checkbox"
                              :data-wh-sel="d.no"
                              :checked="wh.isChecked(d.no)"
                              @change="onSelChange(d, $event)"
                            /><span></span>
                          </label>
                          <span class="wh-no">{{ d.no }}</span>
                        </div>
                        <span class="wh-top-right">
                          <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
                          <span class="pill" :class="whStatusPill(d.wms)">{{ d.wms }}</span>
                        </span>
                      </div>
                      <div class="wh-log-main">
                        <div class="wh-qty"><b>{{ d.qty }}</b><span>件</span></div>
                        <div class="wh-prod">
                          {{ d.productName }}
                          <div class="wh-sub">{{ d.ws }} · {{ d.owner }} · {{ d.createdAt }}</div>
                        </div>
                      </div>
                      <div class="wh-route">
                        <span class="wh-wh" :title="d.from">{{ d.from }}</span>
                        <span class="wh-arrow">→</span>
                        <span class="wh-wh" :title="d.to">{{ d.to }}</span>
                      </div>
                      <div class="wh-meta-line">{{ d.taskShort }}</div>
                      <div v-if="d.wmsNote && d.wms !== '差异'" class="wh-diff-old">曾标差异：{{ d.wmsNote }}</div>
                      <template v-if="d.wms === '待生成'">
                        <div class="wh-wms-foot"><button type="button" class="wh-link danger" @click="wh.openSheet('void', d.no)">作废</button></div>
                      </template>
                      <template v-else-if="d.wms === '待录入'">
                        <div class="wh-actions">
                          <button type="button" class="w-btn plain-danger" @click="wh.openSheet('diff', d.no)">标差异</button>
                          <button type="button" class="w-btn primary" @click="wh.openSheet('markEntered', d.no)">标已录入</button>
                        </div>
                        <div class="wh-wms-foot"><button type="button" class="wh-link danger" @click="wh.openSheet('void', d.no)">作废</button></div>
                      </template>
                      <template v-else-if="d.wms === '差异'">
                        <div class="wh-diff-note"><b>差异说明</b>{{ d.wmsNote || '—' }}</div>
                        <div class="wh-actions">
                          <button type="button" class="w-btn" @click="wh.openSheet('diff', d.no)">改差异说明</button>
                          <button type="button" class="w-btn primary" @click="wh.openSheet('markEntered', d.no)">改为已录入</button>
                        </div>
                        <div class="wh-wms-foot"><button type="button" class="wh-link danger" @click="wh.openSheet('void', d.no)">作废</button></div>
                      </template>
                      <template v-else>
                        <div class="wh-readonly"><span v-html="svgIcon('check')"></span><span>已录入 WMS</span></div>
                      </template>
                    </article>
                  </template>
                  <button
                    type="button"
                    class="wh-entered-fold"
                    data-wh-entered-toggle
                    @click="wh.toggleEnteredOpen()"
                  >
                    <span><b>已录入（{{ wh.enteredRows.length }}）</b><small>{{ wh.enteredOpen ? '点此收起' : '已处理完成，默认收起' }}</small></span>
                    <em>{{ wh.enteredOpen ? '收起 ↑' : '展开查看 ↓' }}</em>
                  </button>
                  <template v-if="wh.enteredOpen">
                    <article
                      v-for="d in wh.enteredRows"
                      :key="d.no"
                      class="wh-log-card wms"
                      :class="stCls(d.wms)"
                      :data-wh-log="d.no"
                      :data-wh-wms="d.wms"
                    >
                      <div class="wh-log-top">
                        <div class="wh-log-id"><span class="wh-no">{{ d.no }}</span></div>
                        <span class="wh-top-right">
                          <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
                          <span class="pill" :class="whStatusPill(d.wms)">{{ d.wms }}</span>
                        </span>
                      </div>
                      <div class="wh-log-main">
                        <div class="wh-qty"><b>{{ d.qty }}</b><span>件</span></div>
                        <div class="wh-prod">
                          {{ d.productName }}
                          <div class="wh-sub">{{ d.ws }} · {{ d.owner }} · {{ d.createdAt }}</div>
                        </div>
                      </div>
                      <div class="wh-route">
                        <span class="wh-wh" :title="d.from">{{ d.from }}</span>
                        <span class="wh-arrow">→</span>
                        <span class="wh-wh" :title="d.to">{{ d.to }}</span>
                      </div>
                      <div class="wh-meta-line">{{ d.taskShort }}</div>
                      <div v-if="d.wmsNote" class="wh-diff-old">曾标差异：{{ d.wmsNote }}</div>
                      <div class="wh-readonly"><span v-html="svgIcon('check')"></span><span>已录入 WMS</span></div>
                    </article>
                  </template>
                </template>
                <template v-else>
                  <article
                    v-for="d in wh.filteredRows"
                    :key="d.no"
                    class="wh-log-card wms"
                    :class="stCls(d.wms)"
                    :data-wh-log="d.no"
                    :data-wh-wms="d.wms"
                  >
                    <div class="wh-log-top">
                      <div class="wh-log-id">
                        <label v-if="wh.canSelect(d)" class="wh-pick" title="选择该待录入流水">
                          <input
                            type="checkbox"
                            :data-wh-sel="d.no"
                            :checked="wh.isChecked(d.no)"
                            @change="onSelChange(d, $event)"
                          /><span></span>
                        </label>
                        <span class="wh-no">{{ d.no }}</span>
                      </div>
                      <span class="wh-top-right">
                        <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
                        <span class="pill" :class="whStatusPill(d.wms)">{{ d.wms }}</span>
                      </span>
                    </div>
                    <div class="wh-log-main">
                      <div class="wh-qty"><b>{{ d.qty }}</b><span>件</span></div>
                      <div class="wh-prod">
                        {{ d.productName }}
                        <div class="wh-sub">{{ d.ws }} · {{ d.owner }} · {{ d.createdAt }}</div>
                      </div>
                    </div>
                    <div class="wh-route">
                      <span class="wh-wh" :title="d.from">{{ d.from }}</span>
                      <span class="wh-arrow">→</span>
                      <span class="wh-wh" :title="d.to">{{ d.to }}</span>
                    </div>
                    <div class="wh-meta-line">{{ d.taskShort }}</div>
                    <div v-if="d.wmsNote && d.wms !== '差异'" class="wh-diff-old">曾标差异：{{ d.wmsNote }}</div>
                    <template v-if="d.wms === '待生成'">
                      <div class="wh-wms-foot"><button type="button" class="wh-link danger" @click="wh.openSheet('void', d.no)">作废</button></div>
                    </template>
                    <template v-else-if="d.wms === '待录入'">
                      <div class="wh-actions">
                        <button type="button" class="w-btn plain-danger" @click="wh.openSheet('diff', d.no)">标差异</button>
                        <button type="button" class="w-btn primary" @click="wh.openSheet('markEntered', d.no)">标已录入</button>
                      </div>
                      <div class="wh-wms-foot"><button type="button" class="wh-link danger" @click="wh.openSheet('void', d.no)">作废</button></div>
                    </template>
                    <template v-else-if="d.wms === '差异'">
                      <div class="wh-diff-note"><b>差异说明</b>{{ d.wmsNote || '—' }}</div>
                      <div class="wh-actions">
                        <button type="button" class="w-btn" @click="wh.openSheet('diff', d.no)">改差异说明</button>
                        <button type="button" class="w-btn primary" @click="wh.openSheet('markEntered', d.no)">改为已录入</button>
                      </div>
                      <div class="wh-wms-foot"><button type="button" class="wh-link danger" @click="wh.openSheet('void', d.no)">作废</button></div>
                    </template>
                    <template v-else>
                      <div class="wh-readonly"><span v-html="svgIcon('check')"></span><span>已录入 WMS</span></div>
                    </template>
                  </article>
                </template>
              </template>

              <div class="wh-extra-wrap">
                <button type="button" class="wh-entered-fold" data-wh-flow-toggle @click="wh.toggleExtra('flow')">
                  <span><b>本日仓库流水（{{ wh.flows.length }} 个节点）</b></span>
                  <em>{{ wh.flowOpen ? '收起 ↑' : '展开查看 ↓' }}</em>
                </button>
                <section v-if="wh.flowOpen" class="wh-flow-card" data-wh-flow-card>
                  <div v-for="f in wh.flows" :key="f.code" class="wh-flow-row">
                    <div class="wh-flow-name"><b>{{ f.name }}</b><span>{{ f.type }} · {{ f.code }}</span></div>
                    <div class="wh-flow-nums">
                      <span>入 <b>{{ f.in }}</b></span>
                      <span>出 <b>{{ f.out }}</b></span>
                      <em :class="f.net > 0 ? 'pos' : (f.net < 0 ? 'neg' : '')">净 {{ f.net }}</em>
                    </div>
                  </div>
                </section>
                <button type="button" class="wh-entered-fold" data-wh-void-toggle @click="wh.toggleExtra('void')">
                  <span><b>已作废（{{ wh.voidedLogs.length }} 张）</b></span>
                  <em>{{ wh.voidOpen ? '收起 ↑' : '展开查看 ↓' }}</em>
                </button>
                <div v-if="wh.voidOpen" class="wh-void-list" data-wh-void-list>
                  <template v-if="wh.voidedLogs.length">
                    <div v-for="d in wh.voidedLogs" :key="d.no" class="wh-void-item" :data-wh-void="d.no">
                      <div class="wh-log-top">
                        <span class="wh-no">{{ d.no }}</span>
                        <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
                      </div>
                      <div class="wh-void-route">{{ d.from }} → {{ d.to }} · {{ d.qty }} 件 · {{ d.productName }}</div>
                      <div class="wh-meta-line">作废原因：{{ d.voidReason || '—' }}</div>
                      <div class="wh-meta-line">作废人 {{ d.voidBy || '—' }}{{ d.voidAt ? ' · ' + d.voidAt : '' }}</div>
                    </div>
                  </template>
                  <div v-else class="wh-empty">
                    <div class="wh-empty-ico" v-html="svgIcon('empty')"></div>
                    <b>没有已作废流水</b><span>已确认未录入的单据作废后会在这里只读留痕</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- 退货确认 -->
            <div v-else class="wh-page rt-h5-page" data-wh-panel="returns">
              <div class="wh-head">
                <div><div class="w-page-title">退货确认</div></div>
                <span class="wh-date-tag">业务日 {{ wh.ov.date }}</span>
              </div>
              <div class="rt-h5-tip">品质发起退货后在此确认；原物流已入 WMS 须填线下冲减结果与备注。信息有误的待确认退货单可驳回（原因必填，驳回后释放可退数量）。</div>
              <div v-if="rtLoading && !rt" class="w-state-box">正在加载退货单…</div>
              <div v-else-if="rtLoadError" class="w-state-box">
                {{ rtLoadError }}
                <button type="button" class="w-btn sm outline-primary" @click="loadReturns()">重试</button>
              </div>
              <template v-else-if="rt">
                <div class="rt-h5-stats">
                  <span class="rt-h5-chip amber">待确认 {{ rt.stats.pendingConfirm }}</span>
                  <span class="rt-h5-chip blue">已确认 {{ rt.stats.confirmed }}</span>
                  <span class="rt-h5-chip">已取消 {{ rt.stats.cancelled }}</span>
                  <span class="rt-h5-chip">待派返工 {{ rt.stats.pendingRework }}</span>
                </div>
                <div v-if="!rt.returns.length" class="wh-log-card">
                  <div class="wh-empty"><b>暂无退货单</b><span></span></div>
                </div>
                <template v-else>
                  <article
                    v-for="r in rt.returns"
                    :key="r.id"
                    class="rt-h5-card"
                    :class="{ pending: r.status === '待确认' }"
                    :data-rt-h5-row="r.no"
                  >
                    <div class="rt-h5-top">
                      <span class="wh-no">{{ r.no }}</span>
                      <span class="pill" :class="rtStagePill(r)">{{ rtStage(r) }}</span>
                    </div>
                    <div class="rt-h5-main">
                      <div class="wh-qty"><b>{{ r.qty }}</b><span>件</span></div>
                      <div class="wh-prod">
                        {{ r.product }}
                        <div class="wh-sub">{{ r.taskNo }} · {{ r.ws }} · {{ r.createdBy }} {{ r.createdAt }}</div>
                      </div>
                    </div>
                    <div class="rt-h5-line">原因：{{ r.reason }}{{ r.defectCode ? ` · ${r.defectCode}` : '' }}</div>
                    <div class="rt-h5-line">原物流：{{ r.originalLogNo || '—' }}（{{ r.originalWmsLabel || '—' }}）</div>
                    <div v-if="r.exception" class="rt-h5-line">品质异常：{{ r.exception.no }} · {{ r.exception.statusLabel }}</div>
                    <div v-if="r.wmsOfflineRequired" class="rt-h5-warn">原物流已录入 WMS · 确认时须登记线下冲减结果和备注</div>
                    <template v-if="r.status === '已确认'">
                      <div class="rt-h5-line">确认：{{ r.confirmedBy }} {{ r.confirmedAt }}</div>
                      <div v-if="r.wmsOfflineRequired" class="rt-h5-line">
                        线下冲减：{{ r.wmsOfflineResult || '—' }} / {{ r.wmsOfflineNote || '—' }}
                      </div>
                      <div v-if="r.rework" class="rt-h5-line">
                        返工：{{ r.rework.no }} · {{ r.rework.assigneeName }} · {{ r.rework.statusLabel }}
                      </div>
                    </template>
                    <div v-if="r.canConfirm || r.canCancel" class="wh-actions">
                      <button
                        v-if="r.canConfirm"
                        type="button"
                        class="w-btn primary"
                        :data-rt-h5-confirm="r.no"
                        @click="openConfirmModal(r)"
                      >确认退货</button>
                      <button
                        v-if="r.canCancel"
                        type="button"
                        class="w-btn plain-danger"
                        :data-rt-h5-reject="r.no"
                        @click="openRejectModal(r)"
                      >驳回</button>
                    </div>
                  </article>
                </template>
              </template>
            </div>
          </template>
        </div>

        <nav class="h5-nav three">
          <button type="button" :class="{ on: !rtTab && wh.tab === 'confirm' }" data-wh-tab="confirm" @click="goWhTab('confirm')">
            <span class="ico" v-html="svgIcon('confirm')"></span>待确认<span v-if="wh.pendingLogs.length" class="l-nav-badge">{{ wh.pendingLogs.length }}</span>
          </button>
          <button type="button" :class="{ on: !rtTab && wh.tab === 'wms' }" data-wh-tab="wms" @click="goWhTab('wms')">
            <span class="ico" v-html="svgIcon('enter')"></span>录入表<span v-if="counts.pendingGen + counts.pendingEnter" class="l-nav-badge">{{ counts.pendingGen + counts.pendingEnter }}</span>
          </button>
          <button type="button" :class="{ on: rtTab }" data-wh-tab="returns" @click="openReturnsTab()">
            <span class="ico" v-html="svgIcon('confirm')"></span>退货<span v-if="rt?.stats.pendingConfirm" class="l-nav-badge">{{ rt.stats.pendingConfirm }}</span>
          </button>
        </nav>

        <div v-if="rtModal" class="rt-h5-mask" @click.self="closeConfirmModal">
          <div class="rt-h5-sheet" role="dialog" aria-modal="true" aria-label="确认退货" data-rt="h5-confirm-modal">
            <div class="rt-h5-sheet-head">
              <b>确认退货 {{ rtModal.no }}</b>
              <button type="button" class="rt-modal-x" aria-label="关闭" @click="closeConfirmModal">×</button>
            </div>
            <div class="rt-h5-sheet-body">
              <div class="rt-kv"><span>原任务</span><b>{{ rtModal.taskNo }} · {{ rtModal.ws }} · {{ rtModal.product }}</b></div>
              <div class="rt-kv"><span>退货数量</span><b>{{ rtModal.qty }} 件</b></div>
              <div class="rt-kv"><span>退货原因</span><b>{{ rtModal.reason }}</b></div>
              <div class="rt-kv">
                <span>原物流</span><b>{{ rtModal.originalLogNo || '—' }}（{{ rtModal.originalWmsLabel || '—' }}）</b>
              </div>
              <div v-if="rtModal.wmsOfflineRequired" class="rt-h5-warn">
                原完工物流已录入 WMS，必须登记线下冲减结果和备注后才能确认退货。
              </div>
              <template v-if="rtModal.wmsOfflineRequired">
                <label for="rt_h5_result">线下冲减结果（必选）</label>
                <select id="rt_h5_result" v-model="rtResult">
                  <option value="">请选择线下冲减结果</option>
                  <option v-for="x in rtResultOptions" :key="x" :value="x">{{ x }}</option>
                </select>
                <label for="rt_h5_note">线下冲减备注（必填）</label>
                <input id="rt_h5_note" v-model="rtNote" maxlength="255" placeholder="如：已在 WMS 手工冲减 20 件" />
              </template>
              <template v-else>
                <label for="rt_h5_note_opt">确认备注（可选）</label>
                <input id="rt_h5_note_opt" v-model="rtNote" maxlength="255" placeholder="如：实物已退回线边暂存区" />
              </template>
            </div>
            <div class="rt-h5-sheet-foot">
              <button type="button" class="w-btn" :disabled="rtBusy" @click="closeConfirmModal">取消</button>
              <button type="button" class="w-btn primary" :disabled="rtBusy" data-rt="h5-confirm-submit" @click="submitConfirm">
                {{ rtBusy ? '确认中…' : '确认退货' }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="rtRejectModal" class="rt-h5-mask" @click.self="closeRejectModal">
          <div class="rt-h5-sheet" role="dialog" aria-modal="true" aria-label="驳回退货单" data-rt="h5-reject-modal">
            <div class="rt-h5-sheet-head">
              <b>驳回退货单 {{ rtRejectModal.no }}</b>
              <button type="button" class="rt-modal-x" aria-label="关闭" @click="closeRejectModal">×</button>
            </div>
            <div class="rt-h5-sheet-body">
              <div class="rt-kv"><span>原任务</span><b>{{ rtRejectModal.taskNo }} · {{ rtRejectModal.ws }} · {{ rtRejectModal.product }}</b></div>
              <div class="rt-kv"><span>退货数量</span><b>{{ rtRejectModal.qty }} 件</b></div>
              <div class="rt-kv"><span>退货原因</span><b>{{ rtRejectModal.reason }}</b></div>
              <div class="rt-h5-warn">仅待确认的退货单可驳回；驳回后释放占用的可退数量，退货单标记“已取消”。品质异常保留，由品质撤回或主管关闭。</div>
              <label for="rt_h5_reject_reason">驳回原因（必填）</label>
              <input
                id="rt_h5_reject_reason"
                v-model="rtRejectReason"
                maxlength="200"
                placeholder="如：实物与退货单不符 / 数量有误"
                data-rt="h5-reject-reason"
              />
            </div>
            <div class="rt-h5-sheet-foot">
              <button type="button" class="w-btn" :disabled="rtRejectBusy" @click="closeRejectModal">取消</button>
              <button
                type="button"
                class="w-btn primary"
                :disabled="rtRejectBusy"
                data-rt="h5-reject-submit"
                @click="submitReject"
              >{{ rtRejectBusy ? '驳回中…' : '确认驳回' }}</button>
            </div>
          </div>
        </div>

        <WarehouseSheet
          v-if="wh.sheet"
          :sheet="wh.sheet"
          :log="wh.sheetLog"
          :reason="wh.reason"
          :sheet-err="wh.sheetErr"
          :busy="wh.busy"
          :active-batch-no="wh.activeBatch?.no ?? ''"
          :daily-export-has="wh.dailyExport.has"
          :next-batch-no="wh.ov?.nextBatchNo ?? ''"
          :pending-gen-list="wh.allPendingGen"
          :bulk-rows="wh.sheetBulkRows"
          :valid-batches="wh.validBatches"
          :picked-batch-no="wh.activeBatch?.no ?? ''"
          @close="wh.closeSheet()"
          @submit="wh.submitSheet()"
          @reason="wh.setReason"
          @pick-batch="wh.pickBatch"
        />
      </div>
    </div>
    <div v-if="wh.toastMsg" class="w-toast">{{ wh.toastMsg }}</div>
    <div v-if="rtMsg" class="w-toast rt-h5-toast">{{ rtMsg }}</div>
  </div>
</template>