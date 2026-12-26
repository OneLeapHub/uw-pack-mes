<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import PcShell from '../components/PcShell.vue';
import { useSessionStore } from '@/shared/stores/session';

const session = useSessionStore();
const router = useRouter();

onMounted(() => {
  const role = session.user?.roleCode;
  if (role === 'admin') void router.replace('/admin');
  else if (role === 'leader') void router.replace('/leader');
  else if (role === 'statistician') void router.replace('/stats');
  else if (role === 'manager') void router.replace('/manager');
  else if (role === 'warehouse') void router.replace('/warehouse');
  else if (role === 'quality') void router.replace('/quality');
});
</script>

<template>
  <PcShell>
    <section class="pc-home-hero">
      <div class="eyebrow">MES · ROLE WORKSPACE</div>
      <h2>{{ session.user?.roleLabel ?? '工作台' }}</h2>
      <p>
        当前账号：{{ session.user?.name }} · 工号 {{ session.user?.employeeNo }}
        <template v-if="session.user?.workshopName"> · {{ session.user.workshopName }}</template>
      </p>
    </section>

    <section class="card">
      <h3>该角色工作台尚未开放</h3>
      <p class="card-sub">生产主链 v0.5 按里程碑分批上线；管理员可直接进入主数据控制台。</p>
      <div class="home-actions">
        <a v-if="session.user?.roleCode === 'worker'" class="btn primary" href="/h5">进入员工 H5</a>
        <button type="button" class="btn" @click="router.replace('/login')">切换账号</button>
      </div>
    </section>
  </PcShell>
</template>

<style scoped>
.pc-home-hero {
  background: linear-gradient(118deg, #12262b 0%, #0f4b3f 55%, #0f6b57 100%);
  color: #fff;
  border-radius: 15px;
  padding: 22px 24px;
  margin-bottom: 14px;
  position: relative;
  overflow: hidden;
}

.pc-home-hero::after {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.045) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.045) 1px, transparent 1px);
  background-size: 28px 28px;
  mask-image: linear-gradient(90deg, transparent 20%, #000 100%);
  pointer-events: none;
}

.pc-home-hero .eyebrow {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: #a5d4c4;
}

.pc-home-hero h2 {
  margin: 6px 0 6px;
  font-size: 24px;
  font-weight: 750;
  letter-spacing: -0.01em;
}

.pc-home-hero p {
  margin: 0;
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.82);
}

.home-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

a.btn {
  text-decoration: none;
}
</style>