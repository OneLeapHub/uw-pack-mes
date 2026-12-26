<script setup lang="ts">
import { computed } from 'vue';
import type { WarehouseBatch, WarehouseLog } from '@/shared/api/warehouse';
import {
  WH_DIFF_REASONS,
  WH_REJECT_REASONS,
  WH_VOID_REASONS,
  whDirCls,
  whStatusPill,
  type WhSheetKind,
} from '@/shared/composables/useWarehouse';

const props = withDefaults(
  defineProps<{
    pc?: boolean;
    sheet: WhSheetKind;
    log: WarehouseLog | null;
    reason: string;
    sheetErr: string;
    busy?: boolean;
    activeBatchNo: string;
    dailyExportHas: boolean;
    nextBatchNo: string;
    pendingGenList: WarehouseLog[];
    bulkRows: WarehouseLog[];
    validBatches: WarehouseBatch[];
    pickedBatchNo: string;
  }>(),
  { pc: false, busy: false },
);

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'submit'): void;
  (e: 'reason', v: string): void;
  (e: 'pick-batch', no: string): void;
}>();

const d = computed(() => props.log);
const isConfirm = computed(() => props.sheet === 'confirm' && !!d.value);
const isReject = computed(() => props.sheet === 'reject' && !!d.value);
const isVoid = computed(() => props.sheet === 'void' && !!d.value);
const isDiff = computed(() => props.sheet === 'diff' && !!d.value);
const isMark = computed(() => props.sheet === 'markEntered' && !!d.value);
const isGen = computed(() => props.sheet === 'genBatch');
const isBatchPick = computed(() => props.sheet === 'batchPick');
const isBulk = computed(() => props.sheet === 'bulkEntered');

const title = computed(() => {
  if (isConfirm.value) return `确认物流单 ${d.value!.no}`;
  if (isReject.value) return `驳回物流单 ${d.value!.no}`;
  if (isVoid.value) return `作废物流单 ${d.value!.no}`;
  if (isDiff.value) return `标记差异 ${d.value!.no}`;
  if (isMark.value) return `标已录入 ${d.value!.no}`;
  if (isGen.value) return '生成 WMS 手工录入表';
  if (isBatchPick.value) return '切换录入批次';
  if (isBulk.value) return `批量标已录入（${props.bulkRows.length} 条）`;
  return '';
});
const sub = computed(() => (isGen.value ? `共 ${props.pendingGenList.length} 条待生成流水` : ''));
const okText = computed(() => {
  if (isConfirm.value) return '确认并记录';
  if (isReject.value) return '确认驳回';
  if (isVoid.value) return '确认作废';
  if (isDiff.value) return '保存差异标记';
  if (isMark.value) return '确认已录入';
  if (isGen.value) return `确认生成 ${props.nextBatchNo}`;
  if (isBulk.value) return '确认全部已录入';
  return '';
});
const okCls = computed(() => {
  if (isReject.value || isDiff.value) return 'plain-danger';
  if (isVoid.value) return 'danger-solid';
  return 'primary';
});
const hideOk = computed(() => isBatchPick.value);
const closeText = computed(() => (isBatchPick.value ? '关闭' : '知道了'));

function setReason(v: string): void {
  emit('reason', v);
}
</script>

<template>
  <div
    class="wh-sheet-mask w-sheet-mask"
    :class="{ pc }"
    @click.self="emit('close')"
  >
    <div class="w-sheet">
      <div class="w-sheet-head">
        <div class="w-sheet-handle"></div>
        <button type="button" class="w-sheet-close" aria-label="关闭" @click="emit('close')">×</button>
        <div class="w-sheet-title">{{ title }}</div>
        <div class="w-sheet-sub">{{ sub }}</div>
      </div>

      <div class="w-sheet-body">
        <template v-if="isConfirm && d">
          <div class="wh-sheet-log">
            <div class="wh-sheet-log-top">
              <b>{{ d.no }}</b>
              <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
            </div>
            <div class="wh-sheet-log-route">{{ d.from }} → {{ d.to }} · {{ d.qty }} 件</div>
            <div class="wh-sheet-log-meta">{{ d.productName }} · 发起人 {{ d.owner }} · {{ d.createdAt }}</div>
            <div class="wh-sheet-log-meta">{{ d.taskFull }}</div>
            <div v-if="d.note" class="wh-sheet-log-meta">备注：{{ d.note }}</div>
          </div>
        </template>

        <template v-else-if="isReject && d">
          <div class="wh-sheet-log">
            <div class="wh-sheet-log-top">
              <b>{{ d.no }}</b>
              <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
            </div>
            <div class="wh-sheet-log-route">{{ d.from }} → {{ d.to }} · {{ d.qty }} 件</div>
            <div class="wh-sheet-log-meta">{{ d.productName }} · 发起人 {{ d.owner }} · {{ d.createdAt }}</div>
            <div class="wh-sheet-log-meta">{{ d.taskFull }}</div>
            <div v-if="d.note" class="wh-sheet-log-meta">备注：{{ d.note }}</div>
          </div>
          <label class="wh-field-label" for="whReason">驳回原因（必填）</label>
          <textarea
            id="whReason"
            class="wh-sheet-ta"
            maxlength="200"
            placeholder="请填写驳回原因"
            :value="reason"
            @input="setReason(($event.target as HTMLTextAreaElement).value)"
          ></textarea>
          <div class="wh-sheet-reasons">
            <button v-for="x in WH_REJECT_REASONS" :key="x" type="button" class="wh-reason-chip" @click="setReason(x)">{{ x }}</button>
          </div>
          <div class="wh-sheet-err" :class="{ on: !!sheetErr }">{{ sheetErr }}</div>
        </template>

        <template v-else-if="isVoid && d">
          <div class="wh-sheet-log">
            <div class="wh-sheet-log-top">
              <b>{{ d.no }}</b>
              <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
            </div>
            <div class="wh-sheet-log-route">{{ d.from }} → {{ d.to }} · {{ d.qty }} 件</div>
            <div class="wh-sheet-log-meta">{{ d.productName }} · 发起人 {{ d.owner }} · {{ d.createdAt }}</div>
            <div class="wh-sheet-log-meta">{{ d.taskFull }}</div>
            <div v-if="d.note" class="wh-sheet-log-meta">备注：{{ d.note }}</div>
          </div>
          <div class="wh-sheet-warn danger">
            作废后不可恢复：该单退出有效出入库统计和录入表并只读留痕
            <template v-if="d.batch">（当前在批次 {{ d.batch }} 中，作废后批次进度重算{{ dailyExportHas ? '，并标记为“已变更需重新导出”' : '' }}）</template>
          </div>
          <label class="wh-field-label" for="whReason">作废原因（必填）</label>
          <textarea
            id="whReason"
            class="wh-sheet-ta"
            maxlength="200"
            placeholder="请填写作废原因"
            :value="reason"
            @input="setReason(($event.target as HTMLTextAreaElement).value)"
          ></textarea>
          <div class="wh-sheet-reasons">
            <button v-for="x in WH_VOID_REASONS" :key="x" type="button" class="wh-reason-chip" @click="setReason(x)">{{ x }}</button>
          </div>
          <div class="wh-sheet-err" :class="{ on: !!sheetErr }">{{ sheetErr }}</div>
        </template>

        <template v-else-if="isDiff && d">
          <div class="wh-sheet-log">
            <div class="wh-sheet-log-top">
              <b>{{ d.no }}</b>
              <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
            </div>
            <div class="wh-sheet-log-route">{{ d.from }} → {{ d.to }} · {{ d.qty }} 件</div>
            <div class="wh-sheet-log-meta">{{ d.productName }} · 发起人 {{ d.owner }} · {{ d.createdAt }}</div>
            <div class="wh-sheet-log-meta">{{ d.taskFull }}</div>
            <div v-if="d.note" class="wh-sheet-log-meta">备注：{{ d.note }}</div>
          </div>
          <label class="wh-field-label" for="whReason">差异说明（必填）</label>
          <textarea
            id="whReason"
            class="wh-sheet-ta"
            maxlength="200"
            placeholder="例如：WMS 仓名不一致 / 数量不一致 / 待线下补录"
            :value="reason"
            @input="setReason(($event.target as HTMLTextAreaElement).value)"
          ></textarea>
          <div class="wh-sheet-reasons">
            <button v-for="x in WH_DIFF_REASONS" :key="x" type="button" class="wh-reason-chip" @click="setReason(x)">{{ x }}</button>
          </div>
          <div class="wh-sheet-err" :class="{ on: !!sheetErr }">{{ sheetErr }}</div>
        </template>

        <template v-else-if="isMark && d">
          <div class="wh-sheet-log">
            <div class="wh-sheet-log-top">
              <b>{{ d.no }}</b>
              <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
            </div>
            <div class="wh-sheet-log-route">{{ d.from }} → {{ d.to }} · {{ d.qty }} 件</div>
            <div class="wh-sheet-log-meta">{{ d.productName }} · 发起人 {{ d.owner }} · {{ d.createdAt }}</div>
            <div class="wh-sheet-log-meta">{{ d.taskFull }}</div>
            <div v-if="d.note" class="wh-sheet-log-meta">备注：{{ d.note }}</div>
          </div>
          <div class="wh-sheet-warn">请确认已在 WMS 中完成手工录入。标记“已录入”后不可改回、不可作废；如 WMS 录错只能线下处理。</div>
          <div class="wh-sheet-err" :class="{ on: !!sheetErr }">{{ sheetErr }}</div>
        </template>

        <template v-else-if="isGen">
          <div class="wh-sheet-log">
            <div class="wh-sheet-log-top">
              <b>{{ nextBatchNo }}</b>
              <span class="w-pill active">待录入</span>
            </div>
            <div v-for="x in pendingGenList.slice(0, 6)" :key="x.no" class="wh-sheet-log-meta">
              {{ x.no }} · {{ x.dir }} · {{ x.qty }} 件 · {{ x.from }} → {{ x.to }}
            </div>
            <div v-if="pendingGenList.length > 6" class="wh-sheet-log-meta">另有 {{ pendingGenList.length - 6 }} 条…</div>
          </div>
          <div class="wh-sheet-err" :class="{ on: !!sheetErr }">{{ sheetErr }}</div>
        </template>

        <template v-else-if="isBatchPick">
          <div class="wh-batch-opt-list">
            <button
              v-for="b in validBatches"
              :key="b.no"
              type="button"
              class="wh-batch-opt"
              :class="{ on: b.no === pickedBatchNo }"
              @click="emit('pick-batch', b.no)"
            >
              <div class="wh-batch-opt-top">
                <b>{{ b.no }}</b>
                <span class="pill" :class="whStatusPill(b.statusLabel)">{{ b.statusLabel }}</span>
              </div>
              <div class="wh-batch-opt-meta">已录 {{ b.entered }} / {{ b.total }} · 待录 {{ b.pending }} · 差异 {{ b.diff }}</div>
              <div class="wh-batch-opt-foot">
                <span>生成 {{ b.createdAt }} {{ b.createdBy }} · 共 {{ b.total }} 行</span>
                <em :class="{ pick: b.no !== pickedBatchNo }">{{ b.no === pickedBatchNo ? '当前批次' : '设为当前 →' }}</em>
              </div>
            </button>
          </div>
        </template>

        <template v-else-if="isBulk">
          <div class="wh-sheet-log">
            <div class="wh-sheet-log-top">
              <b>{{ activeBatchNo || '当前批次' }}</b>
              <span class="w-pill active">待录入 {{ bulkRows.length }} 条</span>
            </div>
            <div v-for="x in bulkRows.slice(0, 6)" :key="x.no" class="wh-sheet-log-meta">
              {{ x.no }} · {{ x.dir }} · {{ x.qty }} 件 · {{ x.from }} → {{ x.to }}
            </div>
            <div v-if="bulkRows.length > 6" class="wh-sheet-log-meta">另有 {{ bulkRows.length - 6 }} 条…</div>
          </div>
          <div class="wh-sheet-warn">请确认以上 {{ bulkRows.length }} 条均已在 WMS 中完成手工录入。提交后全部标为“已录入”，不可改回、不可作废。</div>
          <div class="wh-sheet-err" :class="{ on: !!sheetErr }">{{ sheetErr }}</div>
        </template>
      </div>

      <div v-if="hideOk" class="w-sheet-foot">
        <button type="button" class="w-btn primary" @click="emit('close')">{{ closeText }}</button>
      </div>
      <div v-else class="w-sheet-foot">
        <button type="button" class="w-btn" :disabled="busy" @click="emit('close')">取消</button>
        <button type="button" class="w-btn" :class="okCls" :disabled="busy" @click="emit('submit')">{{ okText }}</button>
      </div>
    </div>
  </div>
</template>