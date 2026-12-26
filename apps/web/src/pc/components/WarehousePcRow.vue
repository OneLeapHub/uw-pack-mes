<script setup lang="ts">
import type { WarehouseLog } from '@/shared/api/warehouse';
import { whDirCls, whStatusPill, type WhSheetKind } from '@/shared/composables/useWarehouse';

const props = defineProps<{
  d: WarehouseLog;
  canSelect: boolean;
  checked: boolean;
}>();
const emit = defineEmits<{
  (e: 'toggle-sel', no: string, on: boolean): void;
  (e: 'action', kind: WhSheetKind, no: string): void;
}>();
</script>

<template>
  <div class="wh-pc-log" :data-wh-log="d.no" :data-wh-wms="d.wms">
    <div class="wh-pc-log-main">
      <div class="wh-pc-log-top">
        <div class="wh-log-id">
          <label v-if="canSelect" class="wh-pick" title="选择该待录入流水">
            <input
              type="checkbox"
              :data-wh-sel="d.no"
              :checked="checked"
              @change="emit('toggle-sel', d.no, ($event.target as HTMLInputElement).checked)"
            /><span></span>
          </label>
          <b>{{ d.no }}</b>
        </div>
        <span class="w-dir-pill" :class="whDirCls(d.dir)">{{ d.dir }}</span>
        <span class="pill" :class="whStatusPill(d.wms)">{{ d.wms }}</span>
        <span class="wh-time">{{ d.createdAt }}</span>
      </div>
      <div class="wh-pc-prod"><strong>{{ d.qty }} 件</strong> · {{ d.productName }} · {{ d.ws }} · 发起人 {{ d.owner }}</div>
      <div class="wh-pc-route">{{ d.from }} <i>→</i> {{ d.to }}</div>
      <div class="wh-pc-meta">{{ d.taskFull }} · 批次 {{ d.batch || '—' }} · 仓储确认 {{ d.confirmBy || '—' }}{{ d.confirmAt ? ' ' + d.confirmAt : '' }}</div>
    </div>

    <div v-if="d.wms === '差异'" class="wh-pc-diff"><b>差异说明</b>{{ d.wmsNote || '—' }}</div>
    <div v-if="d.wmsNote && d.wms !== '差异'" class="wh-pc-note">曾标差异：{{ d.wmsNote }}</div>
    <div v-if="d.note" class="wh-pc-note">备注：{{ d.note }}</div>

    <div class="wh-pc-actions">
      <template v-if="d.wms === '待生成'">
        <button type="button" class="btn sm" @click="emit('action', 'void', d.no)">作废</button>
      </template>
      <template v-else-if="d.wms === '待录入'">
        <button type="button" class="btn sm" @click="emit('action', 'diff', d.no)">标差异</button>
        <button type="button" class="btn sm primary" @click="emit('action', 'markEntered', d.no)">标已录入</button>
        <button type="button" class="btn sm" @click="emit('action', 'void', d.no)">作废</button>
      </template>
      <template v-else-if="d.wms === '差异'">
        <button type="button" class="btn sm" @click="emit('action', 'diff', d.no)">改差异说明</button>
        <button type="button" class="btn sm primary" @click="emit('action', 'markEntered', d.no)">改为已录入</button>
        <button type="button" class="btn sm" @click="emit('action', 'void', d.no)">作废</button>
      </template>
      <span v-else class="wh-pc-muted">已录入 WMS</span>
    </div>
  </div>
</template>