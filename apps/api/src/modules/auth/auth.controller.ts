import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotImplementedException,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthService } from './auth.service';
import { MockLoginDto } from './dto/mock-login.dto';
import { AuthedRequest, CurrentUser, Public } from '../../common/auth/auth-user';
import { cookieName } from '../../common/auth/session-auth.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Get('mock-accounts')
  mockAccounts(): Promise<{ mode: string; accounts: unknown[] }> {
    return this.authService.mockAccounts();
  }

  @Public()
  @Post('mock-login')
  @HttpCode(200)
  async mockLogin(
    @Body() dto: MockLoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: unknown; expiresAt: string }> {
    const result = await this.authService.mockLogin(dto.employeeNo);
    res.cookie(cookieName(), result.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: (process.env.COOKIE_SECURE ?? 'false') === 'true',
      maxAge: result.maxAgeSeconds * 1000,
      path: '/',
    });
    return { user: result.user, expiresAt: result.expiresAt.toISOString() };
  }

  @Get('me')
  me(@CurrentUser() user: AuthedRequest['user']): Promise<unknown> {
    return this.authService.me(user!);
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response): Promise<{ ok: true }> {
    await this.authService.logout(req.authToken);
    res.clearCookie(cookieName(), { path: '/' });
    return { ok: true };
  }

  @Public()
  @Get('feishu/url')
  feishuUrl(): { url: string } {
    return this.authService.feishuAuthorizeUrl();
  }

  @Public()
  @Get('feishu/callback')
  feishuCallback(): never {
    throw new NotImplementedException('飞书 OAuth 回调将在接入正式环境时启用');
  }
}