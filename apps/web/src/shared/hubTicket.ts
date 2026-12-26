/**
 * 集成中心首页应用卡片入口：URL fragment #ticket=<JWT>。
 * 由 hub-adapter 完成离线验签 + redeem + profile 单拉 + 本地映射 + role-report，
 * 沙箱演示阶段再把 Hub 映射后的应用内角色桥接到 MES 的演示账号（AUTH_MODE=mock），
 * 让从集成中心打开的 MES 直接落到对应角色工作台。
 *
 * 生产环境（AUTH_MODE=feishu）应在 MES 侧接入正式身份，不依赖此演示桥接。
 */
const ROLE_TO_MES_LABEL: Record<string, string> = {
  admin: '系统管理员',
  manager: '主管',
  statistician: '统计员',
  warehouse: '仓储员',
  quality: '品质员',
  leader: '班组长',
  worker: '员工',
  viewer: '员工',
};

interface HubTicketResult {
  ok?: boolean;
  identity?: { roleCode?: string; roles?: string[]; displayName?: string };
}

interface MesAccount {
  employeeNo: string;
  roleLabel: string;
  roleCode: string;
}

export async function bootstrapHubTicket(): Promise<void> {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#ticket=')) return;
  const rawTicket = hash.slice('#ticket='.length);
  // 无论成败先清掉 fragment，避免票据留在地址栏/历史记录
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  if (!rawTicket.trim()) return;

  try {
    const ticket = decodeURIComponent(rawTicket);
    const res = await fetch('/api/hub/ticket-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ ticket }),
    });
    if (!res.ok) {
      console.warn('[hub-ticket] 集成中心票据登录失败，HTTP', res.status);
      return;
    }
    const result = (await res.json()) as HubTicketResult;
    const roleCode = result.identity?.roleCode ?? 'worker';
    const wantedLabel = ROLE_TO_MES_LABEL[roleCode] ?? '员工';

    const accountsRes = await fetch('/api/v1/auth/mock-accounts', { credentials: 'include' });
    if (!accountsRes.ok) return;
    const accountsJson = (await accountsRes.json()) as { data?: { accounts?: MesAccount[] } };
    const accounts = accountsJson.data?.accounts ?? [];
    if (!accounts.length) return;
    const account =
      accounts.find((item) => item.roleLabel === wantedLabel) ??
      accounts.find((item) => item.roleCode === 'worker') ??
      accounts[0];

    const loginRes = await fetch('/api/v1/auth/mock-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ employeeNo: account.employeeNo }),
    });
    if (!loginRes.ok) console.warn('[hub-ticket] MES 演示账号自动登录失败，HTTP', loginRes.status);
  } catch (err) {
    console.warn('[hub-ticket] 票据桥接异常', err instanceof Error ? err.message : String(err));
  }
}