import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../common/auth/auth-user';
import openapiSpec from './openapi.json';

/**
 * 公开的 OpenAPI 契约端点。
 * 直接返回原始 OpenAPI JSON，不套统一响应包络，便于 Swagger UI / Apifox / Postman 导入。
 */
@Controller()
export class OpenApiController {
  @Public()
  @Get('openapi.json')
  getOpenApi(@Res() res: Response): void {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(openapiSpec));
  }
}