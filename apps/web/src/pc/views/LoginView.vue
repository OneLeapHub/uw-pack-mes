<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import LoginPanel from '@/shared/components/LoginPanel.vue';
import { http } from '@/shared/api/http';
import type { UserProfile } from '@/shared/api/auth';

const router = useRouter();
const bizDate = ref('');
const shortDate = computed(() => (bizDate.value ? bizDate.value.slice(5) : '—'));

onMounted(async () => {
  try {
    const data = await http.get<{ bizDate: string }>('/health');
    bizDate.value = data.bizDate;
  } catch {
    bizDate.value = '';
  }
});

function onSuccess(user: UserProfile): void {
  if (user.roleCode === 'admin') void router.replace('/admin');
  else if (user.roleCode === 'leader') void router.replace('/leader');
  else if (user.roleCode === 'statistician') void router.replace('/stats');
  else if (user.roleCode === 'manager') void router.replace('/manager');
  else if (user.roleCode === 'warehouse') void router.replace('/warehouse');
  else if (user.roleCode === 'quality') void router.replace('/quality');
  else void router.replace('/');
}
</script>

<template>
  <main class="pc-login">
    <header class="login-top">
      <div class="brand">
        <div class="logo">M</div>
        <div>
          <div class="bt">超焊 · 板包 MES</div>
          <div class="bs">生产主链 v0.5 · 业务日期 {{ shortDate }}</div>
        </div>
      </div>
      <span class="login-mode">PC 端</span>
    </header>

    <section class="login-card">
      <div class="login-eyebrow">MES · PC WORKSPACE</div>
      <h1>选择演示账号登录</h1>
      <p class="login-sub">按角色选择账号进入对应工作台；管理员直接进入主数据控制台</p>
      <LoginPanel variant="pc" @success="onSuccess" />
    </section>

    <footer class="login-foot">演示模式（AUTH_MODE=mock） · 仅本地演示使用</footer>
  </main>
</template>

<style scoped>
.pc-login {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 26px 16px 32px;
  background:
    radial-gradient(circle at 12% 8%, rgba(15, 107, 87, 0.08), transparent 34%),
    radial-gradient(circle at 88% 92%, rgba(216, 178, 94, 0.1), transparent 32%),
    var(--paper);
}

.login-top {
  width: 100%;
  max-width: 760px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 22px;
}

.login-mode {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  background: var(--accent-soft);
  border: 1px solid #cfe3da;
  color: var(--accent-dark);
  font-size: 12px;
  font-weight: 650;
}

.login-card {
  position: relative;
  width: 100%;
  max-width: 760px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: var(--shadow);
  padding: 26px 28px 24px;
  overflow: hidden;
}

.login-card::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 3px;
  background: linear-gradient(90deg, var(--accent), #3f9b82 45%, #d8b25e);
}

.login-eyebrow {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: #3f7767;
  margin-bottom: 6px;
}

.login-card h1 {
  font-size: 22px;
  font-weight: 700;
  color: var(--ink);
  letter-spacing: -0.01em;
}

.login-sub {
  margin: 6px 0 18px;
  font-size: 12.5px;
  color: var(--muted);
}

.login-foot {
  margin-top: 16px;
  font-size: 12px;
  color: var(--muted);
}

@media (max-width: 600px) {
  .pc-login {
    padding: 16px 12px 24px;
  }
  .login-card {
    padding: 18px 16px 16px;
  }
}
</style>