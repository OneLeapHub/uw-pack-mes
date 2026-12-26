import { defineStore } from 'pinia';
import { ref } from 'vue';
import { authApi, type UserProfile } from '@/shared/api/auth';
import { ApiError } from '@/shared/api/http';

export const useSessionStore = defineStore('session', () => {
  const user = ref<UserProfile | null>(null);
  const loaded = ref(false);

  async function ensureLoaded(): Promise<void> {
    if (loaded.value) return;
    try {
      user.value = await authApi.me();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) user.value = null;
      else user.value = null;
    } finally {
      loaded.value = true;
    }
  }

  async function loginMock(employeeNo: string): Promise<UserProfile> {
    const result = await authApi.mockLogin(employeeNo);
    user.value = result.user;
    loaded.value = true;
    return result.user;
  }

  async function logout(): Promise<void> {
    try {
      await authApi.logout();
    } finally {
      user.value = null;
      loaded.value = true;
    }
  }

  return { user, loaded, ensureLoaded, loginMock, logout };
});