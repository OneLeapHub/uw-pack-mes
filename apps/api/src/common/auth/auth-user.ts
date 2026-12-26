import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export const ROLE_CODES = [
  'worker',
  'leader',
  'quality',
  'warehouse',
  'statistician',
  'manager',
  'admin',
] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export interface AuthUser {
  id: bigint;
  employeeNo: string;
  name: string;
  roleCode: RoleCode;
  workshopCode: string | null;
  allWorkshops: boolean;
}

export interface AuthedRequest extends Request {
  requestId?: string;
  user?: AuthUser;
  authToken?: string;
}

export const IS_PUBLIC_KEY = 'isPublic';
export const ROLES_KEY = 'roles';

/** 标记接口无需登录 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

/** 标记接口允许的角色（未标记则任意已登录角色可访问） */
export const Roles = (...roles: RoleCode[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.user) throw new Error('CurrentUser used on a public route');
  return req.user;
});