<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PcShell from '../components/PcShell.vue';
import WarehousePcRow from '../components/WarehousePcRow.vue';
import WarehouseSheet from '@/shared/components/WarehouseSheet.vue';
import {
  useWarehouse,
  whDirCls,
  whIconPath,
  whStatusPill,
  type WhFilter,
} from '@/shared/composables/useWarehouse';
import { ApiError } from '@/shared/api/http';
import { returnsApi, type ReturnOrderView, type ReturnsOverview } from '@/shared/api/returns';
import { rtOriginLine, rtStage, rtStagePill } from '@/shared/composables/useReturns';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';

const wh = reactive(useWarehouse());

const svgIcon = (k: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${whIconPath(k)}</svg>`;

const uname = computed(() => wh.ov?.user.name ?? '仓储员');
const allC = computed(() => wh.allCounts);
const sc = computed(() => wh.scopeCounts);

const fchips = computed(() => {
  const c = sc.value;
  return [
    ['all', '全部', c.all],
    ['pendingGen', '待生成', c.pendingGen],
    ['pendingEnter', '待录入', c.pendingEnter],
    ['entered', '已录入', c.entered],
    ['diff', '差异', c.diff],
  ] as const;
});

const expInfo = computed(() => {
  const de = wh.dailyExport;
  if (!de.has) return '当日尚未导出 .xlsx（合并当日全部批次，6 Sheet 同历史总表）';
  if (de.dirty) return `导出后已变更 · 上次导出 ${de.count || '—'} 行，需重新导出`;
  return `当日已导出：${de.by} ${de.at} · ${de.count || '—'} 行 / ${de.batches} 个批次`;
});

const ruleTextCount = computed(() =>
  wh.collapseEntered && !wh.enteredOpen ? wh.activeRows.length : wh.filteredRows.length,
);
const listScopeText = computed(() =>
  wh.validBatches.length > 1 ? '当前显示范围共 ' : '已确认流水共 ',
);

function onSearchInput(e: Event): void {
  wh.queryDraft = (e.target as HTMLInputElement).value;
}
function onBatchSelect(e: Event): void {
  wh.pickBatch((e.target as HTMLSelectElement).value);
}
function onBulkToggle(no: string, on: boolean): void {
  wh.toggleSel(no, on);
}
function onRowAction(kind: Parameters<typeof wh.openSheet>[0], no: string): void {
  wh.openSheet(kind, no);
}
function setFilter(k: WhFilter): void {
  wh.setFilter(k);
}

// ---------- 退货确认（转序/入库后批量不良） ----------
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
    rtToast(`退货单 ${r.no} 已驳回，可退数量已释放，品质异常 ${r.exception?.no ?? ''} 由品质/主管跟进`);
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
  <PcShell>
    <div v-if="wh.loading" class="wh-pc">
      <div class="wh-pc-card"><div class="wh-empty"><b>正在加载仓储工作台…</b></div></div>
    </div>
    <div v-else-if="wh.loadError" class="wh-pc">
      <div class="wh-pc-card">
        <div class="wh-empty">
          <b>{{ wh.loadError }}</b>
          <button type="button" class="btn sm primary" @click="wh.load()">重试</button>
        </div>
      </div>
    </div>
    <div v-else-if="wh.ov" class="wh-pc">
      <div class="wh-pc-head">
        <div>
          <div class="wh-pc-eyebrow">仓储工作台 · H5 优先</div>
          <h2>{{ uname }} · 仓储员</h2>
        </div>
        <div class="wh-pc-head-right">
          <span class="wh-pc-chip">业务日期 <b>{{ wh.ov.date }}</b></span>
          <span class="wh-pc-chip">待确认 <b>{{ wh.pendingLogs.length }}</b></span>
          <span class="wh-pc-chip">待生成 <b>{{ allC.pendingGen }}</b></span>
          <span class="wh-pc-chip">待录入 <b>{{ allC.pendingEnter }}</b></span>
        </div>
      </div>

      <div class="wh-pc-kpis">
        <div class="wh-pc-kpi amber"><div class="k">待确认</div><div class="v">{{ wh.pendingLogs.length }}</div></div>
        <div class="wh-pc-kpi"><div class="k">待生成录入表</div><div class="v">{{ allC.pendingGen }}</div></div>
        <div class="wh-pc-kpi blue"><div class="k">待录入</div><div class="v">{{ allC.pendingEnter }}</div></div>
        <div class="wh-pc-kpi red"><div class="k">差异</div><div class="v">{{ allC.diff }}</div></div>
      </div>

      <div class="wh-pc-tabs">
        <button
          type="button"
          class="wh-pc-tab"
          :class="{ on: !rtTab && wh.tab === 'confirm' }"
          data-wh-tab="confirm"
          @click="rtTab = false; wh.setTab('confirm')"
        >待确认<span class="wh-pc-badge">{{ wh.pendingLogs.length }}</span></button>
        <button
          type="button"
          class="wh-pc-tab"
          :class="{ on: !rtTab && wh.tab === 'wms' }"
          data-wh-tab="wms"
          @click="rtTab = false; wh.setTab('wms')"
        >录入表<span class="wh-pc-badge">{{ allC.pendingGen + allC.pendingEnter }}</span></button>
        <button
          type="button"
          class="wh-pc-tab"
          :class="{ on: rtTab }"
          data-wh-tab="returns"
          @click="openReturnsTab()"
        >退货<span class="wh-pc-badge">{{ rt?.stats.pendingConfirm ?? 0 }}</span></button>
      </div>

      <!-- 退货确认 -->
      <div v-if="rtTab" class="wh-pc-card rt-wh-panel" data-wh-pc-panel="returns">
        <div class="wh-pc-card-head">
          <div><h3>退货确认</h3></div>
          <span v-if="rt">待确认 {{ rt.stats.pendingConfirm }} · 已确认 {{ rt.stats.confirmed }} · 已取消 {{ rt.stats.cancelled }}</span>
        </div>
        <div v-if="rtLoading && !rt" class="wh-empty"><b>正在加载退货单…</b></div>
        <div v-else-if="rtLoadError" class="wh-empty">
          <b>{{ rtLoadError }}</b>
          <button type="button" class="btn sm primary" @click="loadReturns()">重试</button>
        </div>
        <template v-else-if="rt">
          <div class="hint rt-tip">
            品质在品质 PC 创建退货单后流转到仓储：核对原物流与退货数量，点击“确认退货”；若原完工物流已录入 WMS，必须登记线下冲减结果和备注。确认后由班组长派返工；信息有误的待确认退货单可驳回（原因必填，驳回后释放可退数量）。
          </div>
          <div v-if="!rt.returns.length" class="wh-empty"><b>暂无退货单</b></div>
          <div v-else class="tablewrap" style="margin-top: 10px">
            <table style="min-width: 1160px" data-rt="warehouse-returns">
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
                  <th>确认 / 返工</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in rt.returns" :key="r.id" :data-rt-row="r.no">
                  <td class="num">{{ r.no }}</td>
                  <td class="num">{{ r.taskNo }}</td>
                  <td>{{ r.ws }}</td>
                  <td>{{ r.product }}</td>
                  <td class="num">{{ r.qty }}</td>
                  <td>{{ r.reason }}<div class="small muted">{{ r.defectCode || '未指定不良代码' }}</div></td>
                  <td>
                    {{ rtOriginLine(r) || '—' }}
                    <div v-if="r.wmsOfflineRequired" class="small rt-warn-text">原物流已入 WMS，确认需登记线下冲减</div>
                  </td>
                  <td><span class="pill" :class="rtStagePill(r)">{{ r.status }}</span></td>
                  <td>
                    <template v-if="r.status === '已确认'">
                      <div class="small">{{ r.confirmedBy }} · {{ r.confirmedAt }}</div>
                      <div v-if="r.wmsOfflineRequired" class="small rt-warn-text">
                        线下冲减：{{ r.wmsOfflineResult || '—' }}{{ r.wmsOfflineNote ? ` / ${r.wmsOfflineNote}` : '' }}
                      </div>
                      <div class="small muted">{{ rtStage(r) }}{{ r.rework ? ` · ${r.rework.no} ${r.rework.assigneeName}` : '' }}</div>
                    </template>
                    <span v-else-if="r.status === '待确认'" class="muted">待仓储确认</span>
                    <span v-else class="muted">已取消</span>
                  </td>
                  <td>
                    <div v-if="r.canConfirm || r.canCancel" class="rt-wh-ops">
                      <button
                        v-if="r.canConfirm"
                        type="button"
                        class="btn sm primary"
                        :data-rt-confirm="r.no"
                        @click="openConfirmModal(r)"
                      >确认退货</button>
                      <button
                        v-if="r.canCancel"
                        type="button"
                        class="btn sm"
                        :data-rt-reject="r.no"
                        @click="openRejectModal(r)"
                      >驳回</button>
                    </div>
                    <span v-else class="muted">{{ r.status === '已确认' ? '已确认' : (r.status === '已取消' ? '已取消' : '—') }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>

      <!-- 待确认 -->
      <template v-if="!rtTab && wh.tab === 'confirm'">
        <div v-if="!wh.pendingLogs.length" class="wh-pc-card">
          <div class="wh-empty">
            <div class="wh-empty-ico" v-html="svgIcon('empty')"></div>
            <b>暂无待确认物流单</b><span></span>
          </div>
        </div>
        <div v-else class="wh-pc-card" data-wh-pc-panel="confirm">
          <div class="wh-pc-card-head">
            <div><h3>待确认流转单</h3></div>
            <span>{{ wh.pendingLogs.length }} 单</span>
          </div>
          <div class="wh-pc-list">
            <div v-for="d in wh.pendingLogs" :key="d.no" class="wh-pc-log" :data-wh-log="d.no">
              <div class="wh-pc-log-main">
                <div class="wh-pc-log-top">
                  <b>{{ d.no }}</b>
                  <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
                  <span class="pill" :class="whStatusPill(d.status)">{{ d.status }}</span>
                  <span class="wh-time">{{ d.createdAt }}</span>
                </div>
                <div class="wh-pc-prod"><strong>{{ d.qty }} 件</strong> · {{ d.productName }} · {{ d.ws }} · 发起人 {{ d.owner }}</div>
                <div class="wh-pc-route">{{ d.from }} <i>→</i> {{ d.to }}</div>
                <div class="wh-pc-meta">{{ d.taskFull }}</div>
              </div>
              <div v-if="d.note" class="wh-pc-note">备注：{{ d.note }}</div>
              <div class="wh-pc-actions">
                <button type="button" class="btn sm" @click="wh.openSheet('reject', d.no)">驳回</button>
                <button type="button" class="btn sm primary" @click="wh.openSheet('confirm', d.no)">确认</button>
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- 录入表 -->
      <template v-else-if="!rtTab && wh.tab === 'wms'">
        <div data-wh-pc-panel="wms">
          <div class="wh-pc-card">
            <div class="wh-pc-card-head">
              <div><h3>WMS 录入表</h3></div>
              <span>{{ wh.validBatches.length > 1 ? `当前批次 + 待生成 ${sc.all} 条` : `已确认 ${sc.all} 条` }}</span>
            </div>

            <div
              v-if="wh.activeBatch"
              class="wh-pc-batch"
              :class="{ 'wh-batch-dirty': wh.dailyExport.dirty }"
              :data-wh-batch="wh.activeBatch.no"
              :data-wh-export-state="wh.dailyExport.dirty ? 'dirty' : (wh.dailyExport.has ? 'clean' : 'none')"
            >
              <div class="wh-pc-batch-main">
                <div class="wh-pc-batch-top">
                  <span class="wh-pc-batch-k">当前录入批次</span>
                  <b>{{ wh.activeBatch.no }}</b>
                  <span class="pill" :class="whStatusPill(wh.activeBatch.statusLabel)">{{ wh.activeBatch.statusLabel }}</span>
                  <select
                    v-if="wh.validBatches.length > 1"
                    class="wh-pc-batch-sel"
                    data-wh-batch-pick
                    aria-label="切换录入批次"
                    :value="wh.activeBatch.no"
                    @change="onBatchSelect"
                  >
                    <option v-for="b in wh.validBatches" :key="b.no" :value="b.no">
                      {{ b.no }} · {{ b.statusLabel }} · {{ b.entered }}/{{ b.total }} · 待录 {{ b.pending }}
                    </option>
                  </select>
                </div>
                <div class="wh-pc-batch-prog">
                  <div class="wh-progress">
                    <i :style="{ width: `${wh.activeBatch.total ? Math.round((wh.activeBatch.entered / wh.activeBatch.total) * 100) : 0}%` }"></i>
                  </div>
                  <span>已录 {{ wh.activeBatch.entered }} / {{ wh.activeBatch.total }} 行 · 待录 {{ wh.activeBatch.pending }} · 差异 {{ wh.activeBatch.diff }}</span>
                </div>
                <div class="wh-pc-batch-meta">
                  <span :class="{ 'wh-exp-stale': wh.dailyExport.dirty }">生成 {{ wh.activeBatch.createdAt }} · {{ wh.activeBatch.createdBy }} · {{ expInfo }}</span>
                  <span v-if="wh.otherPending > 0 && wh.validBatches.length > 1" class="wh-other-batch-note">其他批次待录入 {{ wh.otherPending }} 条，可用下拉切换</span>
                </div>
              </div>
              <div class="wh-pc-batch-acts">
                <button
                  type="button"
                  class="btn primary"
                  :disabled="!wh.pendingGenRows.length || wh.busy"
                  @click="wh.openSheet('genBatch')"
                >生成录入表（{{ wh.pendingGenRows.length }}）</button>
                <button
                  type="button"
                  class="btn"
                  data-wh-export="top"
                  :disabled="!wh.dailyExport.count || wh.busy"
                  @click="wh.exportXlsx('daily')"
                >{{ wh.dailyExport.dirty ? '重新导出当日 .xlsx' : '导出当日 .xlsx' }}</button>
              </div>
            </div>

            <div v-else class="wh-pc-batch">
              <div class="wh-pc-batch-main">
                <div class="wh-pc-batch-meta">还没有录入批次</div>
              </div>
              <div class="wh-pc-batch-acts">
                <button
                  type="button"
                  class="btn primary"
                  :disabled="!wh.pendingGenRows.length || wh.busy"
                  @click="wh.openSheet('genBatch')"
                >生成录入表（{{ wh.pendingGenRows.length }}）</button>
                <button type="button" class="btn" disabled>导出当日 .xlsx</button>
              </div>
            </div>

            <div v-if="wh.activeBatch && wh.visiblePending.length" class="wh-pc-bulk" data-wh-bulk>
              <div class="wh-bulk-info">
                <b data-wh-bulk-count>已选 {{ wh.selN }} 条待录入</b>
                <span v-if="wh.visiblePending.length < wh.pendingInBatch.length">当前可见 {{ wh.visiblePending.length }} / 本批 {{ wh.pendingInBatch.length }} 条待录入</span>
                <span v-else>本批共 {{ wh.pendingInBatch.length }} 条待录入</span>
              </div>
              <div class="wh-bulk-acts">
                <button type="button" class="btn sm" data-wh-selall @click="wh.selectAllPending()">{{ wh.selN && wh.selN === wh.visiblePending.length ? '取消全选' : '全选当前待录入' }}</button>
                <button
                  type="button"
                  class="btn sm primary"
                  data-wh-bulk-btn
                  :disabled="!wh.selN || wh.busy"
                  @click="wh.openSheet('bulkEntered')"
                >批量标已录入（{{ wh.selN }}）</button>
              </div>
            </div>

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

            <div class="wh-pc-filter-row">
              <div class="wh-filter-scroll">
                <button
                  v-for="[k, n, v] in fchips"
                  :key="k"
                  type="button"
                  class="wh-fchip"
                  :class="{ on: wh.filter === k }"
                  :data-wh-filter="k"
                  @click="setFilter(k)"
                >{{ n }} <b>{{ v }}</b></button>
              </div>
              <form class="wh-pc-search" @submit.prevent="wh.searchGo()">
                <input
                  id="whSearch"
                  :value="wh.queryDraft"
                  placeholder="搜索单号 / 产品 / 仓库 / 任务 / 批次"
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
            </div>

            <div class="wh-pc-rule">
              {{ listScopeText }}<b>{{ sc.all }}</b> 条，当前显示 <b>{{ ruleTextCount }}</b> 条<template v-if="wh.collapseEntered && !wh.enteredOpen">，已录入 {{ wh.enteredRows.length }} 条已折叠</template>
            </div>

            <div v-if="!wh.filteredRows.length" class="wh-pc-empty">
              <template v-if="wh.hasFilter">当前筛选下暂无流水<br /><button type="button" class="btn sm" @click="wh.resetFilter()">重置筛选</button></template>
              <template v-else>还没有已确认流水</template>
            </div>
            <template v-else-if="wh.collapseEntered">
              <div v-if="wh.activeRows.length" class="wh-pc-list">
                <WarehousePcRow
                  v-for="d in wh.activeRows"
                  :key="d.no"
                  :d="d"
                  :can-select="wh.canSelect(d)"
                  :checked="wh.isChecked(d.no)"
                  @toggle-sel="onBulkToggle"
                  @action="onRowAction"
                />
              </div>
              <button
                type="button"
                class="wh-pc-entered-fold"
                data-wh-entered-toggle
                @click="wh.toggleEnteredOpen()"
              >
                <span><b>已录入（{{ wh.enteredRows.length }}）</b></span>
                <em>{{ wh.enteredOpen ? '收起 ↑' : '展开查看 ↓' }}</em>
              </button>
              <div v-if="wh.enteredOpen && wh.enteredRows.length" class="wh-pc-list">
                <WarehousePcRow
                  v-for="d in wh.enteredRows"
                  :key="d.no"
                  :d="d"
                  :can-select="wh.canSelect(d)"
                  :checked="wh.isChecked(d.no)"
                  @toggle-sel="onBulkToggle"
                  @action="onRowAction"
                />
              </div>
            </template>
            <div v-else class="wh-pc-list">
              <WarehousePcRow
                v-for="d in wh.filteredRows"
                :key="d.no"
                :d="d"
                :can-select="wh.canSelect(d)"
                :checked="wh.isChecked(d.no)"
                @toggle-sel="onBulkToggle"
                @action="onRowAction"
              />
            </div>
          </div>

          <div class="wh-pc-card wh-pc-summary">
            <div class="wh-pc-card-head">
              <div><h3>本日核对（只读）</h3></div>
            </div>
            <button type="button" class="wh-pc-entered-fold" data-wh-flow-toggle @click="wh.toggleExtra('flow')">
              <span><b>本日仓库流水（{{ wh.flows.length }} 个节点）</b></span>
              <em>{{ wh.flowOpen ? '收起 ↑' : '展开查看 ↓' }}</em>
            </button>
            <section v-if="wh.flowOpen" class="wh-pc-flow-wrap" data-wh-flow-card>
              <div class="tablewrap">
                <table style="min-width: 760px">
                  <thead>
                    <tr><th>编码</th><th>仓库 / 类型</th><th>流入（件）</th><th>流出（件）</th><th>净额（件）</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="f in wh.flows" :key="f.code">
                      <td class="num">{{ f.code || '—' }}</td>
                      <td><b>{{ f.name }}</b><div class="small muted">{{ f.type || '' }} · {{ f.code || '' }}</div></td>
                      <td class="num">{{ f.in }}</td>
                      <td class="num">{{ f.out }}</td>
                      <td class="num">{{ f.net }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <button type="button" class="wh-pc-entered-fold" data-wh-void-toggle @click="wh.toggleExtra('void')">
              <span><b>已作废（{{ wh.voidedLogs.length }} 张）</b></span>
              <em>{{ wh.voidOpen ? '收起 ↑' : '展开查看 ↓' }}</em>
            </button>
            <section v-if="wh.voidOpen" class="wh-pc-void-wrap" data-wh-void-list>
              <div class="tablewrap">
                <table style="min-width: 820px">
                  <thead>
                    <tr><th>单号</th><th>方向</th><th>流向</th><th>数量</th><th>作废原因</th><th>确认 / 作废</th></tr>
                  </thead>
                  <tbody>
                    <template v-if="wh.voidedLogs.length">
                      <tr v-for="d in wh.voidedLogs" :key="d.no">
                        <td class="num">{{ d.no }}</td>
                        <td>{{ d.dir }}</td>
                        <td>{{ d.from }} → {{ d.to }}</td>
                        <td class="num">{{ d.qty }}</td>
                        <td>{{ d.voidReason || '—' }}</td>
                        <td>{{ d.confirmBy }} / 作废 {{ d.voidBy || '—' }}{{ d.voidAt ? ' ' + d.voidAt : '' }}</td>
                      </tr>
                    </template>
                    <tr v-else><td colspan="6" class="empty">没有已作废流水</td></tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      </template>

      <WarehouseSheet
        v-if="wh.sheet"
        pc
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

      <div v-if="rtModal" class="rt-modal-mask" @click.self="closeConfirmModal">
        <div class="rt-modal" role="dialog" aria-modal="true" aria-label="确认退货" data-rt="confirm-modal">
          <div class="rt-modal-head">
            <h3>确认退货 {{ rtModal.no }}</h3>
            <button type="button" class="rt-modal-x" aria-label="关闭" @click="closeConfirmModal">×</button>
          </div>
          <div class="rt-modal-body">
            <div class="rt-kv"><span>原任务</span><b>{{ rtModal.taskNo }} · {{ rtModal.ws }} · {{ rtModal.product }}</b></div>
            <div class="rt-kv"><span>退货数量</span><b>{{ rtModal.qty }} 件</b></div>
            <div class="rt-kv"><span>退货原因</span><b>{{ rtModal.reason }}</b></div>
            <div class="rt-kv">
              <span>原物流</span><b>{{ rtModal.originalLogNo || '—' }}（{{ rtModal.originalWmsLabel || '—' }}）</b>
            </div>
            <div v-if="rtModal.wmsOfflineRequired" class="rt-modal-warn">
              原完工物流已录入 WMS，必须登记线下冲减结果和备注后才能确认退货。
            </div>
            <template v-if="rtModal.wmsOfflineRequired">
              <label for="rt_result">线下冲减结果（必选）</label>
              <select id="rt_result" v-model="rtResult">
                <option value="">请选择线下冲减结果</option>
                <option v-for="x in rtResultOptions" :key="x" :value="x">{{ x }}</option>
              </select>
              <label for="rt_note">线下冲减备注（必填）</label>
              <input id="rt_note" v-model="rtNote" maxlength="255" placeholder="如：已在 WMS 手工冲减 20 件，单据号…" />
            </template>
            <template v-else>
              <label for="rt_note_opt">确认备注（可选）</label>
              <input id="rt_note_opt" v-model="rtNote" maxlength="255" placeholder="如：实物已退回板包线边暂存区" />
            </template>
          </div>
          <div class="rt-modal-foot">
            <button type="button" class="btn" :disabled="rtBusy" @click="closeConfirmModal">取消</button>
            <button type="button" class="btn primary" :disabled="rtBusy" data-rt="confirm-submit" @click="submitConfirm">
              {{ rtBusy ? '确认中…' : '确认退货' }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="rtRejectModal" class="rt-modal-mask" @click.self="closeRejectModal">
        <div class="rt-modal" role="dialog" aria-modal="true" aria-label="驳回退货单" data-rt="reject-modal">
          <div class="rt-modal-head">
            <h3>驳回退货单 {{ rtRejectModal.no }}</h3>
            <button type="button" class="rt-modal-x" aria-label="关闭" @click="closeRejectModal">×</button>
          </div>
          <div class="rt-modal-body">
            <div class="rt-kv"><span>原任务</span><b>{{ rtRejectModal.taskNo }} · {{ rtRejectModal.ws }} · {{ rtRejectModal.product }}</b></div>
            <div class="rt-kv"><span>退货数量</span><b>{{ rtRejectModal.qty }} 件</b></div>
            <div class="rt-kv"><span>退货原因</span><b>{{ rtRejectModal.reason }}</b></div>
            <div class="rt-modal-warn">
              仅待确认的退货单可驳回；驳回后释放占用的可退数量，退货单标记“已取消”。品质同步生成的品质异常保留，需品质撤回或主管关闭。
            </div>
            <label for="rt_reject_reason">驳回原因（必填）</label>
            <input
              id="rt_reject_reason"
              v-model="rtRejectReason"
              maxlength="200"
              placeholder="如：实物与退货单不符 / 数量有误"
              data-rt="reject-reason"
            />
          </div>
          <div class="rt-modal-foot">
            <button type="button" class="btn" :disabled="rtRejectBusy" @click="closeRejectModal">取消</button>
            <button
              type="button"
              class="btn primary"
              :disabled="rtRejectBusy"
              data-rt="reject-submit"
              @click="submitReject"
            >{{ rtRejectBusy ? '驳回中…' : '确认驳回' }}</button>
          </div>
        </div>
      </div>

      <div v-if="wh.toastMsg" class="wh-pc-toast">{{ wh.toastMsg }}</div>
      <div v-if="rtMsg" class="wh-pc-toast rt-wh-toast">{{ rtMsg }}</div>
    </div>
  </PcShell>
</template>

<style scoped>
.wh-pc-toast {
  position: fixed;
  left: 50%;
  bottom: 32px;
  transform: translateX(-50%);
  max-width: min(560px, calc(100vw - 48px));
  padding: 10px 16px;
  border-radius: 12px;
  background: #0f1e36;
  color: #fff;
  font-size: 13px;
  line-height: 1.5;
  z-index: 400;
  box-shadow: 0 10px 30px rgba(10, 30, 65, 0.3);
}
</style>