import { onBeforeUnmount, onMounted, reactive } from 'vue';

export const AUTO_REFRESH_INTERVAL_MS = 5000;

/** 全局自动刷新状态，仅用于页面角落的轻量提示（不参与业务逻辑）。 */
export const autoRefreshState = reactive({
  active: 0,
  lastUpdatedAt: 0,
  failures: 0,
});

type RefreshTask = () => Promise<boolean | void> | boolean | void;

export interface AutoRefreshOptions {
  intervalMs?: number;
  /** 返回 true 时跳过本轮（弹层打开、表单编辑中、正在提交等）。 */
  isPaused?: () => boolean;
}

/**
 * 统一静默轮询：只调用各页面提供的静默刷新函数，不做整页重载。
 * - 仅当前可见页面轮询；页面隐藏/手机锁屏时停止，切回或窗口重新聚焦时立即刷新一次；
 * - 5 秒间隔（带少量负抖动，保证两次刷新间隔不超过 5 秒）；
 * - 上一轮未结束时跳过本轮，不叠加请求；
 * - 任务返回 false 或抛错时按 5→10→20→30 秒退避重试，成功后恢复 5 秒。
 */
export function useAutoRefresh(task: RefreshTask, options: AutoRefreshOptions = {}): void {
  const intervalMs = Math.max(1000, Number(options.intervalMs) || AUTO_REFRESH_INTERVAL_MS);
  const isPaused = options.isPaused ?? (() => false);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let stopped = false;
  let failures = 0;

  function clearTimer(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function nextDelay(): number {
    if (failures > 0) {
      return Math.min(30000, intervalMs * Math.pow(2, Math.min(failures - 1, 3)));
    }
    // 4.65s–5.0s 的负抖动：保证刷新节奏不超过 5 秒，同时避免多台设备同一毫秒起请求
    return Math.max(1000, intervalMs - Math.floor(Math.random() * 350));
  }

  function schedule(delay = nextDelay()): void {
    if (stopped) return;
    clearTimer();
    if (typeof document !== 'undefined' && document.hidden) return;
    timer = setTimeout(() => {
      timer = null;
      void tick();
    }, delay);
  }

  function isPausedNow(): boolean {
    try {
      return !!isPaused();
    } catch {
      // 页面暂停判定异常不应中断轮询链，按未暂停继续
      return false;
    }
  }

  async function tick(): Promise<void> {
    if (stopped || running) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (autoRefreshState.active <= 0) return;
    if (isPausedNow()) {
      schedule(intervalMs);
      return;
    }
    running = true;
    try {
      const result = await task();
      if (result === false) {
        failures = Math.min(failures + 1, 6);
        autoRefreshState.failures = failures;
      } else {
        failures = 0;
        autoRefreshState.failures = 0;
        autoRefreshState.lastUpdatedAt = Date.now();
      }
    } catch {
      failures = Math.min(failures + 1, 6);
      autoRefreshState.failures = failures;
    } finally {
      running = false;
      schedule();
    }
  }

  function kickNow(): void {
    if (stopped || running) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (isPausedNow()) return;
    clearTimer();
    void tick();
  }

  function onVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.hidden) {
      clearTimer();
      return;
    }
    kickNow();
  }

  function onWindowFocus(): void {
    kickNow();
  }

  onMounted(() => {
    if (stopped) return;
    autoRefreshState.active += 1;
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('pageshow', onWindowFocus);
    schedule();
  });

  onBeforeUnmount(() => {
    stopped = true;
    clearTimer();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('focus', onWindowFocus);
    window.removeEventListener('pageshow', onWindowFocus);
    autoRefreshState.active = Math.max(0, autoRefreshState.active - 1);
    if (autoRefreshState.active === 0) {
      autoRefreshState.failures = 0;
      autoRefreshState.lastUpdatedAt = 0;
    }
  });
}