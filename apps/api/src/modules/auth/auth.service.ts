import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser, RoleCode } from '../../common/auth/auth-user';
import { hashSessionToken } from '../../common/auth/session-auth.guard';

export interface UserProfile {
  id: string;
  employeeNo: string;
  name: string;
  roleCode: RoleCode;
  roleLabel: string;
  workshopCode: string | null;
  workshopName: string | null;
  allWorkshops: boolean;
}

const ROLE_LABELS: Record<RoleCode, string> = {
  worker: '员工',
  leader: '班组长',
  quality: '品质员',
  warehouse: '仓储员',
  statistician: '统计员',
  manager: '主管',
  admin: '系统管理员',
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  private authMode(): string {
    return (process.env.AUTH_MODE ?? 'mock').toLowerCase();
  }

  private ttlSeconds(): number {
    const hours = Number(process.env.SESSION_TTL_HOURS ?? 12);
    return Math.max(1, Number.isFinite(hours) ? hours : 12) * 3600;
  }

  async toProfile(user: {
    id: bigint;
    employeeNo: string;
    name: string;
    roleCode: string;
    workshopCode: string | null;
    allWorkshops: boolean;
  }): Promise<UserProfile> {
    let workshopName: string | null = null;
    if (user.workshopCode) {
      const ws = await this.prisma.workshop.findUnique({ where: { code: user.workshopCode } });
      workshopName = ws?.name ?? null;
    }
    const roleCode = user.roleCode as RoleCode;
    return {
      id: user.id.toString(),
      employeeNo: user.employeeNo,
      name: user.name,
      roleCode,
      roleLabel: ROLE_LABELS[roleCode] ?? roleCode,
      workshopCode: user.workshopCode,
      workshopName,
      allWorkshops: user.allWorkshops,
    };
  }

  async mockAccounts(): Promise<{ mode: string; accounts: UserProfile[] }> {
    const mode = this.authMode();
    if (mode !== 'mock') return { mode, accounts: [] };
    const users = await this.prisma.sysUser.findMany({
      where: { enabled: true },
      orderBy: [{ roleCode: 'asc' }, { workshopCode: 'asc' }, { employeeNo: 'asc' }],
    });
    const profiles: UserProfile[] = [];
    for (const u of users) profiles.push(await this.toProfile(u));
    return { mode, accounts: profiles };
  }

  async mockLogin(employeeNo: string): Promise<{ token: string; expiresAt: Date; maxAgeSeconds: number; user: UserProfile }> {
    if (this.authMode() !== 'mock') {
      throw new ForbiddenException('正式环境已关闭演示登录，请使用飞书登录');
    }
    const user = await this.prisma.sysUser.findUnique({ where: { employeeNo: employeeNo.trim() } });
    if (!user) throw new UnauthorizedException('工号不存在，请检查后重试');
    if (!user.enabled) throw new ForbiddenException('该账号已停用，请联系管理员');

    const token = randomBytes(32).toString('hex');
    const now = this.clock.now();
    const ttl = this.ttlSeconds();
    const expiresAt = this.clock.addSeconds(now, ttl);
    await this.prisma.sysSession.create({
      data: {
        sessionId: hashSessionToken(token),
        userId: user.id,
        expiresAt,
      },
    });
    await this.prisma.sysUser.update({ where: { id: user.id }, data: { updatedAt: now } });
    return { token, expiresAt, maxAgeSeconds: ttl, user: await this.toProfile(user) };
  }

  async me(user: AuthUser): Promise<UserProfile> {
    const row = await this.prisma.sysUser.findUnique({ where: { id: user.id } });
    if (!row) throw new NotFoundException('账号不存在');
    return this.toProfile(row);
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.prisma.sysSession.updateMany({
      where: { sessionId: hashSessionToken(token), revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
  }

  feishuAuthorizeUrl(): { url: string } {
    const appId = process.env.FEISHU_APP_ID?.trim();
    const redirect = process.env.FEISHU_OAUTH_REDIRECT_URI?.trim();
    if (!appId || !redirect) {
      throw new ServiceUnavailableException('飞书 OAuth 未配置（需设置 FEISHU_APP_ID / FEISHU_OAUTH_REDIRECT_URI）');
    }
    const state = randomBytes(12).toString('hex');
    const url =
      'https://open.feishu.cn/open-apis/authen/v1/authorize' +
      `?app_id=${encodeURIComponent(appId)}&redirect_uri=${encodeURIComponent(redirect)}&state=${state}`;
    return { url };
  }
}