import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ADMIN_PERMISSION_PRESETS,
  AdminPermission,
  AdminTaskStatus,
  UserRole,
} from '@fitgo/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { JwtPayload } from '../auth/jwt.strategy';
import { ApplyPresetDto, SetPermissionsDto } from './dto/permissions.dto';
import { CreateStaffDto, UpdateStaffDto } from './dto/staff.dto';
import {
  BulkUpdateAdminTasksDto,
  CreateAdminTaskDto,
  CreateAdminTaskTemplateDto,
  PutAdminTaskRulesDto,
  ReworkAdminTaskDto,
  UpdateAdminTaskDto,
} from './dto/task.dto';
import { AppPresenceService } from '../app-presence/app-presence.service';
import { BackupStatusService } from './backup-status.service';
import { SuperAdminAnalyticsService } from './super-admin-analytics.service';
import { SuperAdminService } from './super-admin.service';
import { FeaturesService } from '../features/features.service';
import { ServiceUsageService } from '../service-usage/service-usage.service';
import { requireClubId } from '../auth/require-club-id';
import type {
  ProductModuleKey,
  ProductModulesState,
} from '@fitgo/shared-types';

@Controller('super-admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
export class SuperAdminController {
  constructor(
    private readonly superAdmin: SuperAdminService,
    private readonly analytics: SuperAdminAnalyticsService,
    private readonly features: FeaturesService,
    private readonly serviceUsage: ServiceUsageService,
    private readonly backupStatus: BackupStatusService,
    private readonly appPresence: AppPresenceService,
  ) {}

  @Get('staff')
  listStaff(
    @CurrentUser() user: JwtPayload,
    @Query('archived') archived?: string,
  ) {
    return this.superAdmin.listStaff(user, {
      archived: archived === '1' || archived === 'true',
    });
  }

  @Post('staff')
  createStaff(@CurrentUser() user: JwtPayload, @Body() dto: CreateStaffDto) {
    return this.superAdmin.createStaff(user, dto);
  }

  @Patch('staff/:id')
  updateStaff(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateStaffDto,
  ) {
    return this.superAdmin.updateStaff(user, id, dto);
  }

  /** SUPER_ADMIN only — toggle manager access to finance analytics. */
  @Patch('staff/:id/finance-analytics')
  setFinanceAnalyticsAccess(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: { financeAnalyticsEnabled: boolean },
  ) {
    if (typeof body.financeAnalyticsEnabled !== 'boolean') {
      throw new BadRequestException('financeAnalyticsEnabled boolean');
    }
    return this.superAdmin.setFinanceAnalyticsAccess(
      user,
      id,
      body.financeAnalyticsEnabled,
    );
  }

  @Post('staff/:id/archive')
  archiveStaff(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.superAdmin.archiveStaff(user, id);
  }

  @Post('staff/:id/restore')
  restoreStaff(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.superAdmin.restoreStaff(user, id);
  }

  @Get('staff/export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="staff.csv"')
  exportStaff(@CurrentUser() user: JwtPayload) {
    return this.superAdmin.exportStaffCsv(user);
  }

  @Get('staff/suggested-password')
  suggestStaffPassword(@CurrentUser() user: JwtPayload) {
    return this.superAdmin.suggestStaffPassword(user);
  }

  @Get('admins/:id/permissions')
  getPermissions(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.superAdmin.getAdminPermissions(user, id);
  }

  @Put('admins/:id/permissions')
  setPermissions(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SetPermissionsDto,
  ) {
    return this.superAdmin.setAdminPermissions(user, id, dto.permissions);
  }

  @Post('admins/:id/permissions/preset')
  applyPreset(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ApplyPresetDto,
  ) {
    const preset = ADMIN_PERMISSION_PRESETS[dto.preset];
    return this.superAdmin.setAdminPermissions(user, id, preset.permissions);
  }

  @Get('permission-presets')
  listPresets() {
    return ADMIN_PERMISSION_PRESETS;
  }

  @Get('tasks')
  listTasks(
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: AdminTaskStatus,
    @Query('assigneeId') assigneeId?: string,
    @Query('onShift') onShift?: string,
  ) {
    return this.superAdmin.listTasks(user, status, {
      assigneeId: assigneeId?.trim() || undefined,
      onShift: onShift === '1' || onShift === 'true',
    });
  }

  @Post('tasks')
  createTask(@CurrentUser() user: JwtPayload, @Body() dto: CreateAdminTaskDto) {
    return this.superAdmin.createTask(user, dto);
  }

  @Post('tasks/bulk')
  bulkUpdateTasks(
    @CurrentUser() user: JwtPayload,
    @Body() dto: BulkUpdateAdminTasksDto,
  ) {
    return this.superAdmin.bulkUpdateTasks(user, dto);
  }

  @Patch('tasks/:id')
  updateTask(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateAdminTaskDto,
  ) {
    return this.superAdmin.updateTask(user, id, dto);
  }

  @Get('tasks/:id/events')
  getTaskEvents(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.superAdmin.getTaskEvents(user, id);
  }

  @Post('tasks/:id/rework')
  reworkTask(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ReworkAdminTaskDto,
  ) {
    return this.superAdmin.reworkTask(user, id, dto);
  }

  @Get('task-templates')
  listTaskTemplates(@CurrentUser() user: JwtPayload) {
    return this.superAdmin.listTaskTemplates(user);
  }

  @Post('task-templates')
  createTaskTemplate(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateAdminTaskTemplateDto,
  ) {
    return this.superAdmin.createTaskTemplate(user, dto);
  }

  @Delete('task-templates/:id')
  deleteTaskTemplate(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.superAdmin.deleteTaskTemplate(user, id);
  }

  @Get('task-rules')
  listTaskRules(@CurrentUser() user: JwtPayload) {
    return this.superAdmin.listTaskRules(user);
  }

  @Put('task-rules')
  putTaskRules(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PutAdminTaskRulesDto,
  ) {
    return this.superAdmin.putTaskRules(user, dto.rules ?? []);
  }

  @Get('audit-log')
  @Roles(UserRole.SUPER_ADMIN)
  auditLog(@CurrentUser() user: JwtPayload) {
    return this.superAdmin.listAuditLog(user);
  }

  @Get('app-usage')
  @Roles(UserRole.SUPER_ADMIN)
  appUsage(
    @CurrentUser() user: JwtPayload,
    @Query('days') days?: string,
  ) {
    return this.appPresence.getAppUsage(user, days);
  }

  @Get('overview')
  getOverview(
    @CurrentUser() user: JwtPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('month') month?: string,
    @Query('preset') preset?: string,
  ) {
    return this.analytics.getClubOverview(user, { from, to, month, preset });
  }

  @Get('analytics')
  getAnalytics(
    @CurrentUser() user: JwtPayload,
    @Query('period') period?: string,
  ) {
    const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
    return this.analytics.getAnalytics(user, days);
  }

  @Get('integration-health')
  async integrationHealth(@CurrentUser() user: JwtPayload) {
    const data = await this.analytics.getAnalytics(user, 7);
    return data.integrationHealth;
  }

  @Get('backup-status')
  @Roles(UserRole.SUPER_ADMIN)
  getBackupStatus() {
    return this.backupStatus.getStatus();
  }

  @Get('modules')
  @Roles(UserRole.SUPER_ADMIN)
  getModules() {
    return this.features.getCatalog();
  }

  @Put('modules')
  @Roles(UserRole.SUPER_ADMIN)
  setModules(
    @CurrentUser() user: JwtPayload,
    @Body() body: { modules: Partial<ProductModulesState> },
  ) {
    return this.features.setModules(body.modules ?? {}, user.sub).then((modules) => ({
      modules,
    }));
  }

  @Put('modules/pilots')
  @Roles(UserRole.SUPER_ADMIN)
  setModulePilots(
    @CurrentUser() user: JwtPayload,
    @Body() body: { key: ProductModuleKey; userIds: string[] },
  ) {
    return this.features
      .setPilot(body.key, body.userIds ?? [], user.sub)
      .then(async () => this.features.getCatalog());
  }

  @Get('service-usage/review-queue')
  reviewQueue(@CurrentUser() user: JwtPayload) {
    return this.serviceUsage.listReviewQueue(requireClubId(user));
  }

  @Post('service-usage/review-queue/:kind/:bookingId/ack')
  ackReview(
    @CurrentUser() user: JwtPayload,
    @Param('kind') kind: string,
    @Param('bookingId') bookingId: string,
  ) {
    return this.serviceUsage.acknowledgeReview(user, kind, bookingId);
  }

  @Post('service-usage/:kind/:bookingId/presence-override')
  presenceOverride(
    @CurrentUser() user: JwtPayload,
    @Param('kind') kind: 'SPA' | 'PT' | 'GROUP',
    @Param('bookingId') bookingId: string,
    @Body() body: { note: string },
  ) {
    return this.serviceUsage.adminOverridePresence({
      actor: user,
      kind,
      bookingId,
      note: body.note ?? '',
    });
  }

  @Get('specialist-service-debts/performers')
  specialistDebtPerformers(@CurrentUser() user: JwtPayload) {
    return this.serviceUsage.listDebtPerformers(requireClubId(user));
  }

  @Get('specialist-service-debts')
  specialistDebts(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('employeeCode') employeeCode: string,
  ) {
    return this.serviceUsage.getSpecialistServiceDebts({
      from,
      to,
      employeeCode,
    });
  }

  @Get('trust-exceptions')
  trustExceptions(@CurrentUser() user: JwtPayload) {
    return this.serviceUsage.listTrustExceptions(requireClubId(user));
  }

  @Post('trust-exceptions/:kind/:bookingId/resolve')
  resolveTrust(
    @CurrentUser() user: JwtPayload,
    @Param('kind') kind: 'SPA' | 'PT',
    @Param('bookingId') bookingId: string,
    @Body() body: { note: string },
  ) {
    return this.serviceUsage.resolveTrustException({
      actor: user,
      kind,
      bookingId,
      note: body.note ?? '',
    });
  }

  @Post('clients/:clientUserId/message')
  sendClientMessage(
    @CurrentUser() user: JwtPayload,
    @Param('clientUserId') clientUserId: string,
    @Body() body: { message: string },
  ) {
    return this.superAdmin.sendClientMessage(
      user,
      clientUserId,
      body.message ?? '',
    );
  }

  @Get('club-profile')
  getClubProfile(@CurrentUser() user: JwtPayload) {
    return this.superAdmin.getClubProfile(user);
  }

  @Patch('club-profile')
  updateClubProfile(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      name?: string;
      address?: string;
      phone?: string;
      website?: string;
      logoUrl?: string;
      primaryColor?: string;
      workingHours?: Record<string, unknown>;
    },
  ) {
    return this.superAdmin.updateClubProfile(user, body);
  }
}
