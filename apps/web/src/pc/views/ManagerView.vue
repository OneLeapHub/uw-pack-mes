<script setup lang="ts">
import PcShell from '../components/PcShell.vue';
import { useManagerWorkbench } from '@/shared/composables/useManagerWorkbench';

const {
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
} = useManagerWorkbench();
</script>

<template>
  <PcShell :role-name="roleName" mode-text="PC">
    <div v-if="loading" class="mgr-loading">正在加载主管工作台数据…</div>
    <div v-else-if="loadError" class="mgr-app">
      <div class="mgr-empty">
        <b>主管工作台加载失败</b><span>{{ loadError }}</span>
        <div class="mgr-empty-actions"><button class="btn sm primary" type="button" @click="load">重试</button></div>
      </div>
    </div>
    <div v-else-if="ov" class="mgr-app">
      <section class="mgr-hero">
        <div class="mgr-hero-main">
          <div class="mgr-eyebrow">主管 PC 工作台 · 生产运营</div>
          <h2>{{ subTitle }}</h2>
          <div class="mgr-hero-sub">{{ ov.user.name }} · 主管 · 业务日期 {{ ov.bizDate.slice(5) }} · 数据截至 {{ ov.now }}</div>
        </div>
        <div class="mgr-hero-actions">
          <button type="button" class="mgr-hero-btn light" @click="openNewSchedule()">＋ 新建排产单</button>
          <button type="button" class="mgr-hero-btn ghost" @click="gotoExceptions('未关闭')">
            未关闭异常{{ metrics.openExc ? ` · ${metrics.openExc}` : '' }}
          </button>
        </div>
      </section>
      <nav class="mgr-tabs" aria-label="主管功能导航">
        <button
          v-for="t in tabDefs"
          :key="t.k"
          type="button"
          class="mgr-tab"
          :class="{ on: activeTab === t.k }"
          @click="setTab(t.k)"
        >
          <span>{{ t.label }}</span>
          <span v-if="t.badge" class="mgr-tab-badge">{{ t.badge }}</span>
        </button>
      </nav>

      <!-- ================= 工作台 ================= -->
      <template v-if="activeTab === 'work' && d">
        <div class="mgr-kpis">
          <div class="mgr-kpi todo" role="button" tabindex="0" @click="gotoSchedules('待接收')" @keydown.enter="gotoSchedules('待接收')">
            <div class="mgr-kpi-k">待接收排产</div>
            <div class="mgr-kpi-v num">{{ metrics.pendingSched }}</div>
            <div class="mgr-kpi-d">{{ metrics.pendingSched ? '已下发待班组长接收 · 点击查看' : '暂无待接收排产' }}</div>
          </div>
          <div class="mgr-kpi" role="button" tabindex="0" @click="gotoSchedules()" @keydown.enter="gotoSchedules()">
            <div class="mgr-kpi-k">在产排产</div>
            <div class="mgr-kpi-v num">{{ metrics.activeSched }}</div>
            <div class="mgr-kpi-d">已接收/执行中 · 草稿/退回 {{ metrics.draftSched }}</div>
          </div>
          <div class="mgr-kpi">
            <div class="mgr-kpi-k">计划达成率</div>
            <div class="mgr-kpi-v num">{{ d.planRate.toFixed(1) }}%</div>
            <div class="mgr-kpi-d">合格 {{ d.qualified }} / 计划 {{ d.plan }} 件</div>
          </div>
          <div class="mgr-kpi" :class="metrics.openExc ? 'warn' : ''" role="button" tabindex="0" @click="gotoExceptions('未关闭')" @keydown.enter="gotoExceptions('未关闭')">
            <div class="mgr-kpi-k">未关闭异常</div>
            <div class="mgr-kpi-v num">{{ metrics.openExc }}</div>
            <div class="mgr-kpi-d">异常记录共 {{ exceptions.length }} 条{{ metrics.openExc ? ' · 点击处理' : '' }}</div>
          </div>
        </div>

        <div class="mgr-grid mgr-grid-top">
          <div class="mgr-stack">
            <section class="mgr-card">
              <div class="mgr-card-head">
                <div><h3>待办工作台</h3></div>
                <button class="mgr-link" type="button" @click="gotoExceptions('全部')">异常处理 →</button>
              </div>
              <div class="mgr-todo-list">
                <div class="mgr-todo-chips mgr-chips" role="tablist" aria-label="待办分类">
                  <button
                    v-for="c in todoChips"
                    :key="c.k"
                    type="button"
                    class="mgr-chip"
                    :class="{ on: todoKind === c.k }"
                    :data-mgr-todo-kind="c.k"
                    :data-mgr-todo-count="c.n"
                    @click="setTodoKind(c.k)"
                  >
                    {{ c.label }}<i>{{ c.n }}</i>
                  </button>
                </div>

                <div v-if="!todoTotal" class="mgr-empty">
                  <b>当前没有待办</b>
                  <span>待接收/已退回排产、待补绑工单、交期风险和未关闭异常均已处理。</span>
                </div>
                <template v-else>
                  <!-- 异常 -->
                  <template v-if="todoKind === 'all' || todoKind === 'exception'">
                    <div
                      v-for="e in openExs.slice(0, 2)"
                      v-show="todoKind === 'all' || todoKind === 'exception'"
                      :key="e.no"
                      class="mgr-todo-item"
                      data-mgr-todo="exception"
                      :data-no="e.no"
                    >
                      <div class="mgr-todo-main">
                        <div class="mgr-todo-tag exc">异常</div>
                        <div>
                          <b>{{ e.no }} · {{ e.type }}异常</b>
                          <span>{{ e.taskNo || e.orderNo || '—' }}{{ e.product ? ` · ${productName(e.product)}` : '' }} · 影响 {{ e.impact || 0 }} 件</span>
                          <em>{{ e.note || '—' }}</em>
                        </div>
                      </div>
                      <div class="mgr-actions">
                        <button class="btn sm" type="button" @click="openScheduleModal('closeException', e.no)">关闭异常</button>
                      </div>
                    </div>
                    <button
                      v-if="(todoKind === 'all' || todoKind === 'exception') && openExs.length > 2"
                      type="button"
                      class="mgr-todo-more"
                      data-mgr-todo-more="exception"
                      @click="gotoExceptions('未关闭')"
                    >
                      另有 {{ openExs.length - 2 }} 条未关闭异常，查看全部异常 →
                    </button>
                    <div v-if="todoKind === 'exception' && !openExs.length" class="mgr-empty">
                      <b>当前“异常”分类没有待办</b>
                      <span>可切换到其他分类查看，稍后刷新会自动更新。</span>
                    </div>
                  </template>

                  <!-- 风险 -->
                  <template v-if="todoKind === 'all' || todoKind === 'risk'">
                    <div
                      v-for="x in risks.slice(0, 2)"
                      :key="x.no"
                      class="mgr-todo-item"
                      data-mgr-todo="risk"
                      :data-no="x.no"
                    >
                      <div class="mgr-todo-main">
                        <div class="mgr-todo-tag risk">交期{{ x.risk }}</div>
                        <div>
                          <b>{{ x.no }} · {{ productName(x.product) }}</b>
                          <span>{{ x.ws }}车间 · 已合格 {{ x.qualified }} / {{ x.qty }} 件 · 交期 {{ x.due }} · {{ x.detail }}</span>
                        </div>
                      </div>
                      <div class="mgr-actions">
                        <button class="btn sm" type="button" @click="gotoOrder(x.no)">查看工单</button>
                      </div>
                    </div>
                    <div v-if="risks.length > 2" class="mgr-todo-note">
                      <span>另有 {{ risks.length - 2 }} 张交期风险工单</span>
                      <button type="button" class="mgr-link" @click="gotoOrder('')">查看全部工单 →</button>
                    </div>
                    <div v-if="todoKind === 'risk' && !risks.length" class="mgr-empty">
                      <b>当前“风险”分类没有待办</b>
                      <span>可切换到其他分类查看，稍后刷新会自动更新。</span>
                    </div>
                  </template>

                  <!-- 排产 -->
                  <template v-if="todoKind === 'all' || todoKind === 'schedule'">
                    <div
                      v-for="s in returnedScheds.slice(0, 2)"
                      :key="`ret-${s.no}`"
                      class="mgr-todo-item"
                      data-mgr-todo="returned"
                      :data-no="s.no"
                    >
                      <div class="mgr-todo-main">
                        <div class="mgr-todo-tag change">已退回</div>
                        <div>
                          <b>{{ s.no }} · {{ s.order || '手动排产' }} · {{ productName(s.product) }}</b>
                          <span>{{ s.ws }}车间 · {{ s.qty }} 件 · 交期 {{ s.due }} · 退回原因：{{ s.returnReason || '未填写' }}</span>
                        </div>
                      </div>
                      <div class="mgr-actions">
                        <button class="btn sm primary" type="button" @click="gotoSchedules('已退回')">去处理</button>
                      </div>
                    </div>
                    <div v-if="returnedScheds.length > 2" class="mgr-todo-note">
                      <span>另有 {{ returnedScheds.length - 2 }} 张已退回排产</span>
                      <button type="button" class="mgr-link" @click="gotoSchedules('已退回')">查看全部 →</button>
                    </div>
                    <div
                      v-for="s in pendingScheds.slice(0, 2)"
                      :key="`pen-${s.no}`"
                      class="mgr-todo-item"
                      data-mgr-todo="pending"
                      :data-no="s.no"
                    >
                      <div class="mgr-todo-main">
                        <div class="mgr-todo-tag sched">待接收</div>
                        <div>
                          <b>{{ s.no }} · {{ s.order || '手动排产' }}{{ !s.order && s.status === '待接收' ? '（未绑工单）' : '' }} · {{ productName(s.product) }}</b>
                          <span>{{ s.ws }}车间 · {{ s.qty }} 件 · 交期 {{ s.due }} · 等待班组长 {{ s.receiver || '—' }} 接收</span>
                        </div>
                      </div>
                      <div class="mgr-actions">
                        <button class="btn sm" type="button" @click="gotoSchedules('待接收')">查看排产</button>
                      </div>
                    </div>
                    <div v-if="pendingScheds.length > 2" class="mgr-todo-note">
                      <span>另有 {{ pendingScheds.length - 2 }} 张待接收排产</span>
                      <button type="button" class="mgr-link" @click="gotoSchedules('待接收')">查看全部 →</button>
                    </div>
                    <div
                      v-for="s in unbindScheds.slice(0, 2)"
                      :key="`bind-${s.no}`"
                      class="mgr-todo-item"
                      data-mgr-todo="bind"
                      :data-no="s.no"
                    >
                      <div class="mgr-todo-main">
                        <div class="mgr-todo-tag bind">待补绑</div>
                        <div>
                          <b>{{ s.no }} · 手动排产 · {{ productName(s.product) }}</b>
                          <span>{{ s.ws }}车间 · {{ s.qty }} 件 · 交期 {{ s.due }} · 未绑金蝶工单{{ s.noOrderReason || s.remark ? ` · ${s.noOrderReason || s.remark}` : '' }}</span>
                        </div>
                      </div>
                      <div class="mgr-actions">
                        <button class="btn sm" type="button" @click="openScheduleModal('bind', s.no)">补绑工单</button>
                      </div>
                    </div>
                    <div v-if="unbindScheds.length > 2" class="mgr-todo-note">
                      <span>另有 {{ unbindScheds.length - 2 }} 张待补绑排产</span>
                      <button type="button" class="mgr-link" @click="gotoSchedules('全部')">去排产单查看 →</button>
                    </div>
                    <div v-if="todoKind === 'schedule' && !schedTodoCount" class="mgr-empty">
                      <b>当前“排产”分类没有待办</b>
                      <span>可切换到其他分类查看，稍后刷新会自动更新。</span>
                    </div>
                  </template>
                </template>
              </div>
            </section>

            <section class="mgr-card">
              <div class="mgr-card-head">
                <div><h3>车间执行快照</h3></div>
                <button class="mgr-link" type="button" @click="gotoSchedules()">排产管理 →</button>
              </div>
              <div class="mgr-ws-grid">
                <div v-for="w in wsCards" :key="w.code" class="mgr-ws-card">
                  <template v-if="w.sch">
                    <div class="mgr-ws-top">
                      <div>
                        <span class="mgr-ws-tag">{{ w.name }}车间</span>
                        <h4>{{ w.sch.order || '手动排产' }} · {{ productName(w.sch.product) }}</h4>
                      </div>
                      <span class="pill" :class="statusCls(w.sch.status)">{{ w.sch.status }}</span>
                      <span v-if="w.pend" class="mgr-mini-badge">待接收 {{ w.pend }}</span>
                    </div>
                    <div class="mgr-progress"><i :style="{ width: `${pctOf(w.sch.qualified, w.sch.qty)}%` }"></i></div>
                    <div class="mgr-order-nums">
                      <span><b>{{ w.sch.qualified }}</b> / {{ w.sch.qty }} 件 合格</span>
                      <span>排产单 {{ w.sch.no }}</span>
                    </div>
                    <div class="mgr-route">
                      <span
                        v-for="st in w.sch.routeSteps"
                        :key="st.processCode"
                        class="mgr-rstep"
                        :class="stepCls(st.state)"
                        :title="`${st.process} · ${st.state} · 合格 ${st.qualified}/${w.sch.qty}`"
                      >{{ st.process }}</span>
                    </div>
                    <div class="mgr-ws-foot">
                      <span>任务 {{ w.sch.taskCount }} 个 · 交期 {{ w.sch.due }}{{ w.activeCnt > 1 ? ` · 在产 ${w.activeCnt} 张` : '' }}</span>
                      <button class="mgr-link" type="button" @click="gotoSchedules()">查看排产 →</button>
                    </div>
                  </template>
                  <template v-else>
                    <div class="mgr-ws-top">
                      <div>
                        <span class="mgr-ws-tag">{{ w.name }}车间</span>
                        <h4>暂无执行中排产</h4>
                      </div>
                      <span v-if="w.pend" class="mgr-mini-badge">待接收 {{ w.pend }}</span>
                    </div>
                    <div class="mgr-ws-empty">当前没有已接收或执行中的排产单，下发并等班组长接收后会出现在这里。</div>
                    <button class="mgr-link" type="button" @click="gotoSchedules()">去排产管理 →</button>
                  </template>
                </div>
              </div>
            </section>
          </div>

          <div class="mgr-stack">
            <section class="mgr-card">
              <div class="mgr-card-head"><div><h3>在产工单 / 交期风险</h3></div></div>
              <div v-if="!d.order" class="mgr-empty">
                <b>暂无在产工单</b><span>工单池为空或排产尚未释放。</span>
              </div>
              <div v-else class="mgr-order-risk">
                <div class="mgr-order-head">
                  <div>
                    <span class="mgr-eyebrow">重点关注工单</span>
                    <b>{{ d.order.no }}</b>
                    <span>{{ productName(d.order.product) }} · {{ d.order.ws }}</span>
                  </div>
                  <span class="mgr-risk-pill" :class="riskPillCls(d.risk)">{{ d.risk === '无法预计' ? '无法预计' : `${d.risk}风险` }}</span>
                </div>
                <div class="mgr-progress"><i :style="{ width: `${Math.max(0, Math.min(100, d.orderRate))}%` }"></i></div>
                <div class="mgr-order-nums">
                  <span><b>{{ d.orderQualified }}</b> / {{ d.order.qty }} 件 合格</span>
                  <span>交期 {{ d.order.due }} · 剩余 {{ d.orderRemain }} 件</span>
                </div>
                <div class="mgr-risk-note">交期风险：<b>{{ d.risk }}</b> · {{ d.riskDetail }}</div>
                <div v-if="riskOthers.length" class="mgr-risk-others">
                  <div class="mgr-risk-others-head">
                    <div class="mgr-risk-others-title">其余在产工单</div>
                    <div class="mgr-pager-tools">
                      <span class="mgr-pager-pill">{{ riskOtherStart }}-{{ riskOtherEnd }} / {{ riskOthers.length }} 条</span>
                      <div v-if="riskOtherPageCount > 1" class="mgr-pager">
                        <button
                          type="button"
                          class="mgr-page-btn"
                          :disabled="riskOtherPageSafe <= 1"
                          aria-label="在产工单上一页"
                          @click="goRiskOtherPage(-1)"
                        >‹</button>
                        <span>{{ riskOtherPageSafe }} / {{ riskOtherPageCount }}</span>
                        <button
                          type="button"
                          class="mgr-page-btn"
                          :disabled="riskOtherPageSafe >= riskOtherPageCount"
                          aria-label="在产工单下一页"
                          @click="goRiskOtherPage(1)"
                        >›</button>
                      </div>
                    </div>
                  </div>
                  <div
                    v-for="(x, i) in riskOtherRows"
                    :key="`${x.no}-${x.product}-${x.ws}-${i}`"
                    class="mgr-risk-row"
                    :data-order="x.no"
                  >
                    <div>
                      <b>{{ x.no }}</b>
                      <span>{{ productName(x.product) }} · {{ x.ws }}</span>
                    </div>
                    <div class="mgr-risk-row-mid">
                      <span>{{ x.qualified }} / {{ x.qty }} 件 合格</span>
                      <span>交期 {{ x.due }}</span>
                    </div>
                    <span class="mgr-risk-pill" :class="riskPillCls(x.risk)">{{ x.risk }}</span>
                  </div>
                </div>
              </div>
            </section>

            <section class="mgr-card">
              <div class="mgr-card-head"><div><h3>今日现场</h3></div></div>
              <div class="mgr-dist">
                <span v-for="st in STATUS_ORDER" :key="st" class="mgr-dist-chip">{{ st }} <b>{{ ov.taskStatusCounts[st] || 0 }}</b></span>
              </div>
              <div class="mgr-mini-metrics">
                <div>
                  <span>{{ d.hourIsCurrent ? '当前小时达成' : '最近小时达成' }}</span>
                  <b>{{ d.hourRate == null ? '—' : `${d.hourRate.toFixed(0)}%` }}</b>
                  <small>{{ d.hourLabel }} · {{ d.hourQty }} 件</small>
                </div>
                <div>
                  <span>瓶颈工序</span>
                  <b>{{ d.bottleneck ? d.bottleneck.process : '—' }}</b>
                  <small>{{ d.bottleneck ? `${d.bottleneck.ws} · 在制 ${d.bottleneck.wip}` : '暂无在制' }}</small>
                </div>
                <div>
                  <span>次品率</span>
                  <b>{{ d.defectRate.toFixed(1) }}%</b>
                  <small>累计次品 {{ d.defect }} 件</small>
                </div>
              </div>
            </section>
          </div>
        </div>
      </template>

      <!-- ================= 工单池 ================= -->
      <template v-else-if="activeTab === 'orders'">
        <div class="mgr-kpis">
          <div class="mgr-kpi">
            <div class="mgr-kpi-k">工单数</div>
            <div class="mgr-kpi-v num">{{ orders.length }}</div>
            <div class="mgr-kpi-d">金蝶云星空只读</div>
          </div>
          <div class="mgr-kpi">
            <div class="mgr-kpi-k">计划总量</div>
            <div class="mgr-kpi-v num">{{ ordersPlanTotal }}</div>
            <div class="mgr-kpi-d">件</div>
          </div>
          <div class="mgr-kpi">
            <div class="mgr-kpi-k">已排量</div>
            <div class="mgr-kpi-v num">{{ ordersScheduledTotal }}</div>
            <div class="mgr-kpi-d">不含草稿与已撤回</div>
          </div>
          <div class="mgr-kpi">
            <div class="mgr-kpi-k">最近同步</div>
            <div class="mgr-kpi-v num">{{ lastSyncAt }}</div>
            <div class="mgr-kpi-d">定时拉取 + 手动刷新</div>
          </div>
        </div>
        <section class="mgr-card">
          <div class="mgr-card-head">
            <div><h3>工单池</h3></div>
            <div class="mgr-actions">
              <button class="btn primary" type="button" :disabled="syncing" @click="refreshKingdeeOrders">
                {{ syncing ? '同步中…' : '手动刷新' }}
              </button>
            </div>
          </div>
          <div class="mgr-toolbar">
            <div class="mgr-chips">
              <button
                v-for="w in ['', '超焊', '板包']"
                :key="w"
                class="mgr-chip"
                :class="{ on: orderWs === w }"
                type="button"
                @click="setOrderWs(w)"
              >{{ w || '全部车间' }}</button>
            </div>
            <div class="mgr-toolbar-right">
              <form class="mgr-search" @submit.prevent="applySearch">
                <input v-model="searchDraft" placeholder="搜索工单号 / 产品 / 车间 / 状态" aria-label="搜索当前页数据" />
                <button class="btn sm" type="submit">筛选</button>
                <button v-if="q" class="btn sm" type="button" @click="clearQuery">清除</button>
              </form>
              <div class="mgr-pager-tools">
                <span class="mgr-pager-pill">{{ ordersSorted.length }} / {{ orderBase.length }} 条</span>
                <div v-if="orderPageCount > 1" class="mgr-pager">
                  <button
                    type="button"
                    class="mgr-page-btn"
                    :disabled="orderPageSafe <= 1"
                    aria-label="工单池上一页"
                    @click="goOrderPage(-1)"
                  >‹</button>
                  <span>{{ orderPageSafe }} / {{ orderPageCount }}</span>
                  <button
                    type="button"
                    class="mgr-page-btn"
                    :disabled="orderPageSafe >= orderPageCount"
                    aria-label="工单池下一页"
                    @click="goOrderPage(1)"
                  >›</button>
                </div>
              </div>
            </div>
          </div>
          <div v-if="ov.sync.message" class="mgr-sync-msg" :class="{ err: ov.sync.status === 'failed' }">{{ ov.sync.message }}</div>
          <div class="mgr-tablewrap">
            <table class="mgr-table">
              <thead>
                <tr>
                  <th>工单号</th><th>产品</th><th>车间</th><th>计划数</th><th>已排</th><th>草稿占用</th>
                  <th>剩余可排</th><th>交期</th><th>金蝶状态</th><th>来源</th><th>同步时间</th><th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="o in ordersPaged" :key="o.key">
                  <td class="num"><b>{{ o.no }}</b></td>
                  <td>{{ productName(o.product) }}</td>
                  <td><span class="mgr-ws-tag sm">{{ o.ws }}</span></td>
                  <td class="num">{{ o.qty }}</td>
                  <td class="num">{{ o.scheduledQty }}</td>
                  <td class="num">{{ o.draftQty ? o.draftQty : '—' }}</td>
                  <td class="num"><b>{{ o.remain }}</b></td>
                  <td class="num">
                    {{ o.due }}<template v-if="orderDueInfo(o)"> <span class="mgr-due-tag" :class="orderDueInfo(o)?.cls" :data-mgr-due="orderDueInfo(o)?.key">{{ orderDueInfo(o)?.label }}</span></template>
                  </td>
                  <td><span class="pill" :class="statusCls(o.status === '待排产' && o.scheduledQty > 0 ? '已排产' : o.status)">{{ o.status === '待排产' && o.scheduledQty > 0 ? '已排产' : o.status }}</span></td>
                  <td>{{ o.source }}</td>
                  <td class="num">{{ o.syncedAt || '—' }}</td>
                  <td>
                    <button
                      v-if="o.remain > 0"
                      class="btn sm primary"
                      type="button"
                      :data-mgr-go-schedule="o.no"
                      :data-order-key="o.key"
                      :title="`预填剩余可排 ${o.remain} 件`"
                      @click="openNewSchedule(o.key)"
                    >去排产</button>
                    <span v-else class="muted small">已排满</span>
                  </td>
                </tr>
                <tr v-if="!ordersSorted.length">
                  <td v-if="q" colspan="12" class="empty">
                    当前筛选下没有匹配的金蝶工单 · <button class="mgr-link" type="button" @click="clearQuery">清除搜索</button>
                  </td>
                  <td v-else colspan="12" class="empty">当前车间没有金蝶工单</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="orderPageCount > 1" class="mgr-pager-bar">
            <span>第 {{ orderPageSafe }} / {{ orderPageCount }} 页 · 第 {{ orderStart }}-{{ orderEnd }} 条 · 共 {{ ordersSorted.length }} 条（每页 15 条）</span>
            <div class="mgr-pager">
              <button
                type="button"
                class="mgr-page-btn"
                :disabled="orderPageSafe <= 1"
                aria-label="工单池上一页（底部）"
                @click="goOrderPage(-1)"
              >‹</button>
              <span>{{ orderPageSafe }} / {{ orderPageCount }}</span>
              <button
                type="button"
                class="mgr-page-btn"
                :disabled="orderPageSafe >= orderPageCount"
                aria-label="工单池下一页（底部）"
                @click="goOrderPage(1)"
              >›</button>
            </div>
          </div>
          <div v-if="syncLogs.length" class="mgr-sync-logs">
            <h4>最近同步记录</h4>
            <div v-for="(l, i) in syncLogs" :key="i" class="mgr-sync-log">
              <span>{{ l.at }}</span><b>{{ l.result }}</b><p>{{ l.message }}</p>
            </div>
          </div>
        </section>
      </template>

      <!-- ================= 排产单 ================= -->
      <template v-else-if="activeTab === 'schedules'">
        <div class="mgr-kpis">
          <div class="mgr-kpi">
            <div class="mgr-kpi-k">排产单总数</div>
            <div class="mgr-kpi-v num">{{ schedules.length }}</div>
            <div class="mgr-kpi-d">含草稿、执行中与已完成</div>
          </div>
          <div class="mgr-kpi" role="button" tabindex="0" @click="gotoSchedules('待接收')" @keydown.enter="gotoSchedules('待接收')">
            <div class="mgr-kpi-k">待接收</div>
            <div class="mgr-kpi-v num">{{ metrics.pendingSched }}</div>
            <div class="mgr-kpi-d">已下发，等待班组长接收</div>
          </div>
          <div class="mgr-kpi" role="button" tabindex="0" @click="gotoSchedules('执行中')" @keydown.enter="gotoSchedules('执行中')">
            <div class="mgr-kpi-k">执行中</div>
            <div class="mgr-kpi-v num">{{ metrics.inProgressSched }}</div>
            <div class="mgr-kpi-d">已接收并已派工</div>
          </div>
          <div class="mgr-kpi">
            <div class="mgr-kpi-k">草稿 / 退回</div>
            <div class="mgr-kpi-v num">{{ metrics.draftSched }}</div>
            <div class="mgr-kpi-d">需修改或下发</div>
          </div>
        </div>
        <section class="mgr-card">
          <div class="mgr-card-head"><div><h3>排产单</h3></div></div>
          <div class="mgr-toolbar">
            <div class="mgr-chips">
              <button
                v-for="k in SCHED_FILTERS"
                :key="k"
                class="mgr-chip"
                :class="{ on: schedFilter === k }"
                type="button"
                @click="setSchedFilter(k)"
              >{{ k }} <i>{{ schedStatusCount(k) }}</i></button>
            </div>
            <div class="mgr-chips">
              <button
                v-for="w in ['', '超焊', '板包']"
                :key="w"
                class="mgr-chip"
                :class="{ on: schedWs === w }"
                type="button"
                @click="setSchedWs(w)"
              >{{ w || '全部车间' }}</button>
            </div>
          </div>
          <div class="mgr-toolbar mgr-toolbar-sub">
            <form class="mgr-search" @submit.prevent="applySearch">
              <input v-model="searchDraft" placeholder="搜索排产单号 / 工单 / 产品 / 接收人" aria-label="搜索当前页数据" />
              <button class="btn sm" type="submit">筛选</button>
              <button v-if="q" class="btn sm" type="button" @click="clearQuery">清除</button>
            </form>
            <span class="mgr-toolbar-right">
              <span class="mgr-count">
                <template v-if="q">当前筛选命中 <b>{{ schedMatched.length }}</b> / {{ schedBase.length }} 张</template>
                <template v-else>共 <b>{{ schedBase.length }}</b> 张</template>
              </span>
            </span>
          </div>
          <div v-if="schedMatched.length" class="mgr-sched-list">
            <article v-for="s in schedMatched" :key="s.id" class="mgr-sched" :data-schedule="s.no">
              <div class="mgr-sched-head">
                <div class="mgr-sched-id">
                  <span class="mgr-code">{{ s.no }}</span>
                  <span class="pill" :class="statusCls(s.status)">{{ s.status }}</span>
                  <span v-if="s.changed" class="mgr-tag warn">有变更</span>
                  <span v-if="s.priority === '急'" class="mgr-tag danger">急单</span>
                </div>
                <div class="mgr-sched-due">交期 <b>{{ s.due }}</b></div>
              </div>
              <div class="mgr-sched-main">
                <div class="mgr-sched-title">
                  <b>{{ productName(s.product) }}</b>
                  <span>{{ s.qty }} 件 · {{ s.ws }}车间 · {{ s.order ? `工单 ${s.order} · ${s.orderSource || '金蝶工单'}` : '未绑工单 · 手动排产' }}</span>
                </div>
                <div class="mgr-sched-progress">
                  <span><b>{{ s.qualified }}</b> / {{ s.qty }} 件 合格</span>
                  <small>{{ pctOf(s.qualified, s.qty) }}% · 任务 {{ s.taskCount }} 个</small>
                </div>
              </div>
              <div class="mgr-progress"><i :style="{ width: `${pctOf(s.qualified, s.qty)}%` }"></i></div>
              <div class="mgr-route">
                <span
                  v-for="st in s.routeSteps"
                  :key="st.processCode"
                  class="mgr-rstep"
                  :class="stepCls(st.state)"
                  :title="`${st.process} · ${st.state} · 合格 ${st.qualified}/${s.qty}`"
                >{{ st.process }}</span>
              </div>
              <div v-if="s.noOrderReason" class="mgr-reason-line"><b>不绑工单原因</b>{{ s.noOrderReason }}</div>
              <div v-if="s.remark" class="mgr-reason-line"><b>备注</b>{{ s.remark }}</div>
              <div v-if="s.withdrawReason" class="mgr-reason-line muted"><b>撤回</b>{{ s.withdrawReason }}</div>
              <div v-if="s.returnReason" class="mgr-reason-line warn"><b>班组长退回</b>{{ s.returnReason }}</div>
              <div v-if="s.completeReason" class="mgr-reason-line"><b>强制完工原因</b>{{ s.completeReason }}</div>
              <div v-if="s.orderSource === '金蝶后补绑'" class="mgr-reason-line">
                <b>补绑</b>{{ s.order }} · {{ s.bindDifferenceReason || '工单同步后补绑' }}
              </div>
              <div class="mgr-sched-foot">
                <div class="mgr-sched-meta">
                  <span>接收人 <b>{{ s.receiver || '—' }}</b></span>
                  <span v-if="s.receivedBy">已接收 {{ s.receivedBy }} {{ s.receivedAt }}</span>
                  <span v-if="s.completedAt">完工 {{ s.completedBy }} {{ s.completedAt }}</span>
                  <span v-if="schedHint(s)" class="mgr-hint-inline">{{ schedHint(s) }}</span>
                </div>
                <div class="mgr-actions">
                  <template v-if="['草稿', '已退回'].includes(s.status)">
                    <button class="btn sm primary" type="button" @click="releaseSchedule(s.no)">{{ s.status === '已退回' ? '重新下发' : '下发' }}</button>
                    <button class="btn sm" type="button" @click="openEditSchedule(s.no)">修改</button>
                  </template>
                  <button v-if="s.status === '草稿'" class="btn sm danger" type="button" @click="requestDeleteSchedule(s.no)">删除</button>
                  <button
                    v-if="['待接收', '已接收'].includes(s.status)"
                    class="btn sm danger"
                    type="button"
                    :disabled="s.hasTasks"
                    :title="s.hasTasks ? '已派过任务，不能撤回' : undefined"
                    @click="openScheduleModal('withdraw', s.no)"
                  >撤回</button>
                  <button
                    v-if="['已接收', '执行中'].includes(s.status)"
                    class="btn sm primary"
                    type="button"
                    :disabled="!(s.hasTasks && !s.hasOpenTasks)"
                    @click="openScheduleModal('forceComplete', s.no)"
                  >强制完工</button>
                  <button
                    v-if="!s.order && !['已撤回', '已取消', '已完成'].includes(s.status)"
                    class="btn sm"
                    type="button"
                    @click="openScheduleModal('bind', s.no)"
                  >补绑工单</button>
                  <span v-if="!['草稿', '已退回'].includes(s.status) && !['待接收', '已接收', '执行中'].includes(s.status) && (s.order || ['已撤回', '已取消', '已完成'].includes(s.status))" class="muted small">当前状态无可用操作</span>
                </div>
              </div>
            </article>
          </div>
          <div v-else-if="q" class="mgr-empty">
            <b>当前筛选下没有匹配的排产单</b><span>试试清空搜索词或切换状态 / 车间筛选。</span>
            <div class="mgr-empty-actions"><button class="btn sm" type="button" @click="clearQuery">清除搜索</button></div>
          </div>
          <div v-else class="mgr-empty">
            <b>没有符合条件的排产单</b><span>调整筛选条件，或新建一张排产单。</span>
          </div>
        </section>
      </template>

      <!-- ================= 异常处理 ================= -->
      <template v-else-if="activeTab === 'exceptions'">
        <section class="mgr-card">
          <div class="mgr-card-head">
            <div><h3>异常处理</h3></div>
            <div class="mgr-chips">
              <button
                v-for="f in EXC_FILTERS"
                :key="f"
                class="mgr-chip"
                :class="{ on: excFilter === f }"
                type="button"
                @click="setExcFilter(f)"
              >{{ f }} <i>{{ excBaseCount(f) }}</i></button>
            </div>
          </div>
          <div class="mgr-toolbar mgr-toolbar-sub">
            <form class="mgr-search" @submit.prevent="applySearch">
              <input v-model="searchDraft" placeholder="搜索异常单号 / 任务 / 类型 / 说明 / 人员" aria-label="搜索当前页数据" />
              <button class="btn sm" type="submit">筛选</button>
              <button v-if="q" class="btn sm" type="button" @click="clearQuery">清除</button>
            </form>
            <span class="mgr-toolbar-right">
              <span class="mgr-count">
                <template v-if="q">当前筛选命中 <b>{{ excMatched.length }}</b> / {{ excBase.length }} 条</template>
                <template v-else>共 <b>{{ excBase.length }}</b> 条</template>
              </span>
            </span>
          </div>
          <div v-if="excMatched.length" class="mgr-exc-grid">
            <article
              v-for="e in excMatched"
              :key="e.id"
              class="mgr-exc-card"
              :class="{ closed: e.status === '已关闭' }"
              :data-exception="e.no"
            >
              <div class="mgr-exc-head">
                <div>
                  <span class="mgr-code">{{ e.no }}</span>
                  <span class="pill" :class="statusCls(e.status)">{{ e.status }}</span>
                  <span class="mgr-exc-type">{{ e.type }}</span>
                </div>
                <span class="mgr-ap-date">{{ e.date }} {{ e.createdAt || '' }}</span>
              </div>
              <div class="mgr-exc-title">
                <b>{{ e.taskNo ? `任务 ${e.taskNo}` : `工单 ${e.orderNo || '—'}` }} · {{ e.product ? productName(e.product) : '—' }}</b>
                <span>{{ e.process || '—' }}{{ e.orderNo ? ` · 工单 ${e.orderNo}` : '' }}</span>
              </div>
              <div class="mgr-exc-meta">
                <span>影响 <b>{{ e.impact || 0 }}</b> 件</span>
                <span>时长 <b>{{ e.duration || 0 }}</b> 分钟</span>
                <span>上报 {{ e.by || '—' }}</span>
              </div>
              <div class="mgr-reason"><span>异常说明</span><p>{{ e.note || '—' }}</p></div>
              <div v-if="e.status === '已关闭'" class="mgr-exc-foot">
                <span>关闭人 <b>{{ e.closer || '—' }}</b>{{ e.closedAt ? ` · ${e.closedAt}` : '' }}</span>
                <span v-if="e.closeNote">处理说明：{{ e.closeNote }}</span>
              </div>
              <div v-else class="mgr-exc-foot">
                <div class="mgr-actions">
                  <button class="btn sm primary" type="button" @click="openScheduleModal('closeException', e.no)">关闭异常</button>
                </div>
              </div>
            </article>
          </div>
          <div v-else-if="q" class="mgr-empty">
            <b>当前筛选下没有匹配的异常</b><span>试试清空搜索词或切换状态筛选。</span>
            <div class="mgr-empty-actions"><button class="btn sm" type="button" @click="clearQuery">清除搜索</button></div>
          </div>
          <div v-else class="mgr-empty">
            <b>没有符合条件的异常</b><span>切换筛选查看历史异常记录。</span>
          </div>
        </section>
      </template>
    </div>

    <!-- ================= 主管弹层 ================= -->
    <div v-if="modal" class="mgr-modal-mask" @click.self="closeModal">
      <div ref="modalRef" class="mgr-modal" role="dialog" aria-modal="true" aria-labelledby="mgrModalTitle">
        <div class="mgr-modal-head">
          <div><h3 id="mgrModalTitle">{{ modalTitle }}</h3></div>
          <button type="button" class="mgr-x" aria-label="关闭" @click="closeModal">×</button>
        </div>
        <div class="mgr-modal-body">
          <!-- 新建 / 修改排产单 -->
          <template v-if="modal.kind === 'schedule'">
            <div class="mgr-form-grid">
              <label class="full">
                <span>绑定金蝶工单</span>
                <select id="nsOrder" v-model="schedForm.order" @change="onOrderSelect">
                  <option value="">不绑工单（手动排产，需填原因）</option>
                  <option
                    v-for="o in orders"
                    :key="o.key"
                    :value="o.key"
                    :disabled="orderOptionDisabled(o)"
                  >{{ orderOptionText(o) }}</option>
                </select>
              </label>
              <label>
                <span>排产车间</span>
                <select id="nsWs" v-model="schedForm.wsCode">
                  <option v-for="w in WS_LIST" :key="w.code" :value="w.code">{{ w.name }}</option>
                </select>
              </label>
              <label>
                <span>产品料号（选工单自动带出，仍可改选）</span>
                <div class="mgr-combo" id="nsProductCombo">
                  <input type="hidden" id="nsProduct" :value="schedForm.materialCode" />
                  <div class="mgr-combo-control">
                    <input
                      id="nsProductInput"
                      type="text"
                      autocomplete="off"
                      spellcheck="false"
                      :value="productInput"
                      placeholder="输入产品名称或料号关键字"
                      role="combobox"
                      :aria-expanded="comboOpen ? 'true' : 'false'"
                      aria-autocomplete="list"
                      aria-controls="nsProductList"
                      @input="onProductInput"
                      @focus="openCombo"
                      @blur="onProductBlur"
                      @keydown="onProductKey"
                    />
                    <button
                      type="button"
                      class="mgr-combo-caret"
                      aria-label="展开产品列表"
                      tabindex="-1"
                      @mousedown.prevent
                      @click="toggleCombo"
                    >▾</button>
                  </div>
                  <div v-show="comboOpen" class="mgr-combo-list" id="nsProductList" role="listbox">
                    <template v-if="comboItems.length">
                      <button
                        v-for="(p, i) in comboItems"
                        :key="p.code"
                        type="button"
                        class="mgr-combo-item"
                        :class="{ on: p.code === schedForm.materialCode, active: i === comboActive }"
                        role="option"
                        :aria-selected="p.code === schedForm.materialCode ? 'true' : 'false'"
                        :data-code="p.code"
                        @mousedown.prevent
                        @click="pickProduct(p.code)"
                      >
                        <b>{{ p.code }} · {{ p.name }}</b>
                        <span>{{ p.enabled === false ? '已停用' : p.spec || p.unit || '启用' }}</span>
                      </button>
                    </template>
                    <div v-else class="mgr-combo-empty">
                      没有匹配的产品料号<br />换个关键字，或联系管理员先维护产品主数据
                    </div>
                  </div>
                </div>
              </label>
              <label>
                <span>排产数量（件）</span>
                <input id="nsQty" v-model="schedForm.qty" type="number" min="1" step="1" placeholder="大于 0 的整数" />
              </label>
              <label>
                <span>交期</span>
                <input id="nsDue" v-model="schedForm.due" placeholder="如 12-20" />
              </label>
              <label>
                <span>优先级</span>
                <select id="nsPriority" v-model="schedForm.priority">
                  <option value="普通">普通</option>
                  <option value="急">急</option>
                </select>
              </label>
              <label>
                <span>接收班组长</span>
                <input id="nsReceiver" :value="`${scheduleReceiverName(schedForm.wsCode)} 自动指定`" disabled />
              </label>
              <label class="full">
                <span>不绑工单原因（不绑工单时必填）</span>
                <input id="nsReason" v-model="schedForm.noOrderReason" placeholder="如：金蝶工单尚未同步" />
              </label>
              <label class="full">
                <span>备注（选填）</span>
                <input id="nsRemark" v-model="schedForm.remark" placeholder="排产说明、特殊要求等" />
              </label>
            </div>
          </template>

          <!-- 撤回 -->
          <template v-else-if="modal.kind === 'withdraw' && modalSchedule">
            <div class="mgr-modal-info">
              {{ productName(modalSchedule.product) }} · {{ modalSchedule.qty }} 件 · {{ modalSchedule.ws }}车间 · 接收人 {{ modalSchedule.receiver }} · 状态 {{ modalSchedule.status }}
            </div>
            <label class="mgr-field">
              <span>撤回原因（必填）</span>
              <textarea ref="reasonRef" id="mgrReason" v-model="withdrawForm.reason" rows="3" maxlength="200" placeholder="请填写撤回原因，例如排产计划调整…"></textarea>
            </label>
            <div class="mgr-quick-reasons">
              <button v-for="t in WITHDRAW_PRESETS" :key="t" type="button" @click="setReason(t)">{{ t }}</button>
            </div>
          </template>

          <!-- 强制完工 -->
          <template v-else-if="modal.kind === 'forceComplete' && modalSchedule">
            <div class="mgr-modal-info">
              {{ productName(modalSchedule.product) }} · 合格 {{ modalSchedule.qualified }} / {{ modalSchedule.qty }} 件 · 任务 {{ modalSchedule.taskCount }} 个 · {{ modalSchedule.ws }}车间
            </div>
            <label class="mgr-field">
              <span>强制完工原因（必填）</span>
              <textarea ref="reasonRef" id="mgrReason" v-model="forceForm.reason" rows="3" maxlength="200" placeholder="请说明为何未全部完成仍需结单…"></textarea>
            </label>
            <div class="mgr-quick-reasons">
              <button v-for="t in FORCE_PRESETS" :key="t" type="button" @click="setReason(t)">{{ t }}</button>
            </div>
          </template>

          <!-- 补绑工单 -->
          <template v-else-if="modal.kind === 'bind' && modalSchedule">
            <div class="mgr-modal-info">
              {{ productName(modalSchedule.product) }} · {{ modalSchedule.qty }} 件 · {{ modalSchedule.ws }}车间 · 当前状态 {{ modalSchedule.status }}
            </div>
            <label class="mgr-field">
              <span>选择金蝶工单</span>
              <select id="mgrBindOrder" v-model="bindForm.orderKey" :disabled="!bindCandidates.length">
                <template v-if="bindCandidates.length">
                  <option v-for="o in bindCandidates" :key="o.key" :value="o.key">
                    {{ o.no }} · {{ o.ws }} · {{ productName(o.product) }} · 计划 {{ o.qty }} · 当前可排 {{ o.remain }} · 交期 {{ o.due }}
                  </option>
                </template>
                <option v-else value="">暂无可补绑金蝶工单</option>
              </select>
            </label>
            <label class="mgr-field">
              <span>差异/补绑原因（排产数量超过工单当前可排量时必填）</span>
              <input id="mgrBindReason" v-model="bindForm.diffReason" maxlength="120" placeholder="如：金蝶工单数量尚未更新…" />
            </label>
          </template>

          <!-- 关闭异常 -->
          <template v-else-if="modal.kind === 'closeException' && modalException">
            <div class="mgr-modal-info">
              {{ modalException.type }}异常 · {{ modalException.taskNo || modalException.orderNo || '—' }} · 影响 {{ modalException.impact || 0 }} 件 · {{ modalException.duration }} 分钟<br />
              说明：{{ modalException.note || '—' }}
            </div>
            <label class="mgr-field">
              <span>处理说明（选填）</span>
              <textarea ref="reasonRef" id="mgrReason" v-model="excForm.note" rows="3" maxlength="200" placeholder="如：已更换焊头并复检合格…"></textarea>
            </label>
            <div class="mgr-quick-reasons">
              <button v-for="t in CLOSE_PRESETS" :key="t" type="button" @click="setReason(t)">{{ t }}</button>
            </div>
          </template>
        </div>
        <div class="mgr-modal-foot">
          <template v-if="modal.kind === 'schedule'">
            <button type="button" class="btn" @click="closeModal">取消</button>
            <button type="button" class="btn primary" @click="submitSchedule">{{ editingSchedule ? '保存修改' : '建排产单' }}</button>
          </template>
          <template v-else-if="modal.kind === 'withdraw'">
            <button type="button" class="btn" @click="closeModal">取消</button>
            <button type="button" class="btn danger" @click="submitWithdraw">确认撤回</button>
          </template>
          <template v-else-if="modal.kind === 'forceComplete'">
            <button type="button" class="btn" @click="closeModal">取消</button>
            <button type="button" class="btn danger" @click="submitForceComplete">强制完工</button>
          </template>
          <template v-else-if="modal.kind === 'bind'">
            <button type="button" class="btn" @click="closeModal">取消</button>
            <button type="button" class="btn primary" :disabled="!bindCandidates.length" @click="submitBind">确认补绑</button>
          </template>
          <template v-else-if="modal.kind === 'closeException'">
            <button type="button" class="btn" @click="closeModal">取消</button>
            <button type="button" class="btn primary" @click="submitCloseException">确认关闭</button>
          </template>
        </div>
      </div>
    </div>

    <!-- 确认框 -->
    <div v-if="confirm" class="mgr-confirm-mask">
      <div class="mgr-confirm-card" role="dialog" aria-modal="true" :aria-label="confirm.title">
        <h3>{{ confirm.title }}</h3>
        <p>{{ confirm.msg }}</p>
        <div class="mgr-confirm-acts">
          <button type="button" class="btn" @click="confirm = null">取消</button>
          <button type="button" class="btn primary" :disabled="confirmBusy" @click="confirmOk">{{ confirm.okText }}</button>
        </div>
      </div>
    </div>

    <div class="mgr-toast" :class="{ on: !!toastMsg }" role="status" aria-live="polite">{{ toastMsg }}</div>
  </PcShell>
</template>
