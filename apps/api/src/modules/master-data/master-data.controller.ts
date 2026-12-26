import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../../common/auth/auth-user';
import { MasterDataService } from './master-data.service';
import {
  ChangeLogExportDto,
  ChangeLogQueryDto,
  CreateDefectCodeDto,
  CreateExceptionCodeDto,
  CreateMachineDto,
  CreateProcessDto,
  CreateProductDto,
  CreateUserDto,
  CreateWarehouseDto,
  OperationLogsQueryDto,
  UpdateDefectCodeDto,
  UpdateExceptionCodeDto,
  UpdateMachineDto,
  UpdateProcessDto,
  UpdateProductDto,
  UpdateUserDto,
  UpdateWarehouseDto,
} from './dto/master-data.dto';

function parseBool(v?: string): boolean | undefined {
  if (v === undefined || v === '') return undefined;
  if (v === 'true' || v === '1') return true;
  if (v === 'false' || v === '0') return false;
  return undefined;
}

@Controller('master-data')
export class MasterDataController {
  constructor(private readonly service: MasterDataService) {}

  @Get('bootstrap')
  bootstrap(): Promise<Record<string, unknown>> {
    return this.service.bootstrap();
  }

  @Get('overview')
  @Roles('admin')
  overview(): Promise<Record<string, unknown>> {
    return this.service.overview();
  }

  @Get('operation-logs')
  @Roles('admin')
  operationLogs(@Query() q: OperationLogsQueryDto): Promise<Record<string, unknown>> {
    return this.service.listOperationLogs(q);
  }

  // ---- 产品 ----
  @Get('products')
  listProducts(@Query('enabled') enabled?: string, @Query('query') query?: string): Promise<unknown[]> {
    return this.service.listProducts(parseBool(enabled), query);
  }

  @Post('products')
  @Roles('admin')
  createProduct(@Body() dto: CreateProductDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.createProduct(dto, user);
  }

  @Patch('products/:id')
  @Roles('admin')
  updateProduct(@Param('id') id: string, @Body() dto: UpdateProductDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.updateProduct(id, dto, user);
  }

  @Post('products/:id/enable')
  @Roles('admin')
  enableProduct(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setProductEnabled(id, true, user);
  }

  @Post('products/:id/disable')
  @Roles('admin')
  disableProduct(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setProductEnabled(id, false, user);
  }

  @Delete('products/:id')
  @Roles('admin')
  deleteProduct(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.service.deleteProduct(id, user);
  }

  // ---- 工序 ----
  @Get('processes')
  listProcesses(
    @Query('workshopCode') workshopCode?: string,
    @Query('enabled') enabled?: string,
    @Query('query') query?: string,
  ): Promise<unknown[]> {
    return this.service.listProcesses(workshopCode || undefined, parseBool(enabled), query);
  }

  @Post('processes')
  @Roles('admin')
  createProcess(@Body() dto: CreateProcessDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.createProcess(dto, user);
  }

  @Patch('processes/:id')
  @Roles('admin')
  updateProcess(@Param('id') id: string, @Body() dto: UpdateProcessDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.updateProcess(id, dto, user);
  }

  @Post('processes/:id/enable')
  @Roles('admin')
  enableProcess(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setProcessEnabled(id, true, user);
  }

  @Post('processes/:id/disable')
  @Roles('admin')
  disableProcess(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setProcessEnabled(id, false, user);
  }

  @Delete('processes/:id')
  @Roles('admin')
  deleteProcess(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.service.deleteProcess(id, user);
  }

  // ---- 机台/线体 ----
  @Get('machines')
  listMachines(
    @Query('workshopCode') workshopCode?: string,
    @Query('enabled') enabled?: string,
    @Query('query') query?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ): Promise<unknown> {
    return this.service.listMachines(
      workshopCode || undefined,
      parseBool(enabled),
      query,
      Math.max(1, Number(page) || 1),
      Math.min(100, Math.max(1, Number(pageSize) || 50)),
    );
  }

  @Post('machines')
  @Roles('admin')
  createMachine(@Body() dto: CreateMachineDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.createMachine(dto, user);
  }

  @Patch('machines/:id')
  @Roles('admin')
  updateMachine(@Param('id') id: string, @Body() dto: UpdateMachineDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.updateMachine(id, dto, user);
  }

  @Post('machines/:id/enable')
  @Roles('admin')
  enableMachine(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setMachineEnabled(id, true, user);
  }

  @Post('machines/:id/disable')
  @Roles('admin')
  disableMachine(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setMachineEnabled(id, false, user);
  }

  @Delete('machines/:id')
  @Roles('admin')
  deleteMachine(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.service.deleteMachine(id, user);
  }

  // ---- 仓库 ----
  @Get('warehouses')
  listWarehouses(@Query('enabled') enabled?: string, @Query('query') query?: string): Promise<unknown[]> {
    return this.service.listWarehouses(parseBool(enabled), query);
  }

  @Post('warehouses')
  @Roles('admin')
  createWarehouse(@Body() dto: CreateWarehouseDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.createWarehouse(dto, user);
  }

  @Patch('warehouses/:id')
  @Roles('admin')
  updateWarehouse(@Param('id') id: string, @Body() dto: UpdateWarehouseDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.updateWarehouse(id, dto, user);
  }

  @Post('warehouses/:id/enable')
  @Roles('admin')
  enableWarehouse(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setWarehouseEnabled(id, true, user);
  }

  @Post('warehouses/:id/disable')
  @Roles('admin')
  disableWarehouse(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setWarehouseEnabled(id, false, user);
  }

  @Delete('warehouses/:id')
  @Roles('admin')
  deleteWarehouse(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.service.deleteWarehouse(id, user);
  }

  // ---- 不良代码 ----
  @Get('defect-codes')
  listDefectCodes(@Query('enabled') enabled?: string, @Query('query') query?: string): Promise<unknown[]> {
    return this.service.listDefectCodes(parseBool(enabled), query);
  }

  @Post('defect-codes')
  @Roles('admin')
  createDefectCode(@Body() dto: CreateDefectCodeDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.createDefectCode(dto, user);
  }

  @Patch('defect-codes/:id')
  @Roles('admin')
  updateDefectCode(@Param('id') id: string, @Body() dto: UpdateDefectCodeDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.updateDefectCode(id, dto, user);
  }

  @Post('defect-codes/:id/enable')
  @Roles('admin')
  enableDefectCode(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setDefectCodeEnabled(id, true, user);
  }

  @Post('defect-codes/:id/disable')
  @Roles('admin')
  disableDefectCode(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setDefectCodeEnabled(id, false, user);
  }

  @Delete('defect-codes/:id')
  @Roles('admin')
  deleteDefectCode(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.service.deleteDefectCode(id, user);
  }

  // ---- 异常代码 ----
  @Get('exception-codes')
  listExceptionCodes(@Query('enabled') enabled?: string, @Query('query') query?: string): Promise<unknown[]> {
    return this.service.listExceptionCodes(parseBool(enabled), query);
  }

  @Post('exception-codes')
  @Roles('admin')
  createExceptionCode(@Body() dto: CreateExceptionCodeDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.createExceptionCode(dto, user);
  }

  @Patch('exception-codes/:id')
  @Roles('admin')
  updateExceptionCode(@Param('id') id: string, @Body() dto: UpdateExceptionCodeDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.updateExceptionCode(id, dto, user);
  }

  @Post('exception-codes/:id/enable')
  @Roles('admin')
  enableExceptionCode(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setExceptionCodeEnabled(id, true, user);
  }

  @Post('exception-codes/:id/disable')
  @Roles('admin')
  disableExceptionCode(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setExceptionCodeEnabled(id, false, user);
  }

  @Delete('exception-codes/:id')
  @Roles('admin')
  deleteExceptionCode(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.service.deleteExceptionCode(id, user);
  }

  // ---- 变更记录 ----
  @Get('change-logs')
  @Roles('admin')
  changeLogs(@Query() q: ChangeLogQueryDto): Promise<unknown> {
    return this.service.listChangeLogs(q);
  }

  @Get('change-logs/export')
  @Roles('admin')
  exportChangeLogs(@Query() q: ChangeLogQueryDto): Promise<unknown> {
    return this.service.exportChangeLogs({ entityType: q.entityType, query: q.query });
  }

  @Post('change-logs/export-log')
  @Roles('admin')
  @HttpCode(201)
  logChangeLogExport(@Body() dto: ChangeLogExportDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.logChangeLogExport(dto, user);
  }

  // ---- 人员与角色权限 ----
  @Get('roles')
  @Roles('admin')
  roles(): unknown {
    return this.service.listRoles();
  }

  @Get('users')
  @Roles('admin')
  listUsers(
    @Query('roleCode') roleCode?: string,
    @Query('workshopCode') workshopCode?: string,
    @Query('enabled') enabled?: string,
    @Query('query') query?: string,
  ): Promise<unknown[]> {
    return this.service.listUsers({ roleCode: roleCode || undefined, workshopCode: workshopCode || undefined, enabled: parseBool(enabled), query });
  }

  @Post('users')
  @Roles('admin')
  createUser(@Body() dto: CreateUserDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.createUser(dto, user);
  }

  @Patch('users/:id')
  @Roles('admin')
  updateUser(@Param('id') id: string, @Body() dto: UpdateUserDto, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.updateUser(id, dto, user);
  }

  @Post('users/:id/enable')
  @Roles('admin')
  enableUser(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setUserEnabled(id, true, user);
  }

  @Post('users/:id/disable')
  @Roles('admin')
  disableUser(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.setUserEnabled(id, false, user);
  }

  @Delete('users/:id')
  @Roles('admin')
  deleteUser(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.service.deleteUser(id, user);
  }
}