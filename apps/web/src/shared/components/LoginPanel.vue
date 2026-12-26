<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { authApi, ROLE_ORDER, WORKSHOP_LABEL, type RoleCode, type UserProfile } from '@/shared/api/auth';
import { ApiError, http } from '@/shared/api/http';
import { useSessionStore } from '@/shared/stores/session';

withDefaults(defineProps<{ variant?: 'pc' | 'h5' }>(), { variant: 'pc' });

const emit = defineEmits<{ (e: 'success', user: UserProfile): void }>();

const session = useSessionStore();
const loading = ref(true);
const mode = ref('mock');
const accounts = ref<UserProfile[]>([]);
const activeRole = ref<RoleCode>('worker');
const submittingNo = ref('');
const errorMessage = ref('');

const roleAccounts = computed(() => accounts.value.filter((a) => a.roleCode === activeRole.value));
const roleTabs = computed(() =>
  ROLE_ORDER.filter((r) => accounts.value.some((a) => a.roleCode === r)),
);

function workshopText(code: string | null): string {
  if (!code) return '全车间';
  return WORKSHOP_LABEL[code] ?? code;
}

function roleLabelOf(role: RoleCode): string {
  return accounts.value.find((a) => a.roleCode === role)?.roleLabel ?? role;
}

async function loadAccounts(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await authApi.mockAccounts();
    mode.value = res.mode;
    accounts.value = res.accounts;
    if (res.accounts.length > 0 && !res.accounts.some((a) => a.roleCode === activeRole.value)) {
      activeRole.value = res.accounts[0].roleCode;
    }
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '加载演示账号失败';
  } finally {
    loading.value = false;
  }
}

async function pick(account: UserProfile): Promise<void> {
  if (submittingNo.value) return;
  submittingNo.value = account.employeeNo;
  errorMessage.value = '';
  try {
    const user = await session.loginMock(account.employeeNo);
    emit('success', user);
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '登录失败，请重试';
  } finally {
    submittingNo.value = '';
  }
}

async function feishuLogin(): Promise<void> {
  errorMessage.value = '';
  try {
    const res = await http.get<{ url: string }>('/auth/feishu/url');
    window.location.href = res.url;
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '飞书登录暂不可用';
  }
}

onMounted(loadAccounts);
</script>

<template>
  <section class="login-panel" :class="variant">
    <div v-if="loading" class="lp-state">正在加载登录方式…</div>

    <template v-else-if="mode === 'mock'">
      <div class="lp-roles" role="tablist" aria-label="选择角色">
        <button
          v-for="role in roleTabs"
          :key="role"
          type="button"
          class="lp-role"
          :class="{ on: activeRole === role }"
          role="tab"
          :aria-selected="activeRole === role"
          @click="activeRole = role"
        >
          {{ roleLabelOf(role) }}
        </button>
      </div>
      <div class="lp-accounts">
        <button
          v-for="account in roleAccounts"
          :key="account.employeeNo"
          type="button"
          class="lp-account"
          :disabled="!!submittingNo"
          @click="pick(account)"
        >
          <span class="lp-avatar">{{ account.name.slice(0, 1) }}</span>
          <span class="lp-info">
            <strong>{{ account.name }}</strong>
            <span class="lp-meta">
              {{ account.roleLabel }} · {{ workshopText(account.workshopCode) }} · 工号
              {{ account.employeeNo }}
            </span>
          </span>
          <span class="lp-action">{{ submittingNo === account.employeeNo ? '登录中…' : '进入' }}</span>
        </button>
      </div>
    </template>

    <template v-else>
      <p class="lp-feishu-tip">当前为正式登录模式，请使用飞书账号登录。</p>
      <button type="button" class="lp-feishu-btn" @click="feishuLogin">使用飞书登录</button>
    </template>

    <p v-if="errorMessage" class="lp-error" role="alert">{{ errorMessage }}</p>
  </section>
</template>

<style scoped>
.login-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.lp-state {
  padding: 28px 0;
  text-align: center;
  font-size: 13px;
  color: var(--muted, #657066);
}

/* ---------- 角色页签（PC v0.5 青绿体系） ---------- */
.login-panel.pc .lp-roles {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px;
  background: var(--surface-2, #f8f9f5);
  border: 1px solid var(--line, #dde1d8);
  border-radius: 11px;
}

.login-panel.pc .lp-role {
  border: 0;
  background: transparent;
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 13px;
  color: #3c463f;
  line-height: 1.2;
  white-space: nowrap;
}

.login-panel.pc .lp-role:hover {
  background: #eef0e9;
}

.login-panel.pc .lp-role.on {
  background: var(--accent, #0f6b57);
  color: #fff;
  font-weight: 600;
}

.login-panel.pc .lp-accounts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 560px) {
  .login-panel.pc .lp-accounts {
    grid-template-columns: 1fr;
  }
}

.login-panel.pc .lp-account {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 62px;
  padding: 10px 12px;
  border-radius: 11px;
  border: 1px solid var(--line, #dde1d8);
  background: #fff;
  text-align: left;
  transition:
    border-color 0.12s,
    background 0.12s;
}

.login-panel.pc .lp-account:hover:not(:disabled) {
  border-color: #9fc7ba;
  background: var(--accent-soft, #e8f2ee);
}

.login-panel.pc .lp-avatar {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: var(--accent-soft, #e8f2ee);
  color: var(--accent-dark, #0b4f41);
  font-weight: 700;
  font-size: 14px;
  flex: none;
}

.login-panel.pc .lp-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.login-panel.pc .lp-info strong {
  font-size: 14.5px;
  font-weight: 650;
  color: var(--ink, #151c19);
}

.login-panel.pc .lp-meta {
  font-size: 11.5px;
  color: var(--muted, #657066);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.login-panel.pc .lp-action {
  font-size: 12.5px;
  font-weight: 650;
  color: var(--accent, #0f6b57);
  white-space: nowrap;
}

.login-panel.pc .lp-account:disabled {
  opacity: 0.6;
  cursor: wait;
}

.login-panel.pc .lp-feishu-tip {
  margin: 0;
  font-size: 13px;
  color: var(--muted, #657066);
}

.login-panel.pc .lp-feishu-btn {
  border: 0;
  border-radius: 9px;
  padding: 10px 14px;
  background: var(--accent, #0f6b57);
  color: #fff;
  font-size: 14px;
  font-weight: 650;
}

.login-panel.pc .lp-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--red-soft, #fbeceb);
  border: 1px solid #f0cdca;
  color: var(--red, #b3261e);
  font-size: 12.5px;
}

/* ---------- 员工 H5（v0.5 蓝色主题） ---------- */
.login-panel.h5 {
  gap: 12px;
}

.login-panel.h5 .lp-state {
  color: #647b98;
  font-size: 14px;
}

.login-panel.h5 .lp-roles {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.login-panel.h5 .lp-role {
  min-height: 38px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid #d5deea;
  background: #f7f9fc;
  color: #4a5e78;
  font-size: 13.5px;
  font-weight: 600;
}

.login-panel.h5 .lp-role.on {
  border-color: transparent;
  background: linear-gradient(135deg, #3f86f5, #2563eb);
  color: #fff;
  box-shadow: 0 4px 12px rgba(37, 99, 235, 0.22);
}

.login-panel.h5 .lp-accounts {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.login-panel.h5 .lp-account {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  min-height: 62px;
  padding: 10px 12px;
  border-radius: 15px;
  border: 1px solid #dbe3ef;
  background: #fff;
  text-align: left;
  box-shadow: 0 3px 10px rgba(15, 35, 65, 0.04);
}

.login-panel.h5 .lp-account:active {
  background: #f3f7ff;
  border-color: #b9cdf0;
}

.login-panel.h5 .lp-avatar {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: linear-gradient(135deg, #4f8ff7, #2563eb);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 15px;
  font-weight: 700;
  flex: none;
  box-shadow: 0 4px 10px rgba(37, 99, 235, 0.2);
}

.login-panel.h5 .lp-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.login-panel.h5 .lp-info strong {
  font-size: 17px;
  font-weight: 750;
  color: #10233b;
  line-height: 1.25;
}

.login-panel.h5 .lp-meta {
  font-size: 12.5px;
  color: #647b98;
  white-space: normal;
  line-height: 1.4;
}

.login-panel.h5 .lp-action {
  min-width: 54px;
  height: 34px;
  border-radius: 10px;
  background: #eaf2ff;
  color: #1d4ed8;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  flex: none;
}

.login-panel.h5 .lp-account:disabled {
  opacity: 0.6;
}

.login-panel.h5 .lp-feishu-tip {
  margin: 0;
  color: #4c6684;
  font-size: 14px;
}

.login-panel.h5 .lp-feishu-btn {
  min-height: 46px;
  border: 0;
  border-radius: 13px;
  background: linear-gradient(135deg, #3f86f5, #2563eb);
  color: #fff;
  font-size: 15px;
  font-weight: 650;
}

.login-panel.h5 .lp-error {
  margin: 0;
  padding: 9px 11px;
  border-radius: 11px;
  background: #fdecec;
  color: #b42323;
  font-size: 13px;
  line-height: 1.5;
}
</style>