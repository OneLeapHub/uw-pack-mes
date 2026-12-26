<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import PcShell from '../components/PcShell.vue';
import {
  kingdeeAdminApi,
  masterDataApi,
  type AdminOverview,
  type BootstrapData,
  type DefectCode,
  type ExceptionCode,
  type KingdeeSyncRun,
  type KingdeeSyncStatus,
  type KingdeeWorkOrderList,
  type MachineLine,
  type MasterChangeLog,
  type MasterResource,
  type OperationLogRow,
  type Process,
  type Product,
  type RoleMeta,
  type SysUser,
  type Warehouse,
} from '@/shared/api/masterData';
import { ApiError, http } from '@/shared/api/http';
import { useAutoRefresh } from '@/shared/composables/useAutoRefresh';
import { useSessionStore } from '@/shared/stores/session';
import {
  downloadXlsx,
  parseXlsxFirstSheet,
  safeFileName,
  safeSheetName,
  type XlsxSheet,
} from '@/shared/utils/xlsx';

type TabKey =
  | 'overview'
  | 'products'
  | 'processes'
  | 'machines'
  | 'warehouses'
  | 'defects'
  | 'exceptions'
  | 'workorders'
  | 'sync'
  | 'users'
  | 'logs'
  | 'oplogs';
type MaintainTab = 'products' | 'processes' | 'machines' | 'warehouses' | 'defects' | 'exceptions';
type DeleteTab = MaintainTab | 'users';
type FilterState = { q: string; status: 'all' | 'on' | 'off'; ws: 'all' | 'CHAO_HAN' | 'BAN_BAO' };

interface TabDef {
  key: TabKey;
  label: string;
  icon: string;
  title: string;
  unit: string;
}

const TABS: TabDef[] = [
  { key: 'overview', label: '系统概览', icon: '览', title: '系统概览', unit: '概览' },
  { key: 'products', label: '产品主数据', icon: '品', title: '产品主数据', unit: '产品' },
  { key: 'processes', label: '工序字典', icon: '序', title: '工序字典', unit: '工序' },
  { key: 'machines', label: '机台 / 线体', icon: '机', title: '机台 / 线体', unit: '机台 / 线体' },
  { key: 'warehouses', label: '仓库字典', icon: '仓', title: '仓库字典', unit: '仓库' },
  { key: 'defects', label: '不良代码', icon: '质', title: '不良代码', unit: '不良代码' },
  { key: 'exceptions', label: '异常代码', icon: '异', title: '异常代码', unit: '异常代码' },
  { key: 'workorders', label: '金蝶工单', icon: '工', title: '金蝶工单', unit: '工单' },
  { key: 'sync', label: '金蝶同步', icon: '同', title: '金蝶同步中心', unit: '同步批次' },
  { key: 'users', label: '人员权限', icon: '人', title: '人员权限', unit: '账号' },
  { key: 'logs', label: '变更记录', icon: '记', title: '变更记录', unit: '记录' },
  { key: 'oplogs', label: '操作日志', icon: '审', title: '操作日志', unit: '日志' },
];

const WS_OPTIONS = [
  { code: 'CHAO_HAN', label: '超焊' },
  { code: 'BAN_BAO', label: '板包' },
];
const WAREHOUSE_TYPES = ['车间仓', '线边仓', '车间成品仓', '成品仓', '虚拟节点', '历史仓'];
const PAGE_SIZE = 15;
const LOG_PAGE_SIZE = 12;
const USERS_PAGE_SIZE = 12;
const WO_PAGE_SIZE = 15;
const OPLOG_PAGE_SIZE = 12;
const USER_ROLE_LABELS: Record<string, string> = {
  worker: '员工',
  leader: '班组长',
  quality: '品质员',
  warehouse: '仓储员',
  statistician: '统计员',
  manager: '主管',
  admin: '系统管理员',
};
const USER_ROLES = Object.keys(USER_ROLE_LABELS);

const session = useSessionStore();
const activeTab = ref<TabKey>('overview');
const bizDate = ref('');
const shortDate = computed(() => (bizDate.value ? bizDate.value.slice(5) : '—'));

async function loadHealth(): Promise<void> {
  try {
    const data = await http.get<{ bizDate: string }>('/health');
    bizDate.value = data.bizDate;
  } catch {
    /* 业务日期仅作展示，失败不阻断页面 */
  }
}

const loading = ref(true);
const loadError = ref('');
const products = ref<Product[]>([]);
const processes = ref<Process[]>([]);
const machines = ref<MachineLine[]>([]);
const warehouses = ref<Warehouse[]>([]);
const defects = ref<DefectCode[]>([]);
const exceptions = ref<ExceptionCode[]>([]);
const users = ref<SysUser[]>([]);
const roles = ref<RoleMeta[]>([]);
const usersLoading = ref(false);
const userFilter = reactive<{ q: string; role: string; ws: 'all' | 'CHAO_HAN' | 'BAN_BAO'; status: 'all' | 'on' | 'off' }>({
  q: '',
  role: 'all',
  ws: 'all',
  status: 'all',
});
const userPage = ref(1);

const logs = ref<MasterChangeLog[]>([]);
const logsTotal = ref(0);
const logsLoading = ref(false);
const logsPage = ref(1);
const logQ = ref('');
const logType = ref('all');

// ---------- 系统概览 / 金蝶同步 / 金蝶工单 / 操作日志 ----------
const overview = ref<AdminOverview | null>(null);
const overviewLoading = ref(false);
const woScope = ref<'mes' | 'all'>('mes');
const woQ = ref('');
const woWorkshop = ref('');
const woStatus = ref('');
const woPage = ref(1);
const woData = ref<KingdeeWorkOrderList | null>(null);
const woLoading = ref(false);
const syncStatus = ref<KingdeeSyncStatus | null>(null);
const syncStatusLoading = ref(false);
const syncing = ref(false);
const opLogs = ref<OperationLogRow[]>([]);
const opLogsTotal = ref(0);
const opLogsPage = ref(1);
const opLogsLoading = ref(false);
const opLogQ = ref('');
const opLogModule = ref('all');
const OPLOG_MODULES = [
  { code: 'all', label: '全部模块' },
  { code: 'master-data', label: '主数据' },
  { code: 'kingdee', label: '金蝶同步' },
  { code: 'manager', label: '主管排产' },
  { code: 'worker', label: '员工' },
  { code: 'leader', label: '班组长' },
  { code: 'quality', label: '品质' },
  { code: 'warehouse', label: '仓储' },
  { code: 'returns', label: '退货' },
  { code: 'stats', label: '统计' },
];

const toastMsg = ref('');
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string): void {
  toastMsg.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastMsg.value = ''), 2400);
}

const filters = reactive<Record<MaintainTab, FilterState>>({
  products: { q: '', status: 'all', ws: 'all' },
  processes: { q: '', status: 'all', ws: 'all' },
  machines: { q: '', status: 'all', ws: 'all' },
  warehouses: { q: '', status: 'all', ws: 'all' },
  defects: { q: '', status: 'all', ws: 'all' },
  exceptions: { q: '', status: 'all', ws: 'all' },
});
const pages = reactive<Record<MaintainTab, number>>({
  products: 1,
  processes: 1,
  machines: 1,
  warehouses: 1,
  defects: 1,
  exceptions: 1,
});

const curTab = computed<TabDef>(() => TABS.find((t) => t.key === activeTab.value) ?? TABS[0]);
const curFilter = computed<FilterState>(() =>
  filters[activeTab.value as MaintainTab] ?? filters.products,
);
const isLogs = computed(() => activeTab.value === 'logs');
const isUsers = computed(() => activeTab.value === 'users');
const isOverview = computed(() => activeTab.value === 'overview');
const isWorkOrders = computed(() => activeTab.value === 'workorders');
const isSync = computed(() => activeTab.value === 'sync');
const isOpLogs = computed(() => activeTab.value === 'oplogs');
const isDictionaryTab = computed(() =>
  ['products', 'processes', 'machines', 'warehouses', 'defects', 'exceptions'].includes(activeTab.value),
);
const isGenericTab = computed(() => isDictionaryTab.value || isUsers.value || isLogs.value);

// ---------- 基础统计 ----------
const productById = computed(() => new Map(products.value.map((p) => [p.id, p])));
const machineById = computed(() => new Map(machines.value.map((m) => [m.id, m])));

function countOn<T extends { enabled: boolean }>(list: T[]): number {
  return list.filter((x) => x.enabled).length;
}

const kpiCards = computed(() => {
  const chaoProc = processes.value.filter((p) => p.workshopCode === 'CHAO_HAN');
  const banProc = processes.value.filter((p) => p.workshopCode === 'BAN_BAO');
  const chaoMach = machines.value.filter((m) => m.workshopCode === 'CHAO_HAN');
  const banMach = machines.value.filter((m) => m.workshopCode === 'BAN_BAO');
  return [
    {
      key: 'products' as TabKey,
      label: '产品主数据',
      ico: '品',
      cls: 'ok',
      on: countOn(products.value),
      total: products.value.length,
      desc: '排产料号池 · 停用后新排产不可选',
    },
    {
      key: 'processes' as TabKey,
      label: '车间工序',
      ico: '序',
      cls: 'ok',
      on: countOn(processes.value),
      total: processes.value.length,
      desc: `超焊 ${countOn(chaoProc)} · 板包 ${countOn(banProc)}`,
    },
    {
      key: 'machines' as TabKey,
      label: '机台 / 线体',
      ico: '机',
      cls: 'ok',
      on: countOn(machines.value),
      total: machines.value.length,
      desc: `超焊 ${countOn(chaoMach)} · 板包 ${countOn(banMach)}`,
    },
    {
      key: 'warehouses' as TabKey,
      label: '仓库字典',
      ico: '仓',
      cls: 'info',
      on: countOn(warehouses.value),
      total: warehouses.value.length,
      desc: '停用后新物流单不可选 · 历史保留',
    },
    {
      key: 'defects' as TabKey,
      label: '不良代码',
      ico: '质',
      cls: 'info',
      on: countOn(defects.value),
      total: defects.value.length,
      desc: '停用后新报工不可选 · 历史保留',
    },
  ];
});

function tabCount(key: TabKey): number | null {
  switch (key) {
    case 'overview':
    case 'sync':
      return null;
    case 'products':
      return products.value.length;
    case 'processes':
      return processes.value.length;
    case 'machines':
      return machines.value.length;
    case 'warehouses':
      return warehouses.value.length;
    case 'defects':
      return defects.value.length;
    case 'exceptions':
      return exceptions.value.length;
    case 'workorders':
      return woData.value?.summary.totalAll ?? null;
    case 'users':
      return users.value.length;
    case 'oplogs':
      return opLogsTotal.value || overview.value?.counts.operationLogs || 0;
    default:
      return logsTotal.value;
  }
}

// ---------- 数据加载 ----------
function applyBootstrap(data: BootstrapData): void {
  products.value = data.products;
  processes.value = data.processes;
  machines.value = data.machines;
  warehouses.value = data.warehouses;
  defects.value = data.defectCodes;
  exceptions.value = data.exceptionCodes;
}

async function loadBootstrap(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    applyBootstrap(await masterDataApi.bootstrap());
  } catch (error) {
    loadError.value = error instanceof ApiError ? error.message : '加载主数据失败';
  } finally {
    loading.value = false;
  }
}

async function loadUsers(silent = false): Promise<boolean> {
  if (!silent) usersLoading.value = true;
  try {
    users.value = await masterDataApi.users();
    const maxPage = Math.max(1, Math.ceil(filteredUsers.value.length / USERS_PAGE_SIZE));
    if (userPage.value > maxPage) userPage.value = maxPage;
    return true;
  } catch (error) {
    if (!silent) toast(error instanceof ApiError ? error.message : '加载人员权限失败');
    return false;
  } finally {
    if (!silent) usersLoading.value = false;
  }
}

async function loadRoles(): Promise<void> {
  try {
    roles.value = await masterDataApi.roles();
  } catch {
    /* 角色说明加载失败不阻断人员列表 */
  }
}

async function loadLogsTotal(): Promise<void> {
  try {
    const data = await masterDataApi.changeLogs({ page: 1, pageSize: 1 });
    logsTotal.value = data.total;
  } catch {
    /* 保持原有总数 */
  }
}

async function loadLogs(page = logsPage.value, silent = false): Promise<boolean> {
  if (!silent) logsLoading.value = true;
  try {
    let data = await masterDataApi.changeLogs({
      entityType: logType.value === 'all' ? undefined : logType.value,
      query: logQ.value.trim() || undefined,
      page,
      pageSize: LOG_PAGE_SIZE,
    });
    const maxPage = Math.max(1, Math.ceil(data.total / LOG_PAGE_SIZE));
    if (page > maxPage) {
      data = await masterDataApi.changeLogs({
        entityType: logType.value === 'all' ? undefined : logType.value,
        query: logQ.value.trim() || undefined,
        page: maxPage,
        pageSize: LOG_PAGE_SIZE,
      });
    }
    logs.value = data.list;
    logsTotal.value = data.total;
    logsPage.value = data.page;
    return true;
  } catch (error) {
    if (!silent) toast(error instanceof ApiError ? error.message : '加载变更记录失败');
    return false;
  } finally {
    if (!silent) logsLoading.value = false;
  }
}

let logSearchTimer: ReturnType<typeof setTimeout> | undefined;
watch([logQ, logType], () => {
  if (!isLogs.value) return;
  if (logSearchTimer) clearTimeout(logSearchTimer);
  logSearchTimer = setTimeout(() => void loadLogs(1), 220);
});

async function loadOverview(silent = false): Promise<boolean> {
  if (!silent) overviewLoading.value = true;
  try {
    overview.value = await masterDataApi.overview();
    return true;
  } catch (error) {
    if (!silent) toast(error instanceof ApiError ? error.message : '加载系统概览失败');
    return false;
  } finally {
    if (!silent) overviewLoading.value = false;
  }
}

async function loadWorkOrders(page = woPage.value, silent = false): Promise<boolean> {
  if (!silent) woLoading.value = true;
  try {
    const data = await kingdeeAdminApi.workOrders({
      query: woQ.value.trim() || undefined,
      workshop: woWorkshop.value || undefined,
      status: woStatus.value || undefined,
      scope: woScope.value,
      page,
      pageSize: WO_PAGE_SIZE,
    });
    woData.value = data;
    woPage.value = data.page;
    return true;
  } catch (error) {
    if (!silent) toast(error instanceof ApiError ? error.message : '加载金蝶工单失败');
    return false;
  } finally {
    if (!silent) woLoading.value = false;
  }
}

async function loadSyncStatus(silent = false): Promise<boolean> {
  if (!silent) syncStatusLoading.value = true;
  try {
    syncStatus.value = await kingdeeAdminApi.syncStatus();
    return true;
  } catch (error) {
    if (!silent) toast(error instanceof ApiError ? error.message : '加载金蝶同步状态失败');
    return false;
  } finally {
    if (!silent) syncStatusLoading.value = false;
  }
}

async function triggerKingdeeSync(): Promise<void> {
  if (syncing.value) return;
  syncing.value = true;
  try {
    const run = await kingdeeAdminApi.sync();
    if (run.status === 'success') toast('金蝶工单与物料同步完成');
    else toast(`同步${run.statusLabel}：${run.errorSummary || '请查看同步批次说明'}`);
    await Promise.all([
      loadSyncStatus(true),
      loadOverview(true),
      loadBootstrap(),
      loadLogsTotal(),
      loadWorkOrders(woPage.value, true),
    ]);
    if (isOpLogs.value) await loadOperationLogs(1, true);
    if (isLogs.value) await loadLogs(logsPage.value);
  } catch (error) {
    toast(error instanceof ApiError ? error.message : '触发金蝶同步失败');
  } finally {
    syncing.value = false;
  }
}

async function loadOperationLogs(page = opLogsPage.value, silent = false): Promise<boolean> {
  if (!silent) opLogsLoading.value = true;
  try {
    const data = await masterDataApi.operationLogs({
      module: opLogModule.value === 'all' ? undefined : opLogModule.value,
      query: opLogQ.value.trim() || undefined,
      page,
      pageSize: OPLOG_PAGE_SIZE,
    });
    opLogs.value = data.list;
    opLogsTotal.value = data.total;
    opLogsPage.value = data.page;
    return true;
  } catch (error) {
    if (!silent) toast(error instanceof ApiError ? error.message : '加载操作日志失败');
    return false;
  } finally {
    if (!silent) opLogsLoading.value = false;
  }
}

const woPageCount = computed(() => Math.max(1, Math.ceil((woData.value?.total ?? 0) / WO_PAGE_SIZE)));
const opLogPageCount = computed(() => Math.max(1, Math.ceil(opLogsTotal.value / OPLOG_PAGE_SIZE)));

const overviewCards = computed(() => {
  const c = overview.value?.counts;
  if (!c) return [] as { key: string; label: string; value: number; sub: string; tab: TabKey; tone: string }[];
  return [
    { key: 'products', label: '产品主数据', value: c.products.total, sub: `启用 ${c.products.enabled} · 金蝶来源 ${c.products.kingdee}`, tab: 'products' as TabKey, tone: 'green' },
    { key: 'processes', label: '工序字典', value: c.processes.total, sub: `启用 ${c.processes.enabled} · 超焊 / 板包`, tab: 'processes' as TabKey, tone: 'teal' },
    { key: 'machines', label: '机台 / 线体', value: c.machines.total, sub: `启用 ${c.machines.enabled}`, tab: 'machines' as TabKey, tone: 'blue' },
    { key: 'warehouses', label: '仓库字典', value: c.warehouses.total, sub: `启用 ${c.warehouses.enabled} · 实体仓 ${c.warehouses.realEnabled}`, tab: 'warehouses' as TabKey, tone: 'amber' },
    { key: 'defects', label: '不良代码', value: c.defects.total, sub: `启用 ${c.defects.enabled}`, tab: 'defects' as TabKey, tone: 'red' },
    { key: 'exceptions', label: '异常代码', value: c.exceptions.total, sub: `启用 ${c.exceptions.enabled}`, tab: 'exceptions' as TabKey, tone: 'purple' },
    { key: 'users', label: '人员权限', value: c.users.total, sub: `启用 ${c.users.enabled} · 7 类角色`, tab: 'users' as TabKey, tone: 'slate' },
    { key: 'operations', label: '操作日志', value: c.operationLogs, sub: `变更记录 ${c.changeLogs} 条`, tab: 'oplogs' as TabKey, tone: 'indigo' },
  ];
});

function woGoPage(delta: number): void {
  const next = Math.min(woPageCount.value, Math.max(1, woPage.value + delta));
  if (next !== woPage.value) void loadWorkOrders(next);
}

function opLogGoPage(delta: number): void {
  const next = Math.min(opLogPageCount.value, Math.max(1, opLogsPage.value + delta));
  if (next !== opLogsPage.value) void loadOperationLogs(next);
}

function syncStatusClass(status: string): string {
  if (status === 'success') return 'on';
  if (status === 'failed') return 'failed';
  return 'running';
}

function syncRunDuration(run: KingdeeSyncRun): string {
  if (!run.finishedAt) return '进行中';
  const ms = new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60000)} 分 ${Math.round((ms % 60000) / 1000)} 秒`;
}

let woSearchTimer: ReturnType<typeof setTimeout> | undefined;
let opSearchTimer: ReturnType<typeof setTimeout> | undefined;

watch([woScope, woWorkshop, woStatus], () => {
  woPage.value = 1;
  if (isWorkOrders.value) void loadWorkOrders(1);
});

watch(woQ, () => {
  if (!isWorkOrders.value) return;
  if (woSearchTimer) clearTimeout(woSearchTimer);
  woSearchTimer = setTimeout(() => {
    woPage.value = 1;
    void loadWorkOrders(1);
  }, 280);
});

watch([opLogModule, opLogQ], () => {
  if (!isOpLogs.value) return;
  if (opSearchTimer) clearTimeout(opSearchTimer);
  opSearchTimer = setTimeout(() => {
    opLogsPage.value = 1;
    void loadOperationLogs(1);
  }, 240);
});

watch(
  () => activeTab.value,
  (tab) => {
    if (tab === 'logs') void loadLogs(logsPage.value);
    if (tab === 'users' && !users.value.length && !usersLoading.value) void loadUsers();
    if (tab === 'overview') void loadOverview();
    if (tab === 'workorders') void loadWorkOrders(woPage.value);
    if (tab === 'sync') void loadSyncStatus();
    if (tab === 'oplogs') void loadOperationLogs(opLogsPage.value);
  },
);

watch(
  userFilter,
  () => {
    userPage.value = 1;
  },
  { deep: true },
);

watch(
  filters,
  () => {
    pages.products = 1;
    pages.processes = 1;
    pages.machines = 1;
    pages.warehouses = 1;
    pages.defects = 1;
    pages.exceptions = 1;
  },
  { deep: true },
);

function switchTab(key: TabKey): void {
  activeTab.value = key;
}

// ---------- 筛选与分页 ----------
const filteredList = computed<any[]>(() => {
  const tab = activeTab.value;
  if (tab === 'logs') return logs.value;
  if (tab === 'users') return filteredUsers.value;
  if (!isDictionaryTab.value) return [];
  const f = filters[tab as MaintainTab] ?? filters.products;
  const q = f.q.trim().toLowerCase();
  const statusOk = (enabled: boolean) => f.status === 'all' || (f.status === 'on' ? enabled : !enabled);
  if (tab === 'products') {
    return products.value
      .filter(
        (p) =>
          statusOk(p.enabled) &&
          (!q ||
            p.materialCode.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q) ||
            (p.spec ?? '').toLowerCase().includes(q)),
      )
      .sort((a, b) => a.materialCode.localeCompare(b.materialCode));
  }
  if (tab === 'processes') {
    return processes.value
      .filter(
        (p) =>
          statusOk(p.enabled) &&
          (f.ws === 'all' || p.workshopCode === f.ws) &&
          (!q || p.processCode.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        const ws = a.workshopCode === b.workshopCode ? 0 : a.workshopCode === 'CHAO_HAN' ? -1 : 1;
        return ws !== 0 ? ws : a.sortNo - b.sortNo || a.processCode.localeCompare(b.processCode);
      });
  }
  if (tab === 'machines') {
    return machines.value
      .filter(
        (m) =>
          statusOk(m.enabled) &&
          (f.ws === 'all' || m.workshopCode === f.ws) &&
          (!q ||
            m.code.toLowerCase().includes(q) ||
            m.name.toLowerCase().includes(q) ||
            (m.lineType ?? '').toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        const ws = a.workshopCode === b.workshopCode ? 0 : a.workshopCode === 'CHAO_HAN' ? -1 : 1;
        return ws !== 0 ? ws : a.code.localeCompare(b.code);
      });
  }
  if (tab === 'warehouses') {
    return warehouses.value
      .filter(
        (w) =>
          statusOk(w.enabled) &&
          (!q ||
            w.code.toLowerCase().includes(q) ||
            w.name.toLowerCase().includes(q) ||
            w.type.toLowerCase().includes(q) ||
            (w.note ?? '').toLowerCase().includes(q)),
      )
      .sort((a, b) => a.code.localeCompare(b.code));
  }
  if (tab === 'defects') {
    return defects.value
      .filter(
        (d) =>
          statusOk(d.enabled) &&
          (!q ||
            d.code.toLowerCase().includes(q) ||
            d.name.toLowerCase().includes(q) ||
            (d.type ?? '').toLowerCase().includes(q)),
      )
      .sort((a, b) => a.code.localeCompare(b.code));
  }
  return exceptions.value
    .filter(
      (e) =>
        statusOk(e.enabled) &&
        (!q || e.code.toLowerCase().includes(q) || e.name.toLowerCase().includes(q)),
    )
    .sort((a, b) => a.sortNo - b.sortNo || a.code.localeCompare(b.code));
});

const filteredUsers = computed<SysUser[]>(() => {
  const q = userFilter.q.trim().toLowerCase();
  return users.value.filter(
    (u) =>
      (userFilter.role === 'all' || u.roleCode === userFilter.role) &&
      (userFilter.ws === 'all' || u.workshopCode === userFilter.ws) &&
      (userFilter.status === 'all' || (userFilter.status === 'on' ? u.enabled : !u.enabled)) &&
      (!q ||
        u.employeeNo.toLowerCase().includes(q) ||
        u.name.toLowerCase().includes(q) ||
        (u.feishuOpenId ?? '').toLowerCase().includes(q)),
  );
});

const userPageCount = computed(() => Math.max(1, Math.ceil(filteredUsers.value.length / USERS_PAGE_SIZE)));
const pagedUsers = computed<SysUser[]>(() => {
  const start = (userPage.value - 1) * USERS_PAGE_SIZE;
  return filteredUsers.value.slice(start, start + USERS_PAGE_SIZE);
});

const totalForTab = computed(() =>
  isLogs.value
    ? logsTotal.value
    : isUsers.value
      ? users.value.length
      : isDictionaryTab.value
        ? tabCount(activeTab.value) ?? 0
        : 0,
);
const totalFiltered = computed(() =>
  isLogs.value
    ? logsTotal.value
    : isUsers.value
      ? filteredUsers.value.length
      : isDictionaryTab.value
        ? filteredList.value.length
        : 0,
);
const curPage = computed(() =>
  isLogs.value
    ? logsPage.value
    : isUsers.value
      ? userPage.value
      : isDictionaryTab.value
        ? pages[activeTab.value as MaintainTab]
        : 1,
);
const pageCount = computed(() => {
  if (isUsers.value) return userPageCount.value;
  const size = isLogs.value ? LOG_PAGE_SIZE : PAGE_SIZE;
  return Math.max(1, Math.ceil(totalFiltered.value / size));
});
const pagedRows = computed<any[]>(() => {
  if (isLogs.value) return logs.value;
  if (isUsers.value) return pagedUsers.value;
  const start = (curPage.value - 1) * PAGE_SIZE;
  return filteredList.value.slice(start, start + PAGE_SIZE);
});

function goPage(delta: number): void {
  if (!isGenericTab.value) return;
  const next = Math.min(pageCount.value, Math.max(1, curPage.value + delta));
  if (isLogs.value) {
    if (next !== curPage.value) void loadLogs(next);
    return;
  }
  if (isUsers.value) {
    userPage.value = next;
    return;
  }
  if (!isDictionaryTab.value) return;
  pages[activeTab.value as MaintainTab] = next;
}

const searchPlaceholder = computed(() => {
  switch (activeTab.value) {
    case 'products':
      return '搜索物料编号 / 产品名 / 规格';
    case 'processes':
      return '搜索工序编码 / 工序名称';
    case 'machines':
      return '搜索机台编码 / 名称 / 线别';
    case 'warehouses':
      return '搜索仓库编码 / 名称 / 说明';
    case 'defects':
      return '搜索不良编码 / 名称 / 类型';
    case 'exceptions':
      return '搜索异常编码 / 名称';
    case 'users':
      return '搜索工号 / 姓名 / 飞书 Open ID';
    case 'workorders':
      return '搜索工单号 / 物料编码 / 产品名 / 销售单号';
    case 'oplogs':
      return '搜索操作人 / 动作 / 对象 / 摘要';
    case 'overview':
    case 'sync':
      return '';
    default:
      return '搜索操作人 / 动作 / 对象 / 字段 / 前后值';
  }
});

function wsShort(code: string | null | undefined): string {
  if (code === 'CHAO_HAN') return '超焊';
  if (code === 'BAN_BAO') return '板包';
  if (code === 'ALL') return '全部车间';
  return code || '—';
}

function routeFor(product: Product): { code: string; label: string; steps: Process[] }[] {
  return WS_OPTIONS.map((ws) => ({
    ...ws,
    steps: processes.value
      .filter(
        (p) =>
          p.enabled &&
          p.workshopCode === ws.code &&
          (p.allProducts || p.productIds.includes(product.id)),
      )
      .sort((a, b) => a.sortNo - b.sortNo),
  }));
}

// ---------- 面板副标题 ----------
const panelSubParts = computed(() => {
  const chaoProc = processes.value.filter((p) => p.workshopCode === 'CHAO_HAN');
  const banProc = processes.value.filter((p) => p.workshopCode === 'BAN_BAO');
  const chaoMach = machines.value.filter((m) => m.workshopCode === 'CHAO_HAN');
  const banMach = machines.value.filter((m) => m.workshopCode === 'BAN_BAO');
  switch (activeTab.value) {
    case 'products':
      return { text: `产品启用 ${countOn(products.value)} / 共 ${products.value.length} 个` };
    case 'processes':
      return {
        text: `超焊启用 ${countOn(chaoProc)} / 共 ${chaoProc.length} · 板包启用 ${countOn(banProc)} / 共 ${banProc.length}`,
      };
    case 'machines':
      return {
        text: `超焊机台启用 ${countOn(chaoMach)} / 共 ${chaoMach.length} · 板包线体启用 ${countOn(banMach)} / 共 ${banMach.length}`,
      };
    case 'warehouses':
      return {
        text: `仓库节点共 ${warehouses.value.length} 个 · 启用 ${countOn(warehouses.value)} 个`,
      };
    case 'defects':
      return { text: `不良代码启用 ${countOn(defects.value)} / 共 ${defects.value.length} 个` };
    case 'exceptions':
      return { text: `异常代码启用 ${countOn(exceptions.value)} / 共 ${exceptions.value.length} 个` };
    case 'users':
      return { text: `账号启用 ${countOn(users.value)} / 共 ${users.value.length} 个 · 7 类角色，按角色与车间控制权限` };
    case 'overview':
      return {
        text: overview.value
          ? `业务日期 ${overview.value.bizDate} · 金蝶${overview.value.kingdee.mode === 'hub' ? '实连' : 'mock'} · 工单明细 ${overview.value.kingdee.stats.workOrderLines} 行 · 金蝶产品 ${overview.value.kingdee.stats.kingdeeProducts} 个`
          : '主数据、金蝶同步与操作审计一屏总览',
      };
    case 'workorders':
      return {
        text: `MES 车间 ${woData.value?.summary.totalMes ?? 0} 条 / 全部 ${woData.value?.summary.totalAll ?? 0} 条 · 工单 ${woData.value?.summary.bills ?? 0} 张 · 最近同步 ${woData.value?.summary.latestSyncedAt ? fmtTime(woData.value.summary.latestSyncedAt) : '尚未同步'}`,
      };
    case 'sync':
      return {
        text: syncStatus.value
          ? `${syncStatus.value.mode === 'hub' ? '集成中心金蝶实连' : 'mock 演示模式'} · ${syncStatus.value.autoSyncEnabled ? `每 ${Math.round(syncStatus.value.intervalSeconds / 60)} 分钟自动同步` : '自动同步未启用'} · 最近同步 ${syncStatus.value.lastSyncedAt ? fmtTime(syncStatus.value.lastSyncedAt) : '尚未同步'}`
          : '查看同步状态、拉取批次并手动触发同步',
      };
    case 'oplogs':
      return { text: `共 ${opLogsTotal.value} 条 · 记录主数据、金蝶同步及各业务角色关键操作` };
    default:
      return { text: `共 ${logsTotal.value} 条 · 记录字典新增、编辑、删除、启用 / 停用操作` };
  }
});

// ---------- 变更记录格式化 ----------
const FIELD_LABELS: Record<string, string> = {
  materialCode: '物料编号',
  name: '名称',
  spec: '规格',
  unit: '单位',
  processCode: '工序编码',
  workshopCode: '车间',
  defaultMachineId: '默认机台',
  standardCapacity: '标准产能',
  allProducts: '全部产品',
  productIds: '适用产品',
  code: '编码',
  lineType: '线别',
  type: '类型',
  note: '说明',
  isVirtual: '虚拟节点',
  enabled: '状态',
  sortNo: '排序',
  roleCode: '角色',
  allWorkshops: '全部车间',
  feishuOpenId: '飞书 Open ID',
};
const ACTION_LABELS: Record<string, string> = {
  create: '新增',
  update: '编辑',
  delete: '删除',
  enable: '启用',
  disable: '停用',
  import: '导入',
};
const ENTITY_LABELS: Record<string, string> = {
  product: '产品',
  process: '工序',
  machine: '机台/线体',
  warehouse: '仓库',
  defect_code: '不良代码',
  exception_code: '异常代码',
};

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

function actionClass(action: string): string {
  if (action === 'create') return 'add';
  if (action === 'update') return 'edit';
  if (action === 'delete') return 'del';
  if (action === 'enable' || action === 'disable') return 'toggle';
  if (action === 'import') return 'import';
  return '';
}

function entityLabel(entityType: string, fallback?: string): string {
  return ENTITY_LABELS[entityType] ?? fallback ?? entityType;
}

function fieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? key;
}

function changeText(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'enabled') return value ? '启用' : '停用';
  if (key === 'roleCode') return USER_ROLE_LABELS[String(value)] ?? String(value);
  if (key === 'allWorkshops') return value ? '全部车间' : '指定车间';
  if (key === 'allProducts') return value ? '全部产品' : '指定产品';
  if (key === 'workshopCode') return wsShort(String(value));
  if (key === 'defaultMachineId') {
    const m = machineById.value.get(String(value));
    return m ? `${m.code} ${m.name}` : String(value);
  }
  if (key === 'productIds') {
    if (Array.isArray(value)) {
      return value
        .map((id) => productById.value.get(String(id))?.name ?? String(id))
        .join('、');
    }
    return String(value);
  }
  if (typeof value === 'boolean') return value ? '是' : '否';
  return String(value);
}

function logChanges(log: MasterChangeLog): { key: string; from: string; to: string }[] {
  if (!log.changes) return [];
  return Object.entries(log.changes).map(([key, val]) => ({
    key,
    from: changeText(key, val.from),
    to: changeText(key, val.to),
  }));
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function resourceOf(tab: MaintainTab): MasterResource {
  switch (tab) {
    case 'products':
      return 'products';
    case 'processes':
      return 'processes';
    case 'machines':
      return 'machines';
    case 'warehouses':
      return 'warehouses';
    case 'defects':
      return 'defect-codes';
    default:
      return 'exception-codes';
  }
}

function entityTypeOf(tab: MaintainTab): string {
  if (tab === 'defects') return 'defect_code';
  if (tab === 'products') return 'product';
  if (tab === 'processes') return 'process';
  if (tab === 'machines') return 'machine';
  if (tab === 'exceptions') return 'exception_code';
  return 'warehouse';
}

function rowCode(row: any): string {
  return activeTab.value === 'products' ? row.materialCode : row.code;
}

function rowName(row: any): string {
  return row.name;
}

// ---------- 新增 / 编辑弹层 ----------
const formOpen = ref(false);
const formMode = ref<'create' | 'edit'>('create');
const formTab = ref<MaintainTab>('products');
const editId = ref('');
const formError = ref('');
const saving = ref(false);
const form = reactive<Record<string, any>>({
  materialCode: '',
  name: '',
  spec: '',
  unit: '件',
  workshopCode: 'CHAO_HAN',
  processCode: '',
  defaultMachineId: '',
  standardCapacity: 60,
  allProducts: true,
  productIds: [] as string[],
  code: '',
  lineType: '',
  type: '外观',
  isVirtual: false,
  note: '',
});

const formUnit = computed(() => TABS.find((t) => t.key === formTab.value)?.unit ?? '');
const processMachines = computed(() =>
  machines.value.filter((m) => m.workshopCode === form.workshopCode),
);

function clearForm(): void {
  Object.assign(form, {
    materialCode: '',
    name: '',
    spec: '',
    unit: '件',
    workshopCode: 'CHAO_HAN',
    processCode: '',
    defaultMachineId: '',
    standardCapacity: 60,
    allProducts: true,
    productIds: [],
    code: '',
    lineType: '',
    type: formTab.value === 'defects' ? '外观' : '车间仓',
    isVirtual: false,
    note: '',
  });
}

function openCreate(): void {
  if (!isDictionaryTab.value) return;
  formTab.value = activeTab.value as MaintainTab;
  formMode.value = 'create';
  editId.value = '';
  formError.value = '';
  clearForm();
  formOpen.value = true;
}

function openEdit(row: any): void {
  if (!isDictionaryTab.value) return;
  formTab.value = activeTab.value as MaintainTab;
  formMode.value = 'edit';
  editId.value = row.id;
  formError.value = '';
  clearForm();
  if (formTab.value === 'products') {
    Object.assign(form, {
      materialCode: row.materialCode,
      name: row.name,
      spec: row.spec ?? '',
      unit: row.unit ?? '件',
    });
  } else if (formTab.value === 'processes') {
    Object.assign(form, {
      workshopCode: row.workshopCode,
      processCode: row.processCode,
      name: row.name,
      defaultMachineId: row.defaultMachineId ?? '',
      standardCapacity: row.standardCapacity,
      allProducts: row.allProducts,
      productIds: [...row.productIds],
    });
  } else if (formTab.value === 'machines') {
    Object.assign(form, {
      workshopCode: row.workshopCode,
      code: row.code,
      name: row.name,
      lineType: row.lineType ?? '',
    });
  } else if (formTab.value === 'warehouses') {
    Object.assign(form, {
      code: row.code,
      name: row.name,
      type: row.type,
      isVirtual: row.isVirtual,
      note: row.note ?? '',
    });
  } else if (formTab.value === 'defects') {
    Object.assign(form, {
      code: row.code,
      name: row.name,
      type: row.type ?? '',
    });
  } else {
    Object.assign(form, {
      code: row.code,
      name: row.name,
    });
  }
  formOpen.value = true;
}

function closeForm(): void {
  if (saving.value) return;
  formOpen.value = false;
  formError.value = '';
}

function onProcessWorkshopChange(): void {
  if (!processMachines.value.some((m) => m.id === form.defaultMachineId)) {
    form.defaultMachineId = '';
  }
}

function buildPayload(): Record<string, unknown> | null {
  const name = String(form.name ?? '').trim();
  if (!name) {
    formError.value = '名称不能为空';
    return null;
  }
  if (formTab.value === 'products') {
    const materialCode = String(form.materialCode ?? '').trim();
    if (!materialCode) {
      formError.value = '物料编号不能为空';
      return null;
    }
    const base = {
      name,
      spec: String(form.spec ?? '').trim(),
      unit: String(form.unit ?? '').trim() || '件',
    };
    return formMode.value === 'create' ? { materialCode, ...base } : base;
  }
  if (formTab.value === 'processes') {
    const processCode = String(form.processCode ?? '').trim();
    if (formMode.value === 'create' && !processCode) {
      formError.value = '工序编码不能为空';
      return null;
    }
    const cap = Number(form.standardCapacity);
    if (!Number.isFinite(cap) || cap < 1 || cap > 100000) {
      formError.value = '标准产能需为 1-100000 的整数';
      return null;
    }
    if (!form.allProducts && (!Array.isArray(form.productIds) || form.productIds.length === 0)) {
      formError.value = '请选择适用产品，或勾选“全部产品”';
      return null;
    }
    const common = {
      name,
      defaultMachineId: String(form.defaultMachineId ?? ''),
      standardCapacity: Math.round(cap),
      allProducts: !!form.allProducts,
      productIds: form.allProducts ? [] : [...(form.productIds as string[])],
    };
    return formMode.value === 'create'
      ? { processCode, workshopCode: form.workshopCode, ...common }
      : common;
  }
  if (formTab.value === 'machines') {
    const code = String(form.code ?? '').trim();
    if (formMode.value === 'create' && !code) {
      formError.value = '机台 / 线体编码不能为空';
      return null;
    }
    const common = { name, lineType: String(form.lineType ?? '').trim() };
    return formMode.value === 'create' ? { workshopCode: form.workshopCode, code, ...common } : common;
  }
  if (formTab.value === 'warehouses') {
    const code = String(form.code ?? '').trim();
    if (formMode.value === 'create' && !code) {
      formError.value = '仓库编码不能为空';
      return null;
    }
    const common = { name, type: form.type, note: String(form.note ?? '').trim() };
    return formMode.value === 'create' ? { code, isVirtual: !!form.isVirtual, ...common } : common;
  }
  if (formTab.value === 'defects') {
    const code = String(form.code ?? '').trim();
    if (formMode.value === 'create' && !code) {
      formError.value = '不良编码不能为空';
      return null;
    }
    const common = { name, type: String(form.type ?? '').trim() };
    return formMode.value === 'create' ? { code, ...common } : common;
  }
  const code = String(form.code ?? '').trim();
  if (formMode.value === 'create' && !code) {
    formError.value = '异常编码不能为空';
    return null;
  }
  return formMode.value === 'create' ? { code, name } : { name };
}

async function saveForm(): Promise<void> {
  if (saving.value) return;
  formError.value = '';
  const payload = buildPayload();
  if (!payload) return;
  saving.value = true;
  try {
    const resource = resourceOf(formTab.value);
    if (formMode.value === 'create') {
      await masterDataApi.create(resource, payload);
    } else {
      await masterDataApi.update(resource, editId.value, payload);
    }
    formOpen.value = false;
    toast(`${formMode.value === 'create' ? '已新增' : '已保存'}${formUnit.value}`);
    await loadBootstrap();
    await loadLogsTotal();
    await loadOverview(true);
    if (isLogs.value) await loadLogs(1);
  } catch (error) {
    formError.value = error instanceof ApiError ? error.message : '保存失败，请重试';
  } finally {
    saving.value = false;
  }
}

// ---------- 启用 / 停用确认 ----------
const confirmOpen = ref(false);
const confirmTarget = ref<{ tab: MaintainTab; id: string; code: string; name: string; enabled: boolean } | null>(null);
const confirmBusy = ref(false);
const confirmError = ref('');

const confirmImpact = computed(() => {
  const t = confirmTarget.value;
  if (!t) return '';
  const map: Record<MaintainTab, string> = {
    products: `停用后新排产不可选该产品，历史工单与报工记录保留。`,
    processes: `停用后新排产与报工不可选该工序；已被引用的工序只能停用，历史记录保留。`,
    machines: `停用后新任务不可选该机台 / 线体，历史报工与任务记录保留。`,
    warehouses: `停用后新物流单不可选该仓库，历史库存与流水记录保留。`,
    defects: `停用后新报工不可选该不良代码，历史缺陷记录保留。`,
    exceptions: `停用后新异常单不可选该异常代码，历史异常单快照与展示保留。`,
  };
  if (t.enabled) return map[t.tab];
  return `启用后新单据可重新选择该${formUnitFor(t.tab)}（启用操作立即生效）。`;
});

function formUnitFor(tab: MaintainTab): string {
  return TABS.find((t) => t.key === tab)?.unit ?? '';
}

function askToggle(tab: MaintainTab, row: any): void {
  confirmTarget.value = {
    tab,
    id: row.id,
    code: rowCode(row),
    name: rowName(row),
    enabled: row.enabled,
  };
  confirmError.value = '';
  confirmOpen.value = true;
}

function closeConfirm(): void {
  if (confirmBusy.value) return;
  confirmOpen.value = false;
  confirmError.value = '';
}

async function doToggle(): Promise<void> {
  const t = confirmTarget.value;
  if (!t || confirmBusy.value) return;
  confirmBusy.value = true;
  confirmError.value = '';
  try {
    const resource = resourceOf(t.tab);
    if (t.enabled) await masterDataApi.disable(resource, t.id);
    else await masterDataApi.enable(resource, t.id);
    confirmOpen.value = false;
    toast(`已${t.enabled ? '停用' : '启用'} ${t.name}`);
    await loadBootstrap();
    await loadLogsTotal();
    await loadOverview(true);
    if (isLogs.value) await loadLogs(logsPage.value);
  } catch (error) {
    confirmError.value = error instanceof ApiError ? error.message : '操作失败，请重试';
  } finally {
    confirmBusy.value = false;
  }
}

// ---------- 删除确认 ----------
const deleteOpen = ref(false);
const deleteTarget = ref<{ tab: DeleteTab; id: string; code: string; name: string; meta?: string } | null>(null);
const deleteBusy = ref(false);
const deleteError = ref('');

const deleteImpact = computed(() => {
  const t = deleteTarget.value;
  if (!t) return '';
  if (t.tab === 'users') {
    return '删除账号后不可恢复，将同时清理其登录会话。当前登录账号、最后一个启用的系统管理员，或已有生产 / 报工 / 考勤 / 异常等业务记录的账号不能删除，只能停用。';
  }
  return '删除后不可恢复。仅未被业务单据引用、且删除后仍保留有效启用项的数据可删除；若已被排产、任务、物流、报工、异常等记录引用，系统会拦截并提示改用“停用”。';
});

function askDelete(tab: DeleteTab, row: any): void {
  deleteTarget.value = {
    tab,
    id: row.id,
    code: tab === 'users' ? row.employeeNo : tab === 'products' ? row.materialCode : row.code,
    name: row.name,
    meta: tab === 'users' ? row.roleLabel : '',
  };
  deleteError.value = '';
  deleteOpen.value = true;
}

function closeDelete(): void {
  if (deleteBusy.value) return;
  deleteOpen.value = false;
  deleteError.value = '';
}

async function doDelete(): Promise<void> {
  const t = deleteTarget.value;
  if (!t || deleteBusy.value) return;
  deleteBusy.value = true;
  deleteError.value = '';
  try {
    if (t.tab === 'users') await masterDataApi.removeUser(t.id);
    else await masterDataApi.remove(resourceOf(t.tab), t.id);
    deleteOpen.value = false;
    toast(`已删除${t.tab === 'users' ? '账号' : formUnitFor(t.tab)} ${t.name}`);
    await loadBootstrap();
    await loadLogsTotal();
    await loadOverview(true);
    if (t.tab === 'users') await loadUsers();
    if (isLogs.value) await loadLogs(1);
    if (isOpLogs.value) await loadOperationLogs(1, true);
  } catch (error) {
    deleteError.value = error instanceof ApiError ? error.message : '删除失败，请重试';
  } finally {
    deleteBusy.value = false;
  }
}

// ---------- 行内修改记录弹层 ----------
const rowLogOpen = ref(false);
const rowLogLoading = ref(false);
const rowLogTitle = ref('');
const rowLogItems = ref<MasterChangeLog[]>([]);

async function openRowLogs(tab: MaintainTab, row: any): Promise<void> {
  const code = rowCode(row);
  rowLogTitle.value = `${rowName(row)} · ${code}`;
  rowLogItems.value = [];
  rowLogOpen.value = true;
  rowLogLoading.value = true;
  try {
    const data = await masterDataApi.changeLogs({ entityType: entityTypeOf(tab), query: code, page: 1, pageSize: 50 });
    rowLogItems.value = data.list.filter((l) => l.entityNo === code);
  } catch (error) {
    toast(error instanceof ApiError ? error.message : '加载修改记录失败');
    rowLogOpen.value = false;
  } finally {
    rowLogLoading.value = false;
  }
}

function closeRowLog(): void {
  rowLogOpen.value = false;
}

// ---------- 人员权限：新增 / 编辑 / 启停 ----------
const userModalOpen = ref(false);
const userMode = ref<'create' | 'edit'>('create');
const userEditId = ref('');
const userFormError = ref('');
const userSaving = ref(false);
const userForm = reactive({
  employeeNo: '',
  name: '',
  roleCode: 'worker',
  workshopCode: 'CHAO_HAN',
  allWorkshops: false,
  feishuOpenId: '',
});
const userNeedsWorkshop = computed(() => userForm.roleCode === 'worker' || userForm.roleCode === 'leader');
const userRoleHint = computed(() => roles.value.find((r) => r.roleCode === userForm.roleCode) ?? null);

function onUserRoleChange(): void {
  if (userNeedsWorkshop.value) {
    userForm.allWorkshops = false;
    if (!userForm.workshopCode) userForm.workshopCode = 'CHAO_HAN';
  } else {
    userForm.allWorkshops = true;
    userForm.workshopCode = '';
  }
}

function onAllWorkshopsChange(): void {
  if (userForm.allWorkshops) {
    userForm.workshopCode = '';
  } else if (!userForm.workshopCode) {
    userForm.workshopCode = 'CHAO_HAN';
  }
}

function openUserCreate(): void {
  userMode.value = 'create';
  userEditId.value = '';
  userFormError.value = '';
  Object.assign(userForm, {
    employeeNo: '',
    name: '',
    roleCode: 'worker',
    workshopCode: 'CHAO_HAN',
    allWorkshops: false,
    feishuOpenId: '',
  });
  userModalOpen.value = true;
}

function openUserEdit(row: SysUser): void {
  userMode.value = 'edit';
  userEditId.value = row.id;
  userFormError.value = '';
  Object.assign(userForm, {
    employeeNo: row.employeeNo,
    name: row.name,
    roleCode: row.roleCode,
    workshopCode: row.allWorkshops ? '' : row.workshopCode ?? 'CHAO_HAN',
    allWorkshops: row.allWorkshops,
    feishuOpenId: row.feishuOpenId ?? '',
  });
  userModalOpen.value = true;
}

function closeUserModal(): void {
  if (userSaving.value) return;
  userModalOpen.value = false;
  userFormError.value = '';
}

async function saveUser(): Promise<void> {
  if (userSaving.value) return;
  userFormError.value = '';
  const employeeNo = userForm.employeeNo.trim();
  const name = userForm.name.trim();
  if (userMode.value === 'create' && !employeeNo) {
    userFormError.value = '工号不能为空';
    return;
  }
  if (!name) {
    userFormError.value = '姓名不能为空';
    return;
  }
  if (!userForm.roleCode) {
    userFormError.value = '请选择角色';
    return;
  }
  if (userNeedsWorkshop.value && !userForm.workshopCode) {
    userFormError.value = '员工与班组长必须指定所属车间';
    return;
  }
  if (!userNeedsWorkshop.value && !userForm.allWorkshops && !userForm.workshopCode) {
    userFormError.value = '未勾选全部车间时必须指定所属车间';
    return;
  }
  const payload = {
    name,
    roleCode: userForm.roleCode,
    workshopCode: userForm.allWorkshops ? '' : userForm.workshopCode,
    allWorkshops: userForm.allWorkshops,
    feishuOpenId: userForm.feishuOpenId.trim(),
  };
  userSaving.value = true;
  try {
    if (userMode.value === 'create') {
      await masterDataApi.createUser({ employeeNo, ...payload });
    } else {
      await masterDataApi.updateUser(userEditId.value, payload);
    }
    userModalOpen.value = false;
    toast(`${userMode.value === 'create' ? '已新增' : '已保存'}账号 ${name}`);
    await loadUsers();
    await loadOverview(true);
  } catch (error) {
    userFormError.value = error instanceof ApiError ? error.message : '保存失败，请重试';
  } finally {
    userSaving.value = false;
  }
}

const userConfirmOpen = ref(false);
const userConfirmTarget = ref<SysUser | null>(null);
const userConfirmBusy = ref(false);
const userConfirmError = ref('');

function askUserToggle(row: SysUser): void {
  userConfirmTarget.value = row;
  userConfirmError.value = '';
  userConfirmOpen.value = true;
}

function closeUserConfirm(): void {
  if (userConfirmBusy.value) return;
  userConfirmOpen.value = false;
  userConfirmError.value = '';
}

async function doUserToggle(): Promise<void> {
  const t = userConfirmTarget.value;
  if (!t || userConfirmBusy.value) return;
  userConfirmBusy.value = true;
  userConfirmError.value = '';
  try {
    if (t.enabled) await masterDataApi.disableUser(t.id);
    else await masterDataApi.enableUser(t.id);
    userConfirmOpen.value = false;
    toast(`已${t.enabled ? '停用' : '启用'}账号 ${t.name}`);
    await loadUsers();
    await loadOverview(true);
  } catch (error) {
    userConfirmError.value = error instanceof ApiError ? error.message : '操作失败，请重试';
  } finally {
    userConfirmBusy.value = false;
  }
}

// ---------- 产品 XLSX 模板 / 导入 ----------
const importOpen = ref(false);
const importFileName = ref('');
const importRows = ref<{ line: number; materialCode: string; name: string; spec: string; unit: string }[]>([]);
const importErrors = ref<string[]>([]);
const importSuccess = ref(0);
const importDone = ref(false);
const importing = ref(false);
const importParsing = ref(false);

function openImport(): void {
  importFileName.value = '';
  importRows.value = [];
  importErrors.value = [];
  importSuccess.value = 0;
  importDone.value = false;
  importOpen.value = true;
}

function closeImport(): void {
  if (importing.value || importParsing.value) return;
  importOpen.value = false;
}

function downloadTemplate(): void {
  downloadXlsx('产品主数据导入模板.xlsx', [
    {
      name: '产品主数据',
      head: ['物料编号', '产品名', '规格', '单位'],
      rows: [['P3', '水路板 Max', '标准', '件']],
      widths: [24, 28, 16, 10],
    },
  ]);
}

async function onImportFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  importFileName.value = file.name;
  importRows.value = [];
  importErrors.value = [];
  importDone.value = false;
  importSuccess.value = 0;
  if (!/\.xlsx$/i.test(file.name)) {
    importErrors.value = ['仅支持 .xlsx 文件，请使用 Excel / WPS 另存为 XLSX 后重新选择'];
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    importErrors.value = ['文件超过 5MB，请拆分或精简后再导入'];
    return;
  }
  importParsing.value = true;
  try {
    const rows = await parseXlsxFirstSheet(await file.arrayBuffer());
    const nonEmpty = rows
      .map((cells, idx) => ({ cells, lineNo: idx + 1 }))
      .filter((x) => x.cells.some((c) => String(c ?? '').trim() !== ''));
    if (!nonEmpty.length) {
      importErrors.value = ['文件为空或没有可导入的数据行'];
      return;
    }
    const headerMatch = nonEmpty[0].cells.slice(0, 4).some((c) => /物料编号|materialcode/i.test(String(c ?? '').trim()));
    const dataRows = headerMatch ? nonEmpty.slice(1) : nonEmpty;
    if (!dataRows.length) {
      importErrors.value = ['文件中只有表头，没有数据行'];
      return;
    }
    if (dataRows.length > 200) {
      importErrors.value = ['单次最多导入 200 条，请拆分文件后再导入'];
      return;
    }
    const errs: string[] = [];
    const parsed: typeof importRows.value = [];
    dataRows.forEach(({ cells, lineNo }) => {
      const materialCode = String(cells[0] ?? '').trim();
      const name = String(cells[1] ?? '').trim();
      if (!materialCode || !name) {
        errs.push(`第 ${lineNo} 行：物料编号和产品名必填`);
        return;
      }
      parsed.push({
        line: lineNo,
        materialCode,
        name,
        spec: String(cells[2] ?? '').trim(),
        unit: String(cells[3] ?? '').trim() || '件',
      });
    });
    importRows.value = parsed;
    importErrors.value = errs;
  } catch (error) {
    importErrors.value = [error instanceof Error ? `解析 XLSX 失败：${error.message}` : '解析 XLSX 失败，请确认文件未损坏'];
  } finally {
    importParsing.value = false;
  }
}

async function runImport(): Promise<void> {
  if (importing.value || importRows.value.length === 0) return;
  importing.value = true;
  importErrors.value = [];
  importSuccess.value = 0;
  importDone.value = false;
  const errs: string[] = [];
  let ok = 0;
  for (const row of importRows.value) {
    try {
      await masterDataApi.create('products', {
        materialCode: row.materialCode,
        name: row.name,
        spec: row.spec,
        unit: row.unit,
      });
      ok += 1;
    } catch (error) {
      errs.push(`第 ${row.line} 行（${row.materialCode}）：${error instanceof ApiError ? error.message : '导入失败'}`);
    }
  }
  importSuccess.value = ok;
  importErrors.value = errs;
  importDone.value = true;
  importing.value = false;
  if (ok > 0) {
    toast(`已导入 ${ok} 条产品`);
    await loadBootstrap();
    await loadLogsTotal();
    await loadOverview(true);
    if (isLogs.value) await loadLogs(1);
  }
}

// ---------- 变更记录导出 XLSX ----------
const exportingLogs = ref(false);

async function exportLogs(): Promise<void> {
  if (exportingLogs.value) return;
  exportingLogs.value = true;
  try {
    const entityType = logType.value === 'all' ? undefined : logType.value;
    const data = await masterDataApi.exportChangeLogs({ entityType, query: logQ.value.trim() || undefined });
    if (!data.list.length) {
      toast('当前筛选下没有可导出的变更记录');
      return;
    }
    const rows = data.list.map((log) => {
      const chgs = logChanges(log);
      return [
        fmtTime(log.createdAt),
        log.operatorName || '系统',
        actionLabel(log.action),
        entityLabel(log.entityType, log.entityTypeLabel),
        wsShort(log.workshopCode),
        log.entityNo,
        log.entityName || '',
        chgs.map((c) => fieldLabel(c.key)).join('；') || '—',
        chgs.map((c) => c.from).join('；') || '—',
        chgs.map((c) => c.to).join('；') || log.summary || '—',
      ];
    });
    const fileName = safeFileName('MES_主数据变更记录.xlsx');
    const sheets: XlsxSheet[] = [
      {
        name: safeSheetName('主数据变更记录'),
        head: ['时间', '操作人', '动作', '字典类型', '车间', '对象编码', '对象名称', '变更字段', '变更前', '变更后'],
        rows,
        widths: [18, 12, 8, 12, 10, 14, 18, 16, 22, 22],
      },
    ];
    downloadXlsx(fileName, sheets);
    masterDataApi
      .logChangeLogExport({
        fileName,
        sheetCount: 1,
        rowCount: rows.length,
        filterJson: { entityType: logType.value, query: logQ.value.trim() },
      })
      .catch(() => undefined);
    toast(`已导出主数据变更记录 ${rows.length} 行 XLSX`);
  } catch (error) {
    toast(error instanceof ApiError ? error.message : '导出变更记录失败');
  } finally {
    exportingLogs.value = false;
  }
}

function isAdminPollPaused(): boolean {
  return (
    loading.value ||
    overviewLoading.value ||
    woLoading.value ||
    syncStatusLoading.value ||
    opLogsLoading.value ||
    logsLoading.value ||
    usersLoading.value ||
    syncing.value ||
    saving.value ||
    importing.value ||
    importParsing.value ||
    confirmBusy.value ||
    deleteBusy.value ||
    userSaving.value ||
    userConfirmBusy.value ||
    formOpen.value ||
    confirmOpen.value ||
    deleteOpen.value ||
    rowLogOpen.value ||
    userModalOpen.value ||
    userConfirmOpen.value ||
    importOpen.value
  );
}

async function silentRefreshActiveTab(): Promise<boolean> {
  if (isAdminPollPaused()) return true;
  const tab = activeTab.value;
  try {
    if (tab === 'overview') {
      const ov = await masterDataApi.overview();
      if (activeTab.value !== tab || isAdminPollPaused()) return true;
      overview.value = ov;
      const c = ov.counts;
      if (
        c.products.total !== products.value.length ||
        c.processes.total !== processes.value.length ||
        c.machines.total !== machines.value.length ||
        c.warehouses.total !== warehouses.value.length ||
        c.defects.total !== defects.value.length ||
        c.exceptions.total !== exceptions.value.length
      ) {
        const boot = await masterDataApi.bootstrap();
        if (activeTab.value !== tab || isAdminPollPaused()) return true;
        applyBootstrap(boot);
      }
      return true;
    }
    if (isDictionaryTab.value) {
      const boot = await masterDataApi.bootstrap();
      if (isAdminPollPaused() || !isDictionaryTab.value) return true;
      applyBootstrap(boot);
      if (loadError.value) loadError.value = '';
      const t = activeTab.value as MaintainTab;
      const maxPage = Math.max(1, Math.ceil(filteredList.value.length / PAGE_SIZE));
      if (pages[t] > maxPage) pages[t] = maxPage;
      return true;
    }
    if (tab === 'users') {
      const data = await masterDataApi.users();
      if (activeTab.value !== tab || isAdminPollPaused()) return true;
      users.value = data;
      const maxPage = Math.max(1, Math.ceil(filteredUsers.value.length / USERS_PAGE_SIZE));
      if (userPage.value > maxPage) userPage.value = maxPage;
      return true;
    }
    if (tab === 'logs') {
      const page = logsPage.value;
      const entityType = logType.value === 'all' ? undefined : logType.value;
      const query = logQ.value.trim() || undefined;
      let data = await masterDataApi.changeLogs({ entityType, query, page, pageSize: LOG_PAGE_SIZE });
      if (activeTab.value !== tab || isAdminPollPaused()) return true;
      if ((logType.value === 'all' ? undefined : logType.value) !== entityType) return true;
      if ((logQ.value.trim() || undefined) !== query) return true;
      const maxPage = Math.max(1, Math.ceil(data.total / LOG_PAGE_SIZE));
      if (page > maxPage) {
        data = await masterDataApi.changeLogs({ entityType, query, page: maxPage, pageSize: LOG_PAGE_SIZE });
        if (activeTab.value !== tab || isAdminPollPaused()) return true;
      }
      logs.value = data.list;
      logsTotal.value = data.total;
      logsPage.value = data.page;
      return true;
    }
    if (tab === 'workorders') {
      const page = woPage.value;
      const snapshot = `${woScope.value}|${woWorkshop.value}|${woStatus.value}|${woQ.value.trim()}|${page}`;
      let data = await kingdeeAdminApi.workOrders({
        query: woQ.value.trim() || undefined,
        workshop: woWorkshop.value || undefined,
        status: woStatus.value || undefined,
        scope: woScope.value,
        page,
        pageSize: WO_PAGE_SIZE,
      });
      if (activeTab.value !== tab || isAdminPollPaused()) return true;
      if (`${woScope.value}|${woWorkshop.value}|${woStatus.value}|${woQ.value.trim()}|${woPage.value}` !== snapshot) return true;
      const maxPage = Math.max(1, Math.ceil(data.total / WO_PAGE_SIZE));
      if (page > maxPage) {
        data = await kingdeeAdminApi.workOrders({
          query: woQ.value.trim() || undefined,
          workshop: woWorkshop.value || undefined,
          status: woStatus.value || undefined,
          scope: woScope.value,
          page: maxPage,
          pageSize: WO_PAGE_SIZE,
        });
        if (activeTab.value !== tab || isAdminPollPaused()) return true;
      }
      woData.value = data;
      woPage.value = data.page;
      return true;
    }
    if (tab === 'sync') {
      const data = await kingdeeAdminApi.syncStatus();
      if (activeTab.value !== tab || isAdminPollPaused()) return true;
      syncStatus.value = data;
      return true;
    }
    if (tab === 'oplogs') {
      const page = opLogsPage.value;
      const module = opLogModule.value === 'all' ? undefined : opLogModule.value;
      const query = opLogQ.value.trim() || undefined;
      let data = await masterDataApi.operationLogs({ module, query, page, pageSize: OPLOG_PAGE_SIZE });
      if (activeTab.value !== tab || isAdminPollPaused()) return true;
      if ((opLogModule.value === 'all' ? undefined : opLogModule.value) !== module) return true;
      if ((opLogQ.value.trim() || undefined) !== query) return true;
      const maxPage = Math.max(1, Math.ceil(data.total / OPLOG_PAGE_SIZE));
      if (page > maxPage) {
        data = await masterDataApi.operationLogs({ module, query, page: maxPage, pageSize: OPLOG_PAGE_SIZE });
        if (activeTab.value !== tab || isAdminPollPaused()) return true;
      }
      opLogs.value = data.list;
      opLogsTotal.value = data.total;
      opLogsPage.value = data.page;
      return true;
    }
    return true;
  } catch {
    return false;
  }
}

useAutoRefresh(silentRefreshActiveTab, { isPaused: isAdminPollPaused });

onMounted(async () => {
  await Promise.all([loadBootstrap(), loadLogsTotal(), loadHealth(), loadUsers(), loadRoles(), loadOverview()]);
});

onBeforeUnmount(() => {
  if (toastTimer) clearTimeout(toastTimer);
  if (woSearchTimer) clearTimeout(woSearchTimer);
  if (opSearchTimer) clearTimeout(opSearchTimer);
  if (logSearchTimer) clearTimeout(logSearchTimer);
});
</script>

<template>
  <PcShell>
    <div class="ad-app">
      <section class="ad-hero">
        <div class="ad-hero-main">
          <div class="ad-eyebrow">SYSTEM ADMIN · MASTER DATA CONSOLE</div>
          <h2>主数据控制台</h2>
          <div class="ad-hero-sub">
            {{ session.user?.name }} · 仅 PC 端 · 业务日期 {{ shortDate }}
          </div>
        </div>
        <div class="ad-hero-side">
          <span class="ad-hero-pill">管理员 PC</span>
          <span class="ad-hero-pill soft">产品 · 工序 · 机台线体 · 仓库 · 不良代码 · 异常代码 · 人员权限可维护</span>
        </div>
      </section>

      <div class="ad-kpis">
        <button
          v-for="card in kpiCards"
          :key="card.key"
          type="button"
          class="ad-kpi"
          :class="card.cls"
          @click="switchTab(card.key)"
        >
          <span class="ad-kpi-top">
            <span>{{ card.label }}</span>
            <span class="ad-kpi-ico">{{ card.ico }}</span>
          </span>
          <span class="ad-kpi-v">{{ card.on }}<small>/ {{ card.total }} 启用</small></span>
          <span class="ad-kpi-d">{{ card.desc }}</span>
        </button>
      </div>

      <nav class="ad-tabs" aria-label="主数据页签">
        <button
          v-for="tab in TABS"
          :key="tab.key"
          type="button"
          class="ad-tab"
          :class="{ on: activeTab === tab.key }"
          @click="switchTab(tab.key)"
        >
          {{ tab.label }}
          <i>{{ tabCount(tab.key) }}</i>
        </button>
      </nav>

      <div v-if="loadError" class="ad-alert danger">
        <b>加载主数据失败</b>
        <span>{{ loadError }}</span>
        <button type="button" class="btn sm" style="margin-left: 10px" @click="loadBootstrap">重试</button>
      </div>

      <section class="ad-panel" :data-adm-panel="activeTab">
        <div class="ad-panel-head">
          <div class="ad-panel-title">
            <div class="ad-panel-ico">{{ curTab.icon }}</div>
            <div>
              <h3>{{ curTab.title }}</h3>
              <p>{{ panelSubParts.text }}</p>
            </div>
          </div>
          <div class="ad-panel-tools">
            <template v-if="activeTab === 'products'">
              <button type="button" class="btn" @click="downloadTemplate">下载模板</button>
              <button type="button" class="btn" @click="openImport">导入 XLSX</button>
              <button type="button" class="btn primary" @click="openCreate">+ 新增产品</button>
            </template>
            <template v-else-if="activeTab === 'logs'">
              <button type="button" class="btn primary" :disabled="exportingLogs" @click="exportLogs">
                {{ exportingLogs ? '导出中…' : '导出 XLSX' }}
              </button>
            </template>
            <template v-else-if="activeTab === 'users'">
              <button type="button" class="btn primary" @click="openUserCreate">+ 新增账号</button>
            </template>
            <template v-else-if="activeTab === 'workorders'">
              <button type="button" class="btn" :disabled="woLoading" @click="loadWorkOrders(woPage)">
                {{ woLoading ? '刷新中…' : '刷新工单' }}
              </button>
              <button type="button" class="btn primary" :disabled="syncing" @click="triggerKingdeeSync">
                {{ syncing ? '同步中…' : '立即同步金蝶' }}
              </button>
            </template>
            <template v-else-if="activeTab === 'sync'">
              <button type="button" class="btn" :disabled="syncStatusLoading" @click="loadSyncStatus()">
                {{ syncStatusLoading ? '刷新中…' : '刷新状态' }}
              </button>
              <button type="button" class="btn primary" :disabled="syncing || syncStatus?.running" @click="triggerKingdeeSync">
                {{ syncing || syncStatus?.running ? '同步进行中…' : '立即同步金蝶' }}
              </button>
            </template>
            <template v-else-if="activeTab === 'oplogs'">
              <button type="button" class="btn" :disabled="opLogsLoading" @click="loadOperationLogs(opLogsPage)">
                {{ opLogsLoading ? '刷新中…' : '刷新日志' }}
              </button>
            </template>
            <template v-else-if="activeTab === 'overview'">
              <button type="button" class="btn" :disabled="overviewLoading" @click="loadOverview()">
                {{ overviewLoading ? '刷新中…' : '刷新概览' }}
              </button>
              <button type="button" class="btn primary" :disabled="syncing" @click="triggerKingdeeSync">
                {{ syncing ? '同步中…' : '立即同步金蝶' }}
              </button>
            </template>
            <template v-else>
              <button type="button" class="btn primary" @click="openCreate">
                + 新增{{ curTab.unit }}
              </button>
            </template>
          </div>
        </div>

        <template v-if="isGenericTab">
        <div class="ad-toolbar">
          <div class="ad-toolbar-left">
            <label v-if="activeTab === 'logs'" class="ad-search">
              <span class="ad-search-ico">⌕</span>
              <input v-model="logQ" type="search" :placeholder="searchPlaceholder" />
              <button v-if="logQ" type="button" class="ad-search-clear" @click="logQ = ''">×</button>
            </label>
            <label v-else-if="activeTab === 'users'" class="ad-search">
              <span class="ad-search-ico">⌕</span>
              <input v-model="userFilter.q" type="search" :placeholder="searchPlaceholder" />
              <button v-if="userFilter.q" type="button" class="ad-search-clear" @click="userFilter.q = ''">×</button>
            </label>
            <label v-else class="ad-search">
              <span class="ad-search-ico">⌕</span>
              <input v-model="curFilter.q" type="search" :placeholder="searchPlaceholder" />
              <button v-if="curFilter.q" type="button" class="ad-search-clear" @click="curFilter.q = ''">
                ×
              </button>
            </label>

            <div v-if="activeTab === 'logs'" class="ad-chips">
              <button type="button" class="ad-chip" :class="{ on: logType === 'all' }" @click="logType = 'all'">
                全部
              </button>
              <button type="button" class="ad-chip" :class="{ on: logType === 'product' }" @click="logType = 'product'">
                产品
              </button>
              <button type="button" class="ad-chip" :class="{ on: logType === 'process' }" @click="logType = 'process'">
                工序
              </button>
              <button type="button" class="ad-chip" :class="{ on: logType === 'machine' }" @click="logType = 'machine'">
                机台/线体
              </button>
              <button type="button" class="ad-chip" :class="{ on: logType === 'warehouse' }" @click="logType = 'warehouse'">
                仓库
              </button>
              <button type="button" class="ad-chip" :class="{ on: logType === 'defect_code' }" @click="logType = 'defect_code'">
                不良代码
              </button>
              <button type="button" class="ad-chip" :class="{ on: logType === 'exception_code' }" @click="logType = 'exception_code'">
                异常代码
              </button>
            </div>

            <div v-else-if="activeTab === 'users'" class="ad-chips">
              <button type="button" class="ad-chip" :class="{ on: userFilter.role === 'all' }" @click="userFilter.role = 'all'">
                全部角色
              </button>
              <button
                v-for="r in USER_ROLES"
                :key="r"
                type="button"
                class="ad-chip"
                :class="{ on: userFilter.role === r }"
                @click="userFilter.role = r"
              >
                {{ USER_ROLE_LABELS[r] }}
              </button>
              <button type="button" class="ad-chip" :class="{ on: userFilter.ws === 'all' }" @click="userFilter.ws = 'all'">
                全部车间
              </button>
              <button type="button" class="ad-chip" :class="{ on: userFilter.ws === 'CHAO_HAN' }" @click="userFilter.ws = 'CHAO_HAN'">
                超焊
              </button>
              <button type="button" class="ad-chip" :class="{ on: userFilter.ws === 'BAN_BAO' }" @click="userFilter.ws = 'BAN_BAO'">
                板包
              </button>
              <button type="button" class="ad-chip" :class="{ on: userFilter.status === 'all' }" @click="userFilter.status = 'all'">
                全部状态
              </button>
              <button type="button" class="ad-chip" :class="{ on: userFilter.status === 'on' }" @click="userFilter.status = 'on'">
                启用中
              </button>
              <button type="button" class="ad-chip" :class="{ on: userFilter.status === 'off' }" @click="userFilter.status = 'off'">
                已停用
              </button>
            </div>

            <div v-else class="ad-chips">
              <template v-if="activeTab === 'processes' || activeTab === 'machines'">
                <button type="button" class="ad-chip" :class="{ on: curFilter.ws === 'all' }" @click="curFilter.ws = 'all'">
                  全部车间
                </button>
                <button type="button" class="ad-chip" :class="{ on: curFilter.ws === 'CHAO_HAN' }" @click="curFilter.ws = 'CHAO_HAN'">
                  超焊
                </button>
                <button type="button" class="ad-chip" :class="{ on: curFilter.ws === 'BAN_BAO' }" @click="curFilter.ws = 'BAN_BAO'">
                  板包
                </button>
              </template>
              <button type="button" class="ad-chip" :class="{ on: curFilter.status === 'all' }" @click="curFilter.status = 'all'">
                全部
              </button>
              <button type="button" class="ad-chip" :class="{ on: curFilter.status === 'on' }" @click="curFilter.status = 'on'">
                启用中
              </button>
              <button type="button" class="ad-chip" :class="{ on: curFilter.status === 'off' }" @click="curFilter.status = 'off'">
                已停用
              </button>
            </div>
          </div>
          <div class="ad-toolbar-right">
            <span class="ad-count">{{ totalFiltered }} / {{ totalForTab }} 条</span>
            <div v-if="pageCount > 1" class="ad-pager">
              <button type="button" class="ad-page-btn" :disabled="curPage <= 1" @click="goPage(-1)">‹</button>
              <span>{{ curPage }} / {{ pageCount }}</span>
              <button type="button" class="ad-page-btn" :disabled="curPage >= pageCount" @click="goPage(1)">›</button>
            </div>
          </div>
        </div>

        <div class="ad-table-wrap">
          <!-- 产品主数据 -->
          <table v-if="activeTab === 'products'" class="ad-table">
            <thead>
              <tr>
                <th>物料编号</th>
                <th>产品名</th>
                <th>规格</th>
                <th>单位</th>
                <th>来源</th>
                <th>状态</th>
                <th>当前可派工序</th>
                <th class="ta-r">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in pagedRows" :key="row.id" data-adm-row>
                <td><span class="ad-code">{{ row.materialCode }}</span></td>
                <td><div class="ad-primary">{{ row.name }}</div></td>
                <td>{{ row.spec || '—' }}</td>
                <td>{{ row.unit || '件' }}</td>
                <td>
                  <span class="ad-src">{{ row.source.toLowerCase() === 'kingdee' ? '金蝶' : row.source.toLowerCase() === 'manual' ? '手工' : row.source }}</span>
                </td>
                <td>
                  <span class="ad-status" :class="row.enabled ? 'on' : 'off'"><i></i>{{ row.enabled ? '启用中' : '已停用' }}</span>
                </td>
                <td>
                  <details class="ad-route">
                    <summary>
                      <span v-for="ws in routeFor(row)" :key="ws.code" class="ad-route-item">
                        <b>{{ ws.label }}</b> {{ ws.steps.length }} 道
                      </span>
                    </summary>
                    <div class="ad-route-detail">
                      <div v-for="ws in routeFor(row)" :key="ws.code" class="ad-route-line">
                        <span class="ad-route-ws">{{ ws.label }}</span>
                        <div class="ad-route-steps">
                          <template v-if="ws.steps.length">
                            <template v-for="(step, idx) in ws.steps" :key="step.id">
                              <span class="ad-step"><i>{{ idx + 1 }}</i>{{ step.name }}</span>
                              <span v-if="idx < ws.steps.length - 1" class="ad-route-arrow">›</span>
                            </template>
                          </template>
                          <span v-else class="muted small">暂无可派工序</span>
                        </div>
                      </div>
                    </div>
                  </details>
                </td>
                <td class="ta-r">
                  <div class="ad-actions">
                    <button type="button" class="btn sm" @click="openEdit(row)">编辑</button>
                    <button type="button" class="btn sm" @click="openRowLogs('products', row)">修改记录</button>
                    <button type="button" class="btn sm" @click="askToggle('products', row)">
                      {{ row.enabled ? '停用' : '启用' }}
                    </button>
                    <button type="button" class="btn sm danger" @click="askDelete('products', row)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filteredList.length">
                <td colspan="8">
                  <div class="ad-empty">
                    <b>暂无符合条件的产品</b>
                    <span>调整搜索关键字或状态筛选后再试。</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          <!-- 工序字典 -->
          <table v-else-if="activeTab === 'processes'" class="ad-table">
            <thead>
              <tr>
                <th>车间</th>
                <th>工序编码</th>
                <th>工序名称</th>
                <th>默认机台 / 线体</th>
                <th>标准产能</th>
                <th>适用产品</th>
                <th>状态</th>
                <th class="ta-r">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in pagedRows" :key="row.id" data-adm-row>
                <td>
                  <span class="ad-ws-tag" :class="{ bb: row.workshopCode === 'BAN_BAO' }">{{ wsShort(row.workshopCode) }}</span>
                </td>
                <td><span class="ad-code">{{ row.processCode }}</span></td>
                <td>
                  <div class="ad-primary">{{ row.name }}</div>
                  <div class="ad-sub">排序 {{ row.sortNo }}</div>
                </td>
                <td>
                  <template v-if="row.defaultMachineId && machineById.get(row.defaultMachineId)">
                    <div class="ad-primary">{{ machineById.get(row.defaultMachineId)?.code }}</div>
                    <div class="ad-sub">{{ machineById.get(row.defaultMachineId)?.name }}</div>
                  </template>
                  <span v-else class="muted">—</span>
                </td>
                <td><b class="num">{{ row.standardCapacity }}</b> 件/时</td>
                <td>
                  <span v-if="row.allProducts" class="ad-pill info">全部产品</span>
                  <template v-else>
                    <span v-for="pid in row.productIds" :key="pid" class="ad-pill">
                      {{ productById.get(pid)?.name ?? pid }}
                    </span>
                    <span v-if="!row.productIds.length" class="muted">—</span>
                  </template>
                </td>
                <td>
                  <span class="ad-status" :class="row.enabled ? 'on' : 'off'"><i></i>{{ row.enabled ? '启用中' : '已停用' }}</span>
                </td>
                <td class="ta-r">
                  <div class="ad-actions">
                    <button type="button" class="btn sm" @click="openEdit(row)">编辑</button>
                    <button type="button" class="btn sm" @click="openRowLogs('processes', row)">修改记录</button>
                    <button type="button" class="btn sm" @click="askToggle('processes', row)">
                      {{ row.enabled ? '停用' : '启用' }}
                    </button>
                    <button type="button" class="btn sm danger" @click="askDelete('processes', row)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filteredList.length">
                <td colspan="8">
                  <div class="ad-empty">
                    <b>暂无符合条件的工序</b>
                    <span>调整车间、关键字或状态筛选后再试。</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          <!-- 机台 / 线体 -->
          <table v-else-if="activeTab === 'machines'" class="ad-table">
            <thead>
              <tr>
                <th>车间</th>
                <th>机台 / 线体编码</th>
                <th>名称</th>
                <th>线别</th>
                <th>状态</th>
                <th class="ta-r">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in pagedRows" :key="row.id" data-adm-row>
                <td>
                  <span class="ad-ws-tag" :class="{ bb: row.workshopCode === 'BAN_BAO' }">{{ wsShort(row.workshopCode) }}</span>
                </td>
                <td><span class="ad-code">{{ row.code }}</span></td>
                <td><div class="ad-primary">{{ row.name }}</div></td>
                <td>{{ row.lineType || '—' }}</td>
                <td>
                  <span class="ad-status" :class="row.enabled ? 'on' : 'off'"><i></i>{{ row.enabled ? '启用中' : '已停用' }}</span>
                </td>
                <td class="ta-r">
                  <div class="ad-actions">
                    <button type="button" class="btn sm" @click="openEdit(row)">编辑</button>
                    <button type="button" class="btn sm" @click="openRowLogs('machines', row)">修改记录</button>
                    <button type="button" class="btn sm" @click="askToggle('machines', row)">
                      {{ row.enabled ? '停用' : '启用' }}
                    </button>
                    <button type="button" class="btn sm danger" @click="askDelete('machines', row)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filteredList.length">
                <td colspan="6">
                  <div class="ad-empty">
                    <b>暂无符合条件的机台 / 线体</b>
                    <span>调整车间、关键字或状态筛选后再试。</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          <!-- 仓库字典 -->
          <table v-else-if="activeTab === 'warehouses'" class="ad-table">
            <thead>
              <tr>
                <th>仓库编码</th>
                <th>仓库名称</th>
                <th>类型</th>
                <th>状态</th>
                <th>说明</th>
                <th class="ta-r">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in pagedRows" :key="row.id" data-adm-row>
                <td><span class="ad-code">{{ row.code }}</span></td>
                <td>
                  <div class="ad-primary">
                    {{ row.name }}
                    <span v-if="row.isVirtual" class="ad-pill info">虚拟节点</span>
                    <span v-if="row.type === '历史仓'" class="ad-pill">历史保留</span>
                  </div>
                </td>
                <td><span class="ad-pill">{{ row.type }}</span></td>
                <td>
                  <span class="ad-status" :class="row.enabled ? 'on' : 'off'"><i></i>{{ row.enabled ? '启用中' : '已停用' }}</span>
                </td>
                <td><div class="ad-note-cell">{{ row.note || '—' }}</div></td>
                <td class="ta-r">
                  <div class="ad-actions">
                    <button type="button" class="btn sm" @click="openEdit(row)">编辑</button>
                    <button type="button" class="btn sm" @click="openRowLogs('warehouses', row)">修改记录</button>
                    <button type="button" class="btn sm" @click="askToggle('warehouses', row)">
                      {{ row.enabled ? '停用' : '启用' }}
                    </button>
                    <button type="button" class="btn sm danger" @click="askDelete('warehouses', row)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filteredList.length">
                <td colspan="6">
                  <div class="ad-empty">
                    <b>暂无符合条件的仓库</b>
                    <span>调整搜索关键字或状态筛选后再试。</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          <!-- 不良代码 -->
          <table v-else-if="activeTab === 'defects'" class="ad-table">
            <thead>
              <tr>
                <th>不良编码</th>
                <th>不良名称</th>
                <th>类型</th>
                <th>状态</th>
                <th class="ta-r">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in pagedRows" :key="row.id" data-adm-row>
                <td><span class="ad-code">{{ row.code }}</span></td>
                <td><div class="ad-primary">{{ row.name }}</div></td>
                <td><span class="ad-pill">{{ row.type || '未分类' }}</span></td>
                <td>
                  <span class="ad-status" :class="row.enabled ? 'on' : 'off'"><i></i>{{ row.enabled ? '启用中' : '已停用' }}</span>
                </td>
                <td class="ta-r">
                  <div class="ad-actions">
                    <button type="button" class="btn sm" @click="openEdit(row)">编辑</button>
                    <button type="button" class="btn sm" @click="openRowLogs('defects', row)">修改记录</button>
                    <button type="button" class="btn sm" @click="askToggle('defects', row)">
                      {{ row.enabled ? '停用' : '启用' }}
                    </button>
                    <button type="button" class="btn sm danger" @click="askDelete('defects', row)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filteredList.length">
                <td colspan="5">
                  <div class="ad-empty">
                    <b>暂无符合条件的不良代码</b>
                    <span>调整搜索关键字或状态筛选后再试。</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          <!-- 异常代码 -->
          <table v-else-if="activeTab === 'exceptions'" class="ad-table">
            <thead>
              <tr>
                <th>异常编码</th>
                <th>异常名称</th>
                <th>排序</th>
                <th>状态</th>
                <th class="ta-r">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in pagedRows" :key="row.id" data-adm-row>
                <td><span class="ad-code">{{ row.code }}</span></td>
                <td><div class="ad-primary">{{ row.name }}</div></td>
                <td><b class="num">{{ row.sortNo }}</b></td>
                <td>
                  <span class="ad-status" :class="row.enabled ? 'on' : 'off'"><i></i>{{ row.enabled ? '启用中' : '已停用' }}</span>
                </td>
                <td class="ta-r">
                  <div class="ad-actions">
                    <button type="button" class="btn sm" @click="openEdit(row)">编辑</button>
                    <button type="button" class="btn sm" @click="openRowLogs('exceptions', row)">修改记录</button>
                    <button type="button" class="btn sm" @click="askToggle('exceptions', row)">
                      {{ row.enabled ? '停用' : '启用' }}
                    </button>
                    <button type="button" class="btn sm danger" @click="askDelete('exceptions', row)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filteredList.length">
                <td colspan="5">
                  <div class="ad-empty">
                    <b>暂无符合条件的异常代码</b>
                    <span>调整搜索关键字或状态筛选后再试。</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          <!-- 人员权限 -->
          <template v-else-if="activeTab === 'users'">
            <table class="ad-table">
              <thead>
                <tr>
                  <th>姓名 / 工号</th>
                  <th>角色</th>
                  <th>所属车间 / 范围</th>
                  <th>飞书绑定</th>
                  <th>状态</th>
                  <th class="ta-r">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in pagedRows" :key="row.id" data-adm-row>
                  <td>
                    <div class="ad-primary">
                      {{ row.name }}
                      <span v-if="session.user?.employeeNo === row.employeeNo" class="ad-pill info">当前账号</span>
                    </div>
                    <div class="ad-sub"><span class="ad-code">{{ row.employeeNo }}</span></div>
                  </td>
                  <td><span class="ad-pill" :class="{ info: row.roleCode === 'admin' }">{{ row.roleLabel }}</span></td>
                  <td>
                    <template v-if="row.allWorkshops">
                      <span class="ad-ws-tag">全部车间</span>
                    </template>
                    <template v-else-if="row.workshopCode">
                      <span class="ad-ws-tag" :class="{ bb: row.workshopCode === 'BAN_BAO' }">{{ wsShort(row.workshopCode) }}</span>
                    </template>
                    <span v-else class="muted">—</span>
                  </td>
                  <td>
                    <span v-if="row.feishuOpenId" class="ad-code">{{ row.feishuOpenId }}</span>
                    <span v-else class="muted">未绑定</span>
                  </td>
                  <td>
                    <span class="ad-status" :class="row.enabled ? 'on' : 'off'"><i></i>{{ row.enabled ? '启用中' : '已停用' }}</span>
                  </td>
                  <td class="ta-r">
                    <div class="ad-actions">
                      <button type="button" class="btn sm" @click="openUserEdit(row)">编辑</button>
                      <button
                        type="button"
                        class="btn sm"
                        :disabled="session.user?.employeeNo === row.employeeNo"
                        @click="askUserToggle(row)"
                      >
                        {{ row.enabled ? '停用' : '启用' }}
                      </button>
                      <button
                        type="button"
                        class="btn sm danger"
                        :disabled="session.user?.employeeNo === row.employeeNo"
                        @click="askDelete('users', row)"
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
                <tr v-if="usersLoading">
                  <td colspan="6">
                    <div class="ad-empty"><b>正在加载人员权限…</b></div>
                  </td>
                </tr>
                <tr v-else-if="!filteredUsers.length">
                  <td colspan="6">
                    <div class="ad-empty">
                      <b>暂无符合条件的账号</b>
                      <span>调整角色、车间、状态或关键字筛选后再试。</span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>

            <div class="ad-role-block">
              <div class="ad-role-head">
                <div>
                  <b>角色权限范围</b>
                  <span>权限由后端按角色 + 车间范围强制校验；员工、班组长必须归属一个车间，其余角色默认全部车间。</span>
                </div>
                <span class="ad-pill info">7 类角色</span>
              </div>
              <div class="ad-role-grid">
                <div v-for="r in roles" :key="r.roleCode" class="ad-role-card" :data-role-card="r.roleCode">
                  <div class="ad-role-top">
                    <b>{{ r.label }}</b>
                    <span class="ad-pill">{{ r.terminal }}</span>
                  </div>
                  <div class="ad-role-scope">范围：{{ r.scope }}</div>
                  <div class="ad-role-perms">
                    <span v-for="p in r.permissions" :key="p">{{ p }}</span>
                  </div>
                </div>
                <div v-if="!roles.length" class="ad-role-card muted">角色权限说明加载中…</div>
              </div>
            </div>
          </template>

          <!-- 变更记录 -->
          <table v-else class="ad-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>操作人</th>
                <th>动作</th>
                <th>字典类型</th>
                <th>对象</th>
                <th>车间</th>
                <th>变更内容（前 → 后）</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="log in pagedRows" :key="log.id" data-adm-row>
                <td><span class="ad-log-time">{{ fmtTime(log.createdAt) }}</span></td>
                <td>{{ log.operatorName || '系统' }}</td>
                <td><span class="ad-log-act" :class="actionClass(log.action)">{{ actionLabel(log.action) }}</span></td>
                <td>{{ entityLabel(log.entityType, log.entityTypeLabel) }}</td>
                <td>
                  <div class="ad-primary">{{ log.entityNo }}</div>
                  <div v-if="log.entityName" class="ad-sub">{{ log.entityName }}</div>
                </td>
                <td>{{ wsShort(log.workshopCode) }}</td>
                <td>
                  <div v-if="logChanges(log).length" class="ad-log-cell">
                    <div v-for="chg in logChanges(log)" :key="chg.key" class="ad-log-diff">
                      <span>{{ fieldLabel(chg.key) }}</span>
                      <em>{{ chg.from }}</em>
                      <i>→</i>
                      <b>{{ chg.to }}</b>
                    </div>
                  </div>
                  <span v-else class="muted">{{ log.summary || '—' }}</span>
                </td>
              </tr>
              <tr v-if="logsLoading">
                <td colspan="7">
                  <div class="ad-empty"><b>正在加载变更记录…</b></div>
                </td>
              </tr>
              <tr v-else-if="!logs.length">
                <td colspan="7">
                  <div class="ad-empty">
                    <b>暂无变更记录</b>
                    <span>在任意字典页签新增、编辑、删除、停用 / 启用或导入 XLSX 后，会自动汇总到这里。</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        </template>

        <!-- 系统概览 -->
        <template v-else-if="activeTab === 'overview'">
          <div class="ad-ov">
            <div v-if="overviewLoading && !overview" class="ad-empty">
              <b>正在加载系统概览…</b>
            </div>
            <template v-else-if="overview">
              <div class="ad-ov-cards">
                <button
                  v-for="card in overviewCards"
                  :key="card.key"
                  type="button"
                  class="ad-ov-card"
                  :class="`tone-${card.tone}`"
                  @click="switchTab(card.tab)"
                >
                  <span class="ad-ov-card-label">{{ card.label }}</span>
                  <b>{{ card.value }}</b>
                  <small>{{ card.sub }}</small>
                </button>
              </div>

              <div class="ad-ov-main">
                <div class="ad-ov-block ad-ov-kd">
                  <div class="ad-ov-block-head">
                    <div>
                      <b>金蝶数据同步</b>
                      <span>只读拉取金蝶工单；MES 相关车间物料自动合并进产品主数据，不反向写回金蝶</span>
                    </div>
                    <span class="ad-sync-badge" :class="overview.kingdee.mode === 'hub' ? 'hub' : 'mock'">
                      {{ overview.kingdee.mode === 'hub' ? '集成中心实连' : 'MOCK 演示' }}
                    </span>
                  </div>
                  <div class="ad-ov-stats">
                    <div><span>工单明细</span><b>{{ overview.kingdee.stats.workOrderLines }}</b></div>
                    <div><span>工单张数</span><b>{{ overview.kingdee.stats.workOrderBills }}</b></div>
                    <div><span>MES 相关明细</span><b>{{ overview.kingdee.stats.mesLines }}</b></div>
                    <div><span>金蝶来源产品</span><b>{{ overview.kingdee.stats.kingdeeProducts }}</b></div>
                  </div>
                  <div class="ad-ov-kd-meta">
                    <span>自动同步：{{ overview.kingdee.autoSyncEnabled ? `每 ${Math.round(overview.kingdee.intervalSeconds / 60)} 分钟` : '未启用' }}</span>
                    <span>最近同步：{{ overview.kingdee.lastSyncedAt ? fmtTime(overview.kingdee.lastSyncedAt) : '尚未同步' }}</span>
                    <span v-if="overview.kingdee.lastRun">
                      最近结果：<em class="ad-run-status" :class="syncStatusClass(overview.kingdee.lastRun.status)">{{ overview.kingdee.lastRun.statusLabel }}</em>
                    </span>
                    <span v-if="overview.kingdee.running" class="ad-sync-live">同步进行中…</span>
                  </div>
                  <div class="ad-ov-kd-actions">
                    <button type="button" class="btn sm" @click="switchTab('workorders')">查看金蝶工单</button>
                    <button type="button" class="btn sm" @click="switchTab('sync')">金蝶同步中心</button>
                    <button type="button" class="btn sm primary" :disabled="syncing || overview.kingdee.running" @click="triggerKingdeeSync">
                      {{ syncing || overview.kingdee.running ? '同步中…' : '立即同步金蝶' }}
                    </button>
                  </div>
                </div>

                <div class="ad-ov-block">
                  <div class="ad-ov-block-head">
                    <div>
                      <b>最近同步批次</b>
                      <span>启动 / 自动 / 手动触发记录</span>
                    </div>
                    <button type="button" class="btn sm" @click="switchTab('sync')">全部批次</button>
                  </div>
                  <div v-if="!overview.kingdee.recentRuns.length" class="ad-empty small">
                    <b>尚无同步记录</b>
                    <span>点击“立即同步金蝶”生成第一条批次。</span>
                  </div>
                  <div v-else class="ad-ov-runs">
                    <div v-for="run in overview.kingdee.recentRuns" :key="run.id" class="ad-ov-run">
                      <span class="ad-run-status" :class="syncStatusClass(run.status)">{{ run.statusLabel }}</span>
                      <div>
                        <b>{{ run.triggerLabel }} · {{ run.resourceLabel }}</b>
                        <small>{{ fmtTime(run.startedAt) }} · {{ run.successCount }} 成功 / {{ run.failedCount }} 失败</small>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div class="ad-ov-lists">
                <div class="ad-ov-block">
                  <div class="ad-ov-block-head">
                    <div><b>最近主数据变更</b><span>共 {{ overview.counts.changeLogs }} 条</span></div>
                    <button type="button" class="btn sm" @click="switchTab('logs')">查看全部</button>
                  </div>
                  <div v-if="!overview.recentChanges.length" class="ad-empty small"><b>暂无变更记录</b></div>
                  <div v-else class="ad-ov-feed">
                    <div v-for="log in overview.recentChanges" :key="log.id" class="ad-ov-feed-item">
                      <span class="ad-log-act" :class="actionClass(log.action)">{{ actionLabel(log.action) }}</span>
                      <div>
                        <b>{{ log.entityNo || log.entityName || '—' }}</b>
                        <small>{{ log.operatorName || '系统' }} · {{ fmtTime(log.createdAt) }} · {{ log.summary || entityLabel(log.entityType, log.entityTypeLabel) }}</small>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="ad-ov-block">
                  <div class="ad-ov-block-head">
                    <div><b>最近操作日志</b><span>共 {{ overview.counts.operationLogs }} 条</span></div>
                    <button type="button" class="btn sm" @click="switchTab('oplogs')">查看全部</button>
                  </div>
                  <div v-if="!overview.recentOperations.length" class="ad-empty small"><b>暂无操作日志</b></div>
                  <div v-else class="ad-ov-feed">
                    <div v-for="op in overview.recentOperations" :key="op.id" class="ad-ov-feed-item">
                      <span class="ad-result" :class="op.result === 'success' ? 'ok' : 'fail'">{{ op.resultLabel }}</span>
                      <div>
                        <b>{{ op.userName || '系统' }} · {{ op.actionLabel }} · {{ op.moduleLabel }}</b>
                        <small>{{ fmtTime(op.createdAt) }} · {{ op.summary || op.entityNo || '—' }}</small>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div class="ad-ov-foot">
                <span>业务日期 {{ overview.bizDate }} · 当前时间 {{ fmtTime(overview.now) }} · 数据每 20 秒自动刷新</span>
                <button type="button" class="btn sm" :disabled="overviewLoading" @click="loadOverview()">刷新概览</button>
              </div>
            </template>
            <div v-else class="ad-empty">
              <b>暂无概览数据</b>
              <span>点击右上角“刷新概览”重试。</span>
            </div>
          </div>
        </template>

        <!-- 金蝶工单 -->
        <template v-else-if="activeTab === 'workorders'">
          <div class="ad-wo-filter">
            <div class="ad-chips">
              <button type="button" class="ad-chip" :class="{ on: woScope === 'mes' }" @click="woScope = 'mes'">仅 MES 车间</button>
              <button type="button" class="ad-chip" :class="{ on: woScope === 'all' }" @click="woScope = 'all'">全部车间</button>
            </div>
            <label class="ad-search ad-wo-search">
              <span class="ad-search-ico">⌕</span>
              <input v-model="woQ" type="search" :placeholder="searchPlaceholder" />
              <button v-if="woQ" type="button" class="ad-search-clear" @click="woQ = ''">×</button>
            </label>
            <select v-model="woWorkshop" class="ad-select" aria-label="车间筛选">
              <option value="">全部车间</option>
              <option v-for="w in woData?.summary.workshops ?? []" :key="w.name" :value="w.name">{{ w.name }}（{{ w.count }}）</option>
            </select>
            <select v-model="woStatus" class="ad-select" aria-label="单据状态筛选">
              <option value="">全部单据状态</option>
              <option v-for="s in woData?.summary.statuses ?? []" :key="s.code" :value="s.code">{{ s.label }}（{{ s.count }}）</option>
            </select>
          </div>
          <div class="ad-table-wrap">
            <table class="ad-table wo-table">
              <thead>
                <tr>
                  <th>工单号 / 业务日期</th>
                  <th>产品 / 物料</th>
                  <th>车间</th>
                  <th>计划 / 完工</th>
                  <th>单据 / 业务状态</th>
                  <th>交期</th>
                  <th>销售单号</th>
                  <th>同步时间</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in woData?.list ?? []" :key="row.id" data-adm-row>
                  <td>
                    <span class="ad-code">{{ row.billNo }}</span>
                    <div class="ad-sub">{{ row.bizDate || '—' }} · 行 {{ row.rowId }}</div>
                  </td>
                  <td>
                    <div class="ad-primary">{{ row.materialName || '未命名物料' }}</div>
                    <div class="ad-sub">{{ row.materialCode }}<template v-if="row.spec"> · {{ row.spec }}</template></div>
                  </td>
                  <td>
                    <span class="ad-ws-tag" :class="{ bb: /板包/.test(row.workshopName) }">{{ row.workshopName || '未指定' }}</span>
                  </td>
                  <td>
                    <b class="num">{{ row.plannedQty }}</b>
                    <div class="ad-sub">完工 {{ row.completedQty }} {{ row.unit }}</div>
                  </td>
                  <td>
                    <span class="ad-pill" :class="{ info: row.docStatus === 'C' }">{{ row.docStatusLabel }}</span>
                    <div class="ad-sub">{{ row.bizStatusLabel || '—' }}</div>
                  </td>
                  <td>{{ row.dueDate || '—' }}</td>
                  <td>{{ row.saleOrderNo || '—' }}</td>
                  <td><span class="ad-log-time">{{ fmtTime(row.syncedAt) }}</span></td>
                </tr>
                <tr v-if="woLoading">
                  <td colspan="8">
                    <div class="ad-empty"><b>正在加载金蝶工单…</b></div>
                  </td>
                </tr>
                <tr v-else-if="!(woData?.list.length)">
                  <td colspan="8">
                    <div class="ad-empty">
                      <b>暂无符合条件的金蝶工单</b>
                      <span>可切换为“全部车间”、调整筛选条件，或点击右上角“立即同步金蝶”。</span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="ad-pager-bar">
            <span class="ad-count">第 {{ woPage }} / {{ woPageCount }} 页 · 共 {{ woData?.total ?? 0 }} 条</span>
            <div v-if="woPageCount > 1" class="ad-pager">
              <button type="button" class="ad-page-btn" :disabled="woPage <= 1 || woLoading" @click="woGoPage(-1)">‹</button>
              <span>{{ woPage }} / {{ woPageCount }}</span>
              <button type="button" class="ad-page-btn" :disabled="woPage >= woPageCount || woLoading" @click="woGoPage(1)">›</button>
            </div>
          </div>
        </template>

        <!-- 金蝶同步中心 -->
        <template v-else-if="activeTab === 'sync'">
          <div v-if="syncStatusLoading && !syncStatus" class="ad-empty"><b>正在加载金蝶同步状态…</b></div>
          <template v-else-if="syncStatus">
            <div class="ad-sync-hero">
              <div class="ad-sync-hero-main">
                <div class="ad-sync-hero-top">
                  <span class="ad-sync-badge" :class="syncStatus.mode === 'hub' ? 'hub' : 'mock'">
                    {{ syncStatus.mode === 'hub' ? '集成中心 HUB · 真实金蝶' : 'MOCK 演示模式' }}
                  </span>
                  <span v-if="syncStatus.running || syncing" class="ad-sync-live">同步进行中…</span>
                  <span v-else class="ad-sync-idle">当前空闲</span>
                </div>
                <h4>金蝶工单与物料自动同步</h4>
                <p>
                  后台服务 {{ syncStatus.autoSyncEnabled ? `每 ${Math.round(syncStatus.intervalSeconds / 60)} 分钟` : '（未开启自动同步）' }}从金蝶只读拉取工单明细并缓存，
                  同时把超声焊 / 焊接 / 板包装等 MES 相关车间的物料按物料编码合并进产品主数据；手工维护的产品名称不会被覆盖。
                </p>
              </div>
              <div class="ad-sync-hero-side">
                <span>最近同步</span>
                <b>{{ syncStatus.lastSyncedAt ? fmtTime(syncStatus.lastSyncedAt) : '尚未同步' }}</b>
                <small v-if="syncStatus.lastRun">批次 {{ syncStatus.lastRun.runNo }} · {{ syncStatus.lastRun.statusLabel }}</small>
              </div>
            </div>

            <div class="ad-ov-stats">
              <div><span>工单明细缓存</span><b>{{ syncStatus.stats.workOrderLines }}</b></div>
              <div><span>工单张数</span><b>{{ syncStatus.stats.workOrderBills }}</b></div>
              <div><span>MES 相关明细</span><b>{{ syncStatus.stats.mesLines }}</b></div>
              <div><span>金蝶来源产品</span><b>{{ syncStatus.stats.kingdeeProducts }}</b></div>
            </div>

            <div class="ad-sync-grid">
              <div><span>数据源模式</span><b>{{ syncStatus.mode === 'hub' ? 'Hub 集成中心（真实金蝶）' : 'Mock 本地演示数据' }}</b></div>
              <div><span>自动同步周期</span><b>{{ syncStatus.autoSyncEnabled ? `每 ${Math.round(syncStatus.intervalSeconds / 60)} 分钟（${syncStatus.intervalSeconds} 秒）` : '未启用，仅手动触发' }}</b></div>
              <div><span>首次 / 启动同步</span><b>定位尾游标并回看最近约 1500 行（约 3 周）</b></div>
              <div><span>增量同步</span><b>每轮从尾游标回看最近 600 行，变化行才写库</b></div>
              <div><span>物料归集范围</span><b>超声焊 / 超焊 / 焊接 / 板包装 / 板包车间</b></div>
              <div><span>写入约束</span><b>只读金蝶，不向金蝶回写；手工产品名称不被覆盖</b></div>
            </div>

            <div class="ad-ov-block">
              <div class="ad-ov-block-head">
                <div>
                  <b>同步批次记录</b>
                  <span>最近 {{ syncStatus.runs.length }} 次（最多 30 条）· 每次同步写入操作日志</span>
                </div>
                <button type="button" class="btn sm" :disabled="syncStatusLoading" @click="loadSyncStatus()">刷新</button>
              </div>
              <div class="ad-table-wrap">
                <table class="ad-table sync-table">
                  <thead>
                    <tr>
                      <th>批次号</th>
                      <th>触发方式</th>
                      <th>状态</th>
                      <th>结果统计</th>
                      <th>耗时</th>
                      <th>开始时间</th>
                      <th>说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="run in syncStatus.runs" :key="run.id" data-adm-row>
                      <td><span class="ad-code">{{ run.runNo }}</span></td>
                      <td>{{ run.triggerLabel }}</td>
                      <td><em class="ad-run-status" :class="syncStatusClass(run.status)">{{ run.statusLabel }}</em></td>
                      <td>{{ run.successCount }} 成功 / {{ run.failedCount }} 失败</td>
                      <td>{{ syncRunDuration(run) }}</td>
                      <td><span class="ad-log-time">{{ fmtTime(run.startedAt) }}</span></td>
                      <td><div class="ad-note-cell">{{ run.errorSummary || '—' }}</div></td>
                    </tr>
                    <tr v-if="!syncStatus.runs.length">
                      <td colspan="7">
                        <div class="ad-empty">
                          <b>暂无同步批次</b>
                          <span>点击右上角“立即同步金蝶”生成第一条记录。</span>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </template>
          <div v-else class="ad-empty">
            <b>暂无同步状态</b>
            <span>点击右上角“刷新状态”重试。</span>
          </div>
        </template>

        <!-- 操作日志 -->
        <template v-else-if="activeTab === 'oplogs'">
          <div class="ad-toolbar">
            <div class="ad-toolbar-left">
              <label class="ad-search">
                <span class="ad-search-ico">⌕</span>
                <input v-model="opLogQ" type="search" :placeholder="searchPlaceholder" />
                <button v-if="opLogQ" type="button" class="ad-search-clear" @click="opLogQ = ''">×</button>
              </label>
              <select v-model="opLogModule" class="ad-select" aria-label="模块筛选">
                <option v-for="m in OPLOG_MODULES" :key="m.code" :value="m.code">{{ m.label }}</option>
              </select>
            </div>
            <div class="ad-toolbar-right">
              <span class="ad-count">共 {{ opLogsTotal }} 条</span>
              <div v-if="opLogPageCount > 1" class="ad-pager">
                <button type="button" class="ad-page-btn" :disabled="opLogsPage <= 1 || opLogsLoading" @click="opLogGoPage(-1)">‹</button>
                <span>{{ opLogsPage }} / {{ opLogPageCount }}</span>
                <button type="button" class="ad-page-btn" :disabled="opLogsPage >= opLogPageCount || opLogsLoading" @click="opLogGoPage(1)">›</button>
              </div>
            </div>
          </div>
          <div class="ad-table-wrap">
            <table class="ad-table oplog-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作人</th>
                  <th>模块</th>
                  <th>动作</th>
                  <th>操作对象</th>
                  <th>摘要</th>
                  <th>结果</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="op in opLogs" :key="op.id" data-adm-row>
                  <td><span class="ad-log-time">{{ fmtTime(op.createdAt) }}</span></td>
                  <td>
                    <div class="ad-primary">{{ op.userName || '系统' }}</div>
                    <div class="ad-sub">
                      {{ op.roleLabel || '—' }}<template v-if="op.workshopCode"> · {{ wsShort(op.workshopCode) }}</template>
                    </div>
                  </td>
                  <td><span class="ad-pill">{{ op.moduleLabel }}</span></td>
                  <td><span class="ad-log-act" :class="actionClass(op.action)">{{ op.actionLabel }}</span></td>
                  <td>
                    <div class="ad-primary">{{ op.entityNo || '—' }}</div>
                    <div v-if="op.entityTypeLabel" class="ad-sub">{{ op.entityTypeLabel }}</div>
                  </td>
                  <td><div class="ad-note-cell">{{ op.summary || '—' }}</div></td>
                  <td><span class="ad-result" :class="op.result === 'success' ? 'ok' : 'fail'">{{ op.resultLabel }}</span></td>
                </tr>
                <tr v-if="opLogsLoading">
                  <td colspan="7">
                    <div class="ad-empty"><b>正在加载操作日志…</b></div>
                  </td>
                </tr>
                <tr v-else-if="!opLogs.length">
                  <td colspan="7">
                    <div class="ad-empty">
                      <b>暂无符合条件的操作日志</b>
                      <span>调整模块或关键字筛选后再试。</span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </section>
    </div>

    <!-- 新增 / 编辑弹层 -->
    <div v-if="formOpen" class="ad-modal-mask" @click.self="closeForm">
      <div class="ad-modal" role="dialog" aria-modal="true" :aria-label="`${formMode === 'create' ? '新增' : '编辑'}${formUnit}`">
        <div class="ad-modal-head">
          <div>
            <div class="ad-modal-kicker">主数据维护</div>
            <h3>{{ formMode === 'create' ? '新增' : '编辑' }}{{ formUnit }}</h3>
            <p>{{ formMode === 'create' ? `新增${formUnit}` : `编辑${formUnit} · ${formTab === 'products' ? form.materialCode : form.code}` }}</p>
          </div>
          <button type="button" class="ad-x" aria-label="关闭" @click="closeForm">×</button>
        </div>
        <div class="ad-modal-body">
          <div v-if="formError" class="ad-alert danger">
            <b>保存失败</b>
            <span>{{ formError }}</span>
          </div>

          <div v-if="formTab === 'products'" class="ad-form-grid">
            <label class="ad-field">
              <span>物料编号<em>必填</em></span>
              <input v-model.trim="form.materialCode" :disabled="formMode === 'edit'" placeholder="金蝶物料编码，如 P3" />
            </label>
            <label class="ad-field">
              <span>产品名<em>必填</em></span>
              <input v-model.trim="form.name" placeholder="如 水路板 Max" />
            </label>
            <label class="ad-field">
              <span>规格<em>选填</em></span>
              <input v-model.trim="form.spec" placeholder="如 标准 / 加强" />
            </label>
            <label class="ad-field">
              <span>单位<em>选填，默认件</em></span>
              <input v-model.trim="form.unit" placeholder="件" />
            </label>
          </div>

          <div v-else-if="formTab === 'processes'" class="ad-form-grid">
            <label class="ad-field">
              <span>车间<em>必填</em></span>
              <select v-model="form.workshopCode" :disabled="formMode === 'edit'" @change="onProcessWorkshopChange">
                <option v-for="ws in WS_OPTIONS" :key="ws.code" :value="ws.code">{{ ws.label }}</option>
              </select>
            </label>
            <label class="ad-field">
              <span>工序编码<em>必填</em></span>
              <input v-model.trim="form.processCode" :disabled="formMode === 'edit'" placeholder="如 CH-10" />
            </label>
            <label class="ad-field">
              <span>工序名称<em>必填</em></span>
              <input v-model.trim="form.name" placeholder="如 两分端盖超焊" />
            </label>
            <label class="ad-field">
              <span>默认机台 / 线体<em>选填</em></span>
              <select v-model="form.defaultMachineId">
                <option value="">不指定</option>
                <option v-for="m in processMachines" :key="m.id" :value="m.id">{{ m.code }} · {{ m.name }}</option>
              </select>
            </label>
            <label class="ad-field">
              <span>标准产能（件 / 时）<em>必填</em></span>
              <input v-model="form.standardCapacity" type="number" min="1" max="100000" step="1" />
            </label>
            <div class="ad-field full">
              <span>适用产品</span>
              <label class="ad-check-card" :class="{ on: form.allProducts }">
                <input v-model="form.allProducts" type="checkbox" />
                <span><b>全部产品</b><small>两个车间所有产品均可派该工序</small></span>
              </label>
              <div class="ad-check-grid check-top">
                <label
                  v-for="p in products"
                  :key="p.id"
                  class="ad-check-card"
                  :class="{ on: form.productIds.includes(p.id) }"
                >
                  <input v-model="form.productIds" type="checkbox" :value="p.id" :disabled="form.allProducts" />
                  <span><b>{{ p.name }}</b><small>{{ p.materialCode }}</small></span>
                </label>
              </div>
            </div>
          </div>

          <div v-else-if="formTab === 'machines'" class="ad-form-grid">
            <label class="ad-field">
              <span>车间<em>必填</em></span>
              <select v-model="form.workshopCode" :disabled="formMode === 'edit'">
                <option v-for="ws in WS_OPTIONS" :key="ws.code" :value="ws.code">{{ ws.label }}</option>
              </select>
            </label>
            <label class="ad-field">
              <span>机台 / 线体编码<em>必填</em></span>
              <input v-model.trim="form.code" :disabled="formMode === 'edit'" placeholder="如 HJ-01" />
            </label>
            <label class="ad-field">
              <span>名称<em>必填</em></span>
              <input v-model.trim="form.name" placeholder="如 超焊机 1 号" />
            </label>
            <label class="ad-field">
              <span>线别<em>选填</em></span>
              <input v-model.trim="form.lineType" placeholder="如 超焊线 / 板包线" />
            </label>
          </div>

          <div v-else-if="formTab === 'warehouses'" class="ad-form-grid">
            <label class="ad-field">
              <span>仓库编码<em>必填</em></span>
              <input v-model.trim="form.code" :disabled="formMode === 'edit'" placeholder="如 WH-WELD" />
            </label>
            <label class="ad-field">
              <span>仓库名称<em>必填</em></span>
              <input v-model.trim="form.name" placeholder="如 焊接车间仓" />
            </label>
            <label class="ad-field">
              <span>类型<em>必填</em></span>
              <select v-model="form.type">
                <option v-for="t in WAREHOUSE_TYPES" :key="t" :value="t">{{ t }}</option>
              </select>
            </label>
            <div class="ad-field">
              <span>虚拟节点</span>
              <label class="ad-check-card" :class="{ on: form.isVirtual }">
                <input v-model="form.isVirtual" type="checkbox" :disabled="formMode === 'edit'" />
                <span><b>仅记流水</b><small>虚拟节点不承载实际库存</small></span>
              </label>
            </div>
            <label class="ad-field full">
              <span>说明<em>选填</em></span>
              <textarea v-model.trim="form.note" placeholder="仓库用途说明，如 超焊车间成品入库仓" />
            </label>
          </div>

          <div v-else-if="formTab === 'defects'" class="ad-form-grid">
            <label class="ad-field">
              <span>不良编码<em>必填</em></span>
              <input v-model.trim="form.code" :disabled="formMode === 'edit'" placeholder="如 QX" />
            </label>
            <label class="ad-field">
              <span>不良名称<em>必填</em></span>
              <input v-model.trim="form.name" placeholder="如 虚焊" />
            </label>
            <label class="ad-field full">
              <span>类型<em>选填</em></span>
              <input v-model.trim="form.type" placeholder="如 外观 / 功能 / 装配" />
            </label>
          </div>

          <div v-else class="ad-form-grid">
            <label class="ad-field">
              <span>异常编码<em>必填</em></span>
              <input v-model.trim="form.code" :disabled="formMode === 'edit'" placeholder="如 STOP" />
            </label>
            <label class="ad-field">
              <span>异常名称<em>必填</em></span>
              <input v-model.trim="form.name" placeholder="如 停机" />
            </label>
          </div>

          <div class="ad-form-note">
            保存后立即生效，并自动写入主数据变更日志；编码类字段保存后不可修改。停用不会删除历史数据，未被业务引用的数据可删除且删除后不可恢复。
          </div>
        </div>
        <div class="ad-modal-foot">
          <button type="button" class="btn" :disabled="saving" @click="closeForm">取消</button>
          <button type="button" class="btn primary" :disabled="saving" @click="saveForm">
            {{ saving ? '保存中…' : formMode === 'create' ? `新增${formUnit}` : '保存修改' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 停用 / 启用确认弹层 -->
    <div v-if="confirmOpen" class="ad-modal-mask" @click.self="closeConfirm">
      <div class="ad-modal confirm-modal" role="dialog" aria-modal="true">
        <div class="ad-modal-head">
          <div>
            <div class="ad-modal-kicker">状态变更确认</div>
            <h3>{{ confirmTarget?.enabled ? '停用' : '启用' }} {{ confirmTarget?.name }}</h3>
          </div>
          <button type="button" class="ad-x" aria-label="关闭" @click="closeConfirm">×</button>
        </div>
        <div class="ad-modal-body">
          <div class="ad-modal-lead">{{ confirmImpact }}</div>
          <div v-if="confirmError" class="ad-alert danger">
            <b>操作失败</b>
            <span>{{ confirmError }}</span>
          </div>
        </div>
        <div class="ad-modal-foot">
          <button type="button" class="btn" :disabled="confirmBusy" @click="closeConfirm">取消</button>
          <button type="button" class="btn primary" :disabled="confirmBusy" @click="doToggle">
            {{ confirmBusy ? '处理中…' : confirmTarget?.enabled ? '确认停用' : '确认启用' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 行内修改记录弹层 -->
    <div v-if="rowLogOpen" class="ad-modal-mask" @click.self="closeRowLog">
      <div class="ad-modal" role="dialog" aria-modal="true">
        <div class="ad-modal-head">
          <div>
            <div class="ad-modal-kicker">对象修改记录</div>
            <h3>修改记录</h3>
            <p>{{ rowLogTitle }}</p>
          </div>
          <button type="button" class="ad-x" aria-label="关闭" @click="closeRowLog">×</button>
        </div>
        <div class="ad-modal-body">
          <div v-if="rowLogLoading" class="ad-empty"><b>正在加载修改记录…</b></div>
          <div v-else-if="!rowLogItems.length" class="ad-empty">
            <b>暂无修改记录</b>
            <span>该对象尚未发生新增之外的编辑 / 启停变更。</span>
          </div>
          <div v-else class="ad-log-list">
            <div v-for="item in rowLogItems" :key="item.id" class="ad-log-item">
              <div class="ad-log-head">
                <b>{{ actionLabel(item.action) }} · {{ item.entityTypeLabel }}</b>
                <span>{{ item.operatorName || '系统' }} · {{ fmtTime(item.createdAt) }}</span>
              </div>
              <div v-for="chg in logChanges(item)" :key="chg.key" class="ad-log-change">
                <span>{{ fieldLabel(chg.key) }}</span>
                <em>{{ chg.from }}</em>
                <i>→</i>
                <b>{{ chg.to }}</b>
              </div>
              <div v-if="!logChanges(item).length" class="ad-sub">{{ item.summary || '—' }}</div>
            </div>
          </div>
        </div>
        <div class="ad-modal-foot">
          <button type="button" class="btn" @click="closeRowLog">关闭</button>
        </div>
      </div>
    </div>

    <!-- 产品 XLSX 导入弹层 -->
    <div v-if="importOpen" class="ad-modal-mask" @click.self="closeImport">
      <div class="ad-modal" role="dialog" aria-modal="true">
        <div class="ad-modal-head">
          <div>
            <div class="ad-modal-kicker">主数据维护 · 批量导入</div>
            <h3>导入 XLSX</h3>
            <p>批量导入产品主数据（物料编号、产品名、规格、单位）</p>
          </div>
          <button type="button" class="ad-x" aria-label="关闭" @click="closeImport">×</button>
        </div>
        <div class="ad-modal-body">
          <div v-if="importDone && importSuccess" class="ad-alert ok" style="padding-right: 12px">
            <b>导入完成</b>
            <span>成功 {{ importSuccess }} 条{{ importErrors.length ? `，失败 ${importErrors.length} 条` : '' }}。</span>
          </div>
          <div v-if="importErrors.length" class="ad-alert danger">
            <b>存在问题</b>
            <ul>
              <li v-for="err in importErrors" :key="err">{{ err }}</li>
            </ul>
          </div>
          <div class="ad-upload">
            <div class="ad-upload-ico">XLSX</div>
            <div class="ad-upload-main">
              <b>{{ importFileName || '选择 XLSX 文件' }}</b>
              <span>读取第一个工作表；首行表头：物料编号、产品名、规格、单位；仅支持 .xlsx，单文件不超过 5MB，单次最多 200 条。</span>
            </div>
            <label class="btn">
              {{ importFileName ? '重新选择' : '选择文件' }}
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden @change="onImportFile" />
            </label>
          </div>
          <div class="ad-import-rules">
            <b>导入规则：</b>物料编号唯一，重复编码会报错；产品名必填；规格与单位可空，单位默认“件”。请先下载 XLSX 模板填写，首个工作表、首行为表头；导入后自动写入变更日志。
          </div>
          <div class="ad-import-actions">
            <button type="button" class="btn" @click="downloadTemplate">下载 XLSX 模板</button>
            <span v-if="importParsing" class="ad-count">正在解析文件…</span>
            <span v-else-if="importRows.length" class="ad-count">已解析 {{ importRows.length }} 条</span>
          </div>
          <div v-if="importRows.length" class="ad-table-wrap">
            <table class="ad-table import-preview">
              <thead>
                <tr>
                  <th>行号</th>
                  <th>物料编号</th>
                  <th>产品名</th>
                  <th>规格</th>
                  <th>单位</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in importRows.slice(0, 20)" :key="row.line">
                  <td>{{ row.line }}</td>
                  <td><span class="ad-code">{{ row.materialCode }}</span></td>
                  <td>{{ row.name }}</td>
                  <td>{{ row.spec || '—' }}</td>
                  <td>{{ row.unit }}</td>
                </tr>
              </tbody>
            </table>
            <div v-if="importRows.length > 20" class="ad-sub" style="padding: 6px 4px 0">
              仅预览前 20 条，实际将导入 {{ importRows.length }} 条
            </div>
          </div>
        </div>
        <div class="ad-modal-foot">
          <button type="button" class="btn" :disabled="importing || importParsing" @click="closeImport">取消</button>
          <button
            type="button"
            class="btn primary"
            :disabled="importing || importParsing || !importRows.length || importDone"
            @click="runImport"
          >
            {{ importDone ? '已完成' : importing ? '导入中…' : importParsing ? '解析中…' : '开始导入' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 人员权限：新增 / 编辑弹层 -->
    <div v-if="userModalOpen" class="ad-modal-mask" @click.self="closeUserModal">
      <div class="ad-modal" role="dialog" aria-modal="true" aria-label="账号维护">
        <div class="ad-modal-head">
          <div>
            <div class="ad-modal-kicker">人员与角色权限</div>
            <h3>{{ userMode === 'create' ? '新增账号' : '编辑账号' }}</h3>
            <p>{{ userMode === 'create' ? '新增账号' : `编辑账号 · ${userForm.employeeNo}` }}</p>
          </div>
          <button type="button" class="ad-x" aria-label="关闭" @click="closeUserModal">×</button>
        </div>
        <div class="ad-modal-body">
          <div v-if="userFormError" class="ad-alert danger">
            <b>保存失败</b>
            <span>{{ userFormError }}</span>
          </div>
          <div class="ad-form-grid">
            <label class="ad-field">
              <span>工号<em>必填，创建后不可改</em></span>
              <input v-model.trim="userForm.employeeNo" :disabled="userMode === 'edit'" placeholder="如 2003" />
            </label>
            <label class="ad-field">
              <span>姓名<em>必填</em></span>
              <input v-model.trim="userForm.name" placeholder="如 张三" />
            </label>
            <label class="ad-field">
              <span>角色<em>必填</em></span>
              <select v-model="userForm.roleCode" @change="onUserRoleChange">
                <option v-for="r in roles.length ? roles : USER_ROLES.map((code) => ({ roleCode: code, label: USER_ROLE_LABELS[code] }))" :key="r.roleCode" :value="r.roleCode">
                  {{ r.label }}
                </option>
              </select>
            </label>
            <label class="ad-field">
              <span>所属车间<em>{{ userNeedsWorkshop ? '必填' : userForm.allWorkshops ? '全部车间时无需选择' : '必填' }}</em></span>
              <select v-model="userForm.workshopCode" :disabled="!userNeedsWorkshop && userForm.allWorkshops">
                <option v-if="!userNeedsWorkshop && userForm.allWorkshops" value="">全部车间</option>
                <option v-for="ws in WS_OPTIONS" :key="ws.code" :value="ws.code">{{ ws.label }}</option>
              </select>
            </label>
            <div v-if="!userNeedsWorkshop" class="ad-field full">
              <span>权限范围</span>
              <label class="ad-check-card" :class="{ on: userForm.allWorkshops }">
                <input v-model="userForm.allWorkshops" type="checkbox" @change="onAllWorkshopsChange" />
                <span><b>全部车间</b><small>品质 / 仓储 / 统计 / 主管 / 管理员默认查看全部车间；取消勾选后仅限所选车间</small></span>
              </label>
            </div>
            <label class="ad-field full">
              <span>飞书 Open ID<em>选填</em></span>
              <input v-model.trim="userForm.feishuOpenId" placeholder="用于正式环境飞书登录绑定，如 ou_xxx" />
            </label>
            <div v-if="userRoleHint" class="ad-field full">
              <span>角色权限</span>
              <div class="ad-role-hint">
                <b>{{ userRoleHint.label }} · {{ userRoleHint.terminal }} · {{ userRoleHint.scope }}</b>
                <span>{{ userRoleHint.permissions.join(' · ') }}</span>
              </div>
            </div>
          </div>
          <div class="ad-form-note">
            保存后立即生效并写入操作审计日志；工号创建后不可修改。停用账号会立即撤销其全部登录会话，启用后恢复登录。演示环境登录页按启用账号展示身份。
          </div>
        </div>
        <div class="ad-modal-foot">
          <button type="button" class="btn" :disabled="userSaving" @click="closeUserModal">取消</button>
          <button type="button" class="btn primary" :disabled="userSaving" @click="saveUser">
            {{ userSaving ? '保存中…' : userMode === 'create' ? '新增账号' : '保存修改' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 人员权限：停用 / 启用确认弹层 -->
    <div v-if="userConfirmOpen" class="ad-modal-mask" @click.self="closeUserConfirm">
      <div class="ad-modal confirm-modal" role="dialog" aria-modal="true">
        <div class="ad-modal-head">
          <div>
            <div class="ad-modal-kicker">账号状态变更</div>
            <h3>{{ userConfirmTarget?.enabled ? '停用' : '启用' }} {{ userConfirmTarget?.name }}</h3>
          </div>
          <button type="button" class="ad-x" aria-label="关闭" @click="closeUserConfirm">×</button>
        </div>
        <div class="ad-modal-body">
          <div class="ad-modal-lead">
            <template v-if="userConfirmTarget?.enabled">
              停用账号 {{ userConfirmTarget?.employeeNo }} {{ userConfirmTarget?.name }}（{{ userConfirmTarget?.roleLabel }}）后将立即撤销其登录会话，演示登录列表不再展示该账号；历史报工与操作记录保留。
            </template>
            <template v-else>
              启用账号 {{ userConfirmTarget?.employeeNo }} {{ userConfirmTarget?.name }}（{{ userConfirmTarget?.roleLabel }}）后将恢复登录与角色权限。
            </template>
          </div>
          <div v-if="userConfirmError" class="ad-alert danger">
            <b>操作失败</b>
            <span>{{ userConfirmError }}</span>
          </div>
        </div>
        <div class="ad-modal-foot">
          <button type="button" class="btn" :disabled="userConfirmBusy" @click="closeUserConfirm">取消</button>
          <button type="button" class="btn primary" :disabled="userConfirmBusy" @click="doUserToggle">
            {{ userConfirmBusy ? '处理中…' : userConfirmTarget?.enabled ? '确认停用' : '确认启用' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 删除确认弹层 -->
    <div v-if="deleteOpen" class="ad-modal-mask" @click.self="closeDelete">
      <div class="ad-modal confirm-modal" role="dialog" aria-modal="true" aria-label="删除确认">
        <div class="ad-modal-head">
          <div>
            <div class="ad-modal-kicker">删除确认 · 不可恢复</div>
            <h3>删除 {{ deleteTarget?.name }}</h3>
            <p>
              {{ deleteTarget?.tab === 'users' ? '账号' : formUnitFor(deleteTarget?.tab as MaintainTab) }}
              · {{ deleteTarget?.code }}
              <template v-if="deleteTarget?.meta"> · {{ deleteTarget.meta }}</template>
            </p>
          </div>
          <button type="button" class="ad-x" aria-label="关闭" @click="closeDelete">×</button>
        </div>
        <div class="ad-modal-body">
          <div class="ad-delete-warn">
            <b>确认永久删除这条数据？</b>
            <span>{{ deleteImpact }}</span>
          </div>
          <div v-if="deleteError" class="ad-alert danger">
            <b>删除被拦截</b>
            <span>{{ deleteError }}</span>
          </div>
        </div>
        <div class="ad-modal-foot">
          <button type="button" class="btn" :disabled="deleteBusy" @click="closeDelete">取消</button>
          <button type="button" class="btn danger solid" :disabled="deleteBusy" @click="doDelete">
            {{ deleteBusy ? '删除中…' : '确认删除' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="toastMsg" class="pc-toast" role="status">{{ toastMsg }}</div>
  </PcShell>
</template>

<style scoped>
.confirm-modal {
  width: min(440px, 100%);
}

.btn.danger.solid {
  background: var(--red);
  border-color: var(--red);
  color: #fff;
}

.btn.danger.solid:hover:not(:disabled) {
  background: #9e2f27;
  border-color: #9e2f27;
}

.ad-select {
  width: auto;
  min-width: 120px;
  max-width: 220px;
  height: 36px;
  border: 1px solid #d5ddd1;
  border-radius: 10px;
  background: #fff;
  padding: 0 10px;
  color: #36433b;
  font-size: 12.5px;
  font-family: inherit;
}

.ad-select:focus {
  outline: 2px solid rgba(15, 107, 87, 0.16);
  border-color: #79ae99;
}

.ad-delete-warn {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 11px 12px;
  border: 1px solid #f0cfcb;
  border-radius: 11px;
  background: #fdf3f2;
  color: #7d2c25;
  font-size: 12.5px;
  line-height: 1.6;
}

.ad-delete-warn b {
  font-size: 13px;
  color: #9e2f27;
}

.ad-delete-warn span {
  color: #6b4a46;
}

/* ---------- 系统概览 ---------- */
.ad-ov {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ad-ov-cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.ad-ov-card {
  appearance: none;
  text-align: left;
  font: inherit;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 12px 13px;
  border: 1px solid #e1e8df;
  border-radius: 13px;
  background: #fbfcfa;
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s, transform 0.15s;
}

.ad-ov-card:hover {
  border-color: #b8d1c3;
  box-shadow: 0 5px 16px rgba(20, 54, 43, 0.08);
  transform: translateY(-1px);
}

.ad-ov-card-label {
  font-size: 12px;
  color: #5c6b61;
}

.ad-ov-card b {
  font-size: 24px;
  line-height: 1.15;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.ad-ov-card small {
  font-size: 11.2px;
  color: #748176;
  line-height: 1.4;
}

.ad-ov-card.tone-green b { color: #0f6b57; }
.ad-ov-card.tone-teal b { color: #0d766d; }
.ad-ov-card.tone-blue b { color: #2b5f8f; }
.ad-ov-card.tone-amber b { color: #91600b; }
.ad-ov-card.tone-red b { color: #a83a31; }
.ad-ov-card.tone-purple b { color: #66419d; }
.ad-ov-card.tone-slate b { color: #4a5b51; }
.ad-ov-card.tone-indigo b { color: #394f9a; }

.ad-ov-main,
.ad-ov-lists {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

.ad-ov-block {
  padding: 14px;
  border: 1px solid #e2e9df;
  border-radius: 14px;
  background: #fff;
  min-width: 0;
}

.ad-ov-block.ad-ov-kd {
  background: linear-gradient(135deg, #f7fbf8 0%, #f3f8f5 100%);
  border-color: #d8e8de;
}

.ad-ov-block-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 10px;
}

.ad-ov-block-head b {
  display: block;
  font-size: 13.5px;
  color: var(--ink);
  margin-bottom: 2px;
}

.ad-ov-block-head span {
  display: block;
  font-size: 11.8px;
  color: #6c7a70;
  line-height: 1.5;
}

.ad-sync-badge {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  border: 1px solid #d5e4da;
  background: #fff;
  color: #3d5a4a;
}

.ad-sync-badge.hub {
  background: #e7f5ee;
  border-color: #bfe0cf;
  color: #0e5c49;
}

.ad-sync-badge.mock {
  background: #fff5e3;
  border-color: #efdab4;
  color: #8a5a09;
}

.ad-ov-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.ad-ov-stats > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 10px;
  border: 1px solid #e5ece2;
  border-radius: 10px;
  background: #fff;
}

.ad-ov-stats span {
  font-size: 11.2px;
  color: #6b7a70;
}

.ad-ov-stats b {
  font-size: 19px;
  line-height: 1.2;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.ad-ov-kd-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin: 10px 0;
  font-size: 12px;
  color: #526157;
}

.ad-ov-kd-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.ad-sync-live {
  color: #0b6a56;
  font-weight: 700;
}

.ad-sync-idle {
  font-size: 12px;
  color: #6e7c72;
}

.ad-ov-runs {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.ad-ov-run {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid #ecf0ea;
  border-radius: 9px;
  background: #fbfcfa;
}

.ad-ov-run > div {
  min-width: 0;
}

.ad-ov-run b {
  display: block;
  font-size: 12.3px;
  color: #2f3e35;
  line-height: 1.4;
}

.ad-ov-run small {
  display: block;
  font-size: 11.2px;
  color: #748176;
  line-height: 1.4;
}

.ad-run-status {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  font-style: normal;
  white-space: nowrap;
  border: 1px solid #dfe6dd;
  background: #f4f6f2;
  color: #526157;
}

.ad-run-status.on {
  background: #e6f3ee;
  color: #0b5c4a;
  border-color: #c9e2d7;
}

.ad-run-status.failed {
  background: #fdeceb;
  color: #a53128;
  border-color: #f2cfcb;
}

.ad-run-status.running {
  background: #fff4df;
  color: #8a5a09;
  border-color: #f0dcb5;
}

.ad-ov-feed {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ad-ov-feed-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 2px;
  border-top: 1px solid #eef2ec;
}

.ad-ov-feed-item:first-child {
  border-top: 0;
}

.ad-ov-feed-item > div {
  min-width: 0;
  flex: 1;
}

.ad-ov-feed-item b {
  display: block;
  font-size: 12.4px;
  color: #2f3e35;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.ad-ov-feed-item small {
  display: block;
  font-size: 11.3px;
  color: #768378;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.ad-ov-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 2px;
  font-size: 11.8px;
  color: #748176;
}

.ad-result {
  flex: none;
  display: inline-flex;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  border: 1px solid #dfe6dd;
  background: #f4f6f2;
  color: #526157;
}

.ad-result.ok {
  background: #e6f3ee;
  color: #0b5c4a;
  border-color: #c9e2d7;
}

.ad-result.fail {
  background: #fdeceb;
  color: #a53128;
  border-color: #f2cfcb;
}

/* ---------- 金蝶工单 ---------- */
.ad-wo-filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.ad-wo-search {
  flex: 1;
  min-width: 240px;
  max-width: 380px;
}

.ad-pager-bar {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.wo-table th:nth-child(1) { min-width: 150px; }
.wo-table th:nth-child(2) { min-width: 200px; }
.wo-table th:nth-child(3) { min-width: 100px; }
.wo-table th:nth-child(6),
.wo-table th:nth-child(7) { min-width: 96px; }

/* ---------- 金蝶同步中心 ---------- */
.ad-sync-hero {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 14px;
  padding: 15px 16px;
  margin-bottom: 12px;
  border: 1px solid #d6e7dc;
  border-radius: 14px;
  background: linear-gradient(135deg, #f4faf6 0%, #eef7f1 100%);
}

.ad-sync-hero-main {
  min-width: 0;
}

.ad-sync-hero-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 7px;
}

.ad-sync-hero-main h4 {
  margin: 0 0 5px;
  font-size: 16px;
  color: var(--ink);
}

.ad-sync-hero-main p {
  margin: 0;
  font-size: 12.3px;
  line-height: 1.65;
  color: #53645a;
  max-width: 760px;
}

.ad-sync-hero-side {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: flex-end;
  text-align: right;
  padding-left: 14px;
  border-left: 1px solid #d5e6db;
}

.ad-sync-hero-side span {
  font-size: 11.3px;
  color: #6c7b70;
}

.ad-sync-hero-side b {
  font-size: 13px;
  color: #1d4b3d;
  font-variant-numeric: tabular-nums;
}

.ad-sync-hero-side small {
  font-size: 11.2px;
  color: #748176;
}

.ad-sync-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 8px;
  margin: 10px 0 12px;
}

.ad-sync-grid > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 11px;
  border: 1px solid #e4ebe1;
  border-radius: 10px;
  background: #fbfcfa;
}

.ad-sync-grid span {
  font-size: 11.2px;
  color: #6d7b71;
}

.ad-sync-grid b {
  font-size: 12.4px;
  color: #2e3d34;
  line-height: 1.45;
  font-weight: 650;
}

.sync-table td {
  white-space: nowrap;
}

.sync-table th:last-child,
.sync-table td:last-child {
  white-space: normal;
}

.ad-empty.small {
  padding: 16px 12px;
}

@media (max-width: 980px) {
  .ad-ov-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .ad-ov-main,
  .ad-ov-lists {
    grid-template-columns: minmax(0, 1fr);
  }

  .ad-select {
    max-width: none;
  }

  .ad-ov-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .ad-sync-hero {
    flex-direction: column;
  }

  .ad-sync-hero-side {
    align-items: flex-start;
    text-align: left;
    padding-left: 0;
    border-left: 0;
    border-top: 1px solid #d5e6db;
    padding-top: 10px;
    width: 100%;
  }
}

.ad-role-block {
  margin-top: 14px;
  padding: 14px 16px 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: #fbfcfa;
}

.ad-role-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 10px;
}

.ad-role-head b {
  display: block;
  font-size: 13.5px;
  color: var(--ink);
  margin-bottom: 3px;
}

.ad-role-head span:not(.ad-pill) {
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted);
}

.ad-role-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 10px;
}

.ad-role-card {
  padding: 11px 12px;
  border: 1px solid #e0e8df;
  border-radius: 11px;
  background: #fff;
}

.ad-role-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.ad-role-top b {
  font-size: 13px;
  color: var(--ink);
}

.ad-role-scope {
  font-size: 11.5px;
  color: #5e6e63;
  margin-bottom: 7px;
}

.ad-role-perms {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.ad-role-perms span {
  font-size: 11px;
  line-height: 1.35;
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--surface-2, #f2f5f1);
  color: #445148;
}

.ad-role-hint {
  padding: 9px 10px;
  border: 1px solid #d8e6dd;
  border-radius: 9px;
  background: #f3f8f4;
  font-size: 12px;
  line-height: 1.55;
}

.ad-role-hint b {
  display: block;
  color: #1c463b;
  font-size: 12.5px;
  margin-bottom: 2px;
}

.ad-role-hint span {
  color: #53645a;
}

.check-top {
  margin-top: 8px;
}

.import-preview {
  min-width: 480px;
}

.pc-toast {
  position: fixed;
  left: 50%;
  bottom: 34px;
  transform: translateX(-50%);
  z-index: 120;
  padding: 10px 16px;
  border-radius: 10px;
  background: #12332b;
  color: #fff;
  font-size: 13px;
  box-shadow: 0 12px 30px rgba(10, 30, 25, 0.28);
}
</style>