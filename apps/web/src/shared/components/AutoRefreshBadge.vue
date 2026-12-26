<script setup lang="ts">
import { computed } from 'vue';
import { autoRefreshState } from '@/shared/composables/useAutoRefresh';

const visible = computed(() => autoRefreshState.active > 0 && autoRefreshState.lastUpdatedAt > 0);

const timeText = computed(() => {
  if (!autoRefreshState.lastUpdatedAt) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(autoRefreshState.lastUpdatedAt));
});
</script>

<template>
  <div
    v-if="visible"
    class="ar-badge"
    :class="{ 'is-retry': autoRefreshState.failures > 0 }"
    role="status"
    aria-live="off"
    data-auto-refresh-badge
  >
    <i class="ar-dot" aria-hidden="true"></i>
    <span>{{ autoRefreshState.failures > 0 ? '自动刷新 · 重试中' : `自动刷新 5s · ${timeText}` }}</span>
  </div>
</template>