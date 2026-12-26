import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { ClockService } from '../clock.service';
import { AuthUser, AuthedRequest, IS_PUBLIC_KEY, RoleCode } from './auth-user';

export function cookieName(): string {
  return process.env.COOKIE_NAME?.trim() || 'mes_v05_sid';
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const token = (req.cookies?.[cookieName()] as string | undefined) ?? '';
    if (!token) throw new UnauthorizedException('未登录或登录已失效，请重新登录');

    const session = await this.prisma.sysSession.findUnique({ where: { sessionId: hashSessionToken(token) } });
    const now = this.clock.now();
    if (!session || session.revokedAt || session.expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedException('未登录或登录已失效，请重新登录');
    }

    const user = await this.prisma.sysUser.findUnique({ where: { id: session.userId } });
    if (!user || !user.enabled) throw new UnauthorizedException('账号不存在或已停用');

    const authUser: AuthUser = {
      id: user.id,
      employeeNo: user.employeeNo,
      name: user.name,
      roleCode: user.roleCode as RoleCode,
      workshopCode: user.workshopCode,
      allWorkshops: user.allWorkshops,
    };
    req.user = authUser;
    req.authToken = token;
    return true;
  }
}