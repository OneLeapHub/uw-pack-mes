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
  if (user.roleCode === 'warehouse') void router.replace('/h5/warehouse');
  else if (user.roleCode === 'quality') void router.replace('/h5/quality');
  else if (user.roleCode === 'manager') void router.replace('/h5/manager');
  else void router.replace('/h5');
}
</script>

<template>
  <div class="h5-stage worker-h5 app-shell">
    <div class="h5">
      <div class="h5-in">
        <header class="w-topbar">
          <div class="w-top-id">
            <div class="w-avatar">水</div>
            <div>
              <div class="w-user">超焊 · 板包 MES</div>
              <div class="w-meta">员工移动端 · 业务日 {{ shortDate }}</div>
            </div>
          </div>
          <div class="w-top-actions">
            <span class="w-top-btn primary">H5</span>
          </div>
        </header>

        <div class="w-body">
          <div class="w-page">
            <div class="w-page-head">
              <div>
                <div class="w-page-title">选择账号登录</div>
                <div class="w-page-sub">选择员工身份，进入今日任务工作台</div>
              </div>
            </div>

            <section class="w-form-section login-box">
              <div class="w-section-label">员工账号</div>
              <LoginPanel variant="h5" @success="onSuccess" />
            </section>

            <div class="w-form-hint info">
              演示模式（AUTH_MODE=mock）：点击账号即可进入；正式环境使用飞书授权登录。
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-box {
  padding: 13px 13px 14px;
}
</style>