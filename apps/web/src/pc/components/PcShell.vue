<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useSessionStore } from '@/shared/stores/session';
import { http } from '@/shared/api/http';

const props = withDefaults(defineProps<{ modeText?: string; roleName?: string }>(), {
  modeText: 'PC',
  roleName: '',
});

const session = useSessionStore();
const router = useRouter();
const bizDate = ref('');
const clock = ref('09:00');

const shortDate = computed(() => (bizDate.value ? bizDate.value.slice(5) : '—'));
const roleDisplay = computed(() => props.roleName || session.user?.roleLabel || '');
const roleSmall = computed(() => (session.user?.roleCode === 'admin' ? 'PC' : props.modeText));
const sessionLine = computed(() => {
  const u = session.user;
  if (!u) return '';
  const workshop = u.workshopName ? ` · ${u.workshopName}` : '';
  return `${u.name} · 工号 ${u.employeeNo}${workshop}`;
});

onMounted(async () => {
  const now = new Date();
  clock.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  try {
    const data = await http.get<{ bizDate: string }>('/health');
    bizDate.value = data.bizDate;
  } catch {
    bizDate.value = '';
  }
});

async function handleLogout() {
  await session.logout();
  await router.replace('/login');
}
</script>

<template>
  <header class="appbar">
    <div class="brand">
      <div class="logo">M</div>
      <div>
        <div class="bt">超焊 · 板包 MES</div>
        <div class="bs">生产主链 v0.5 · 业务日期 {{ shortDate }} · {{ sessionLine }}</div>
      </div>
    </div>
    <nav class="roles" aria-label="当前角色">
      <div class="role on">
        <span>{{ roleDisplay }}</span>
        <small>{{ roleSmall }}</small>
      </div>
    </nav>
    <div class="clockbox">
      <span class="clk num">{{ clock }}</span>
      <button type="button" class="ghost" @click="handleLogout">退出</button>
    </div>
  </header>
  <main class="wrap">
    <slot />
  </main>
</template>