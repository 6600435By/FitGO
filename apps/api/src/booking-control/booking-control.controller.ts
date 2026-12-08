import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { isReformerHallSession, UserRole } from '@fitgo/shared-types';
import { isHiddenFromTrainerBookingControl } from '../admin-sales/trainer-pt-sales-from-revenue';
import { ManagerOriginTasksService } from '../admin-tasks/manager-origin-tasks.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { JwtPayload } from '../auth/jwt.strategy';
import { requireClubId } from '../auth/require-club-id';
import { ClubSyncOrchestrator } from '../club-sync/club-sync-orchestrator.service';
import { PrismaService } from '../prisma/prisma.service';
import { BookingControlService } from './booking-control.service';

type ListQuery = {
  from?: string;
  to?: string;
  kind?: string;
  performerId?: string;
  status?: string;
  needsReview?: string;
  payment?: string;
  payTag?: string;
  /** EXPIRING_PACKAGE | LATE_ADD — discrepancy deep-link */
  flag?: string;
  /** REFORMER — hall deep-link */
  hall?: string;
  /** personal — individual reformer PT */
  reformer?: string;
  sessionKey?: string;
  /** Client name substring */
  client?: string;
  /** FitGO client user id */
  clientId?: string;
  /** SPA not linked to 1C */
  notIn1c?: string;
  /** 1C SPA without FitGO journal */
  missingJournal?: string;
};

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class BookingControlController {
  constructor(
    private readonly bookingControl: BookingControlService,
    private readonly clubSync: ClubSyncOrchestrator,
    private readonly prisma: PrismaService,
    private readonly managerTasks: ManagerOriginTasksService,
  ) {}

  /** Period-scoped pull of Занятие + PT + ClubRevenue SPA sales (not club-wide LIGHT). */
  private refreshPeriodFrom1c(
    user: JwtPayload,
    body: { from?: string; to?: string },
  ) {
    return this.bookingControl.refreshFrom1c(
      requireClubId(user),
      body.from?.trim() ?? '',
      body.to?.trim() ?? '',
    );
  }

  @Get('super-admin/booking-control')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  listSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListQuery,
  ) {
    if (query.sessionKey?.trim()) {
      return this.bookingControl.detail(
        requireClubId(user),
        query.sessionKey.trim(),
      );
    }
    return this.list(requireClubId(user), query, { hidePersonalPt: false });
  }

  @Get('super-admin/booking-control/remark-assignees')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  remarkAssigneesSuperAdmin(@CurrentUser() user: JwtPayload) {
    return this.bookingControl.listRemarkAssignees(user);
  }

  @Post('super-admin/booking-control/remark')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  openRemarkSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: { sessionKey?: string; comment?: string; assigneeId?: string },
  ) {
    return this.bookingControl.openRemark(
      user,
      body.sessionKey ?? '',
      body.comment ?? '',
      body.assigneeId,
    );
  }

  @Post('super-admin/booking-control/assign-remark')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  assignRemarkSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; assigneeId?: string | null },
  ) {
    return this.bookingControl.assignRemark(
      user,
      body.sessionKey ?? '',
      body.assigneeId ?? null,
    );
  }

  @Post('super-admin/booking-control/resolve')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  resolveSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; adminComment?: string },
  ) {
    return this.bookingControl.resolveRemark(
      user,
      body.sessionKey ?? '',
      body.adminComment,
    );
  }

  @Post('super-admin/booking-control/exclude-payroll')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  excludePayrollSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; reason?: string },
  ) {
    return this.bookingControl.excludeFromPayroll(
      user,
      body.sessionKey ?? '',
      body.reason,
    );
  }

  @Post('super-admin/booking-control/restore-payroll')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  restorePayrollSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.restoreToPayroll(
      user,
      body.sessionKey ?? '',
      body.comment,
    );
  }

  @Post('super-admin/booking-control/refresh-from-1c')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  refreshSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { from?: string; to?: string },
  ) {
    return this.refreshPeriodFrom1c(user, body);
  }

  @Post('super-admin/booking-control/attendance')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  attendanceSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      sessionKey?: string;
      clientExternalId?: string;
      attendance?: 'ATTENDED' | 'NO_SHOW';
    },
  ) {
    return this.bookingControl.setGroupAttendance(
      requireClubId(user),
      body.sessionKey ?? '',
      body.clientExternalId ?? '',
      body.attendance ?? 'ATTENDED',
    );
  }

  @Post('super-admin/booking-control/exclude-member')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  excludeMemberSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      sessionKey?: string;
      clientExternalId?: string;
    },
  ) {
    return this.bookingControl.excludeGroupMember(
      requireClubId(user),
      body.sessionKey ?? '',
      body.clientExternalId ?? '',
    );
  }

  @Post('super-admin/booking-control/bulk-approve')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  bulkApproveSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      from?: string;
      to?: string;
      role?: 'trainer' | 'admin';
      sessionKeys?: string[];
    },
  ) {
    const role = body.role === 'admin' || body.role === 'trainer' ? body.role : 'trainer';
    return this.bookingControl.bulkApproveGroups(user, {
      from: body.from ?? '',
      to: body.to ?? '',
      role,
      sessionKeys: body.sessionKeys ?? [],
    });
  }

  @Post('super-admin/booking-control/approve')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  approveSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.approveGroup(
      user,
      body.sessionKey ?? '',
      body.comment,
    );
  }

  @Post('super-admin/booking-control/return-approval')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  returnSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.returnGroupApproval(
      user,
      body.sessionKey ?? '',
      body.comment,
    );
  }

  /** Manager / SA: return to trainer/admin or create a staff task. */
  @Post('super-admin/booking-control/rework')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  reworkSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      sessionKey?: string;
      target?: 'trainer' | 'admin' | 'staff';
      assigneeId?: string;
      comment?: string;
      dueAt?: string;
    },
  ) {
    const target =
      body.target === 'admin' || body.target === 'staff' || body.target === 'trainer'
        ? body.target
        : 'trainer';
    return this.bookingControl.managerRework(user, {
      sessionKey: body.sessionKey ?? '',
      target,
      assigneeId: body.assigneeId,
      comment: body.comment ?? '',
      dueAt: body.dueAt,
    });
  }

  @Get('super-admin/booking-control/rework-assignees')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  reworkAssigneesSuperAdmin(@CurrentUser() user: JwtPayload) {
    return this.bookingControl.listReworkAssignees(user);
  }

  @Get('super-admin/booking-control/rework-tasks')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  reworkTasksSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Query('sessionKey') sessionKey?: string,
  ) {
    return this.bookingControl.listOpenReworkTasksForSession(
      user,
      sessionKey ?? '',
    );
  }

  @Get('super-admin/booking-control/pending-approvals')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  pendingSuperAdmin(
    @CurrentUser() user: JwtPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('kind') kind?: 'GROUP' | 'SPA' | 'PT',
  ) {
    return this.bookingControl.listPendingAdminApprovals(
      requireClubId(user),
      from,
      to,
      kind === 'SPA' || kind === 'PT' ? kind : 'GROUP',
    );
  }

  @Get('admin/booking-control')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  listAdmin(@CurrentUser() user: JwtPayload, @Query() query: ListQuery) {
    if (query.sessionKey?.trim()) {
      return this.bookingControl.detail(
        requireClubId(user),
        query.sessionKey.trim(),
      );
    }
    return this.list(requireClubId(user), query, { hidePersonalPt: true });
  }

  @Get('admin/booking-control/remark-assignees')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  remarkAssigneesAdmin(@CurrentUser() user: JwtPayload) {
    return this.bookingControl.listRemarkAssignees(user);
  }

  @Post('admin/booking-control/remark')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  openRemarkAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: { sessionKey?: string; comment?: string; assigneeId?: string },
  ) {
    return this.bookingControl.openRemark(
      user,
      body.sessionKey ?? '',
      body.comment ?? '',
      body.assigneeId,
    );
  }

  @Post('admin/booking-control/assign-remark')
  @Roles(UserRole.MANAGER, UserRole.SUPER_ADMIN)
  assignRemarkAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; assigneeId?: string | null },
  ) {
    return this.bookingControl.assignRemark(
      user,
      body.sessionKey ?? '',
      body.assigneeId ?? null,
    );
  }

  @Post('admin/booking-control/resolve')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  resolveAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; adminComment?: string },
  ) {
    return this.bookingControl.resolveRemark(
      user,
      body.sessionKey ?? '',
      body.adminComment,
    );
  }

  @Post('admin/booking-control/exclude-payroll')
  @Roles(UserRole.MANAGER, UserRole.SUPER_ADMIN)
  excludePayrollAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; reason?: string },
  ) {
    return this.bookingControl.excludeFromPayroll(
      user,
      body.sessionKey ?? '',
      body.reason,
    );
  }

  @Post('admin/booking-control/restore-payroll')
  @Roles(UserRole.MANAGER, UserRole.SUPER_ADMIN)
  restorePayrollAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.restoreToPayroll(
      user,
      body.sessionKey ?? '',
      body.comment,
    );
  }

  @Post('admin/booking-control/refresh-from-1c')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  refreshAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { from?: string; to?: string },
  ) {
    return this.refreshPeriodFrom1c(user, body);
  }

  @Post('admin/booking-control/attendance')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  attendanceAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      sessionKey?: string;
      clientExternalId?: string;
      attendance?: 'ATTENDED' | 'NO_SHOW';
    },
  ) {
    return this.bookingControl.setGroupAttendance(
      requireClubId(user),
      body.sessionKey ?? '',
      body.clientExternalId ?? '',
      body.attendance ?? 'ATTENDED',
    );
  }

  @Post('admin/booking-control/exclude-member')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  excludeMemberAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      sessionKey?: string;
      clientExternalId?: string;
    },
  ) {
    return this.bookingControl.excludeGroupMember(
      requireClubId(user),
      body.sessionKey ?? '',
      body.clientExternalId ?? '',
    );
  }

  @Post('admin/booking-control/approve')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  approveAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.approveGroup(
      user,
      body.sessionKey ?? '',
      body.comment,
    );
  }

  @Post('admin/booking-control/return-approval')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  returnAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.returnGroupApproval(
      user,
      body.sessionKey ?? '',
      body.comment,
    );
  }

  @Get('admin/booking-control/pending-approvals')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  pendingAdmin(
    @CurrentUser() user: JwtPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('kind') kind?: 'GROUP' | 'SPA' | 'PT',
  ) {
    return this.bookingControl.listPendingAdminApprovals(
      requireClubId(user),
      from,
      to,
      kind === 'SPA' || kind === 'PT' ? kind : 'GROUP',
    );
  }

  @Post('admin/booking-control/spa-link-sale')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  linkSpaSaleAdmin(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      bookingId?: string;
      saleExternalId?: string;
      applyServiceId?: string;
    },
  ) {
    return this.bookingControl.linkSpaSale(
      user,
      body.bookingId ?? '',
      body.saleExternalId ?? '',
      { applyServiceId: body.applyServiceId },
    );
  }

  @Post('admin/booking-control/spa-link-visit')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  linkSpaVisitAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string; onexExternalId?: string },
  ) {
    return this.bookingControl.linkSpaVisit(
      user,
      body.bookingId ?? '',
      body.onexExternalId ?? '',
    );
  }

  @Post('admin/booking-control/spa-unlink')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  unlinkSpaAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string },
  ) {
    return this.bookingControl.unlinkSpaDocument(user, body.bookingId ?? '');
  }

  @Post('admin/booking-control/pt-link-doc')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  linkPtDocAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string; docExternalId?: string },
  ) {
    return this.bookingControl.linkPtDocument(
      user,
      body.bookingId ?? '',
      body.docExternalId ?? '',
    );
  }

  @Post('admin/booking-control/pt-no-basis')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  markPtNoBasisAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string },
  ) {
    return this.bookingControl.markPtNoBasis(user, body.bookingId ?? '');
  }

  @Post('admin/booking-control/pt-phone')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  setPtPhoneAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string; phone?: string },
  ) {
    return this.bookingControl.setPtClientPhone(
      user,
      body.bookingId ?? '',
      body.phone ?? '',
    );
  }

  @Post('admin/booking-control/pt-choose-client')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  choosePtClientAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string; clientId?: string },
  ) {
    return this.bookingControl.choosePtClientCard(
      user,
      body.bookingId ?? '',
      body.clientId ?? '',
    );
  }

  @Post('admin/booking-control/spa-adopt-journal')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  adoptSpaJournalAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; serviceId?: string; bookingId?: string },
  ) {
    return this.bookingControl.adoptSpaToJournal(
      user,
      body.sessionKey ?? '',
      { serviceId: body.serviceId, bookingId: body.bookingId },
    );
  }

  @Post('admin/booking-control/spa-adopt-journal-bulk')
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.SUPER_ADMIN)
  bulkAdoptSpaJournalAdmin(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKeys?: string[] },
  ) {
    return this.bookingControl.bulkAdoptSpaToJournal(
      user,
      body.sessionKeys ?? [],
    );
  }

  @Post('super-admin/booking-control/spa-link-sale')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  linkSpaSaleSuper(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      bookingId?: string;
      saleExternalId?: string;
      applyServiceId?: string;
    },
  ) {
    return this.bookingControl.linkSpaSale(
      user,
      body.bookingId ?? '',
      body.saleExternalId ?? '',
      { applyServiceId: body.applyServiceId },
    );
  }

  @Post('super-admin/booking-control/spa-link-visit')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  linkSpaVisitSuper(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string; onexExternalId?: string },
  ) {
    return this.bookingControl.linkSpaVisit(
      user,
      body.bookingId ?? '',
      body.onexExternalId ?? '',
    );
  }

  @Post('super-admin/booking-control/spa-unlink')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  unlinkSpaSuper(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string },
  ) {
    return this.bookingControl.unlinkSpaDocument(user, body.bookingId ?? '');
  }

  @Post('super-admin/booking-control/pt-link-doc')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  linkPtDocSuper(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string; docExternalId?: string },
  ) {
    return this.bookingControl.linkPtDocument(
      user,
      body.bookingId ?? '',
      body.docExternalId ?? '',
    );
  }

  @Post('super-admin/booking-control/pt-no-basis')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  markPtNoBasisSuper(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string },
  ) {
    return this.bookingControl.markPtNoBasis(user, body.bookingId ?? '');
  }

  @Post('super-admin/booking-control/pt-phone')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  setPtPhoneSuper(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string; phone?: string },
  ) {
    return this.bookingControl.setPtClientPhone(
      user,
      body.bookingId ?? '',
      body.phone ?? '',
    );
  }

  @Post('super-admin/booking-control/pt-choose-client')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  choosePtClientSuper(
    @CurrentUser() user: JwtPayload,
    @Body() body: { bookingId?: string; clientId?: string },
  ) {
    return this.bookingControl.choosePtClientCard(
      user,
      body.bookingId ?? '',
      body.clientId ?? '',
    );
  }

  @Post('super-admin/booking-control/spa-adopt-journal')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  adoptSpaJournalSuper(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; serviceId?: string; bookingId?: string },
  ) {
    return this.bookingControl.adoptSpaToJournal(
      user,
      body.sessionKey ?? '',
      { serviceId: body.serviceId, bookingId: body.bookingId },
    );
  }

  @Post('super-admin/booking-control/spa-adopt-journal-bulk')
  @Roles(UserRole.SUPER_ADMIN, UserRole.MANAGER)
  bulkAdoptSpaJournalSuper(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKeys?: string[] },
  ) {
    return this.bookingControl.bulkAdoptSpaToJournal(
      user,
      body.sessionKeys ?? [],
    );
  }

  @Get('trainer/booking-control')
  @Roles(UserRole.TRAINER)
  async listTrainer(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListQuery,
  ) {
    const clubId = requireClubId(user);
    if (query.sessionKey?.trim()) {
      return this.bookingControl.detail(clubId, query.sessionKey.trim(), {
        userId: user.sub,
        ownOnly: true,
        hideSpaAndSolarium: true,
      });
    }
    this.clubSync.ensureFreshToday(clubId);

    const me = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: {
        trainerReformers: true,
        groupPrograms: true,
        trainerStaff: true,
        trainerClub: true,
      },
    });
    const isReformer = Boolean(me?.trainerReformers);
    const isGp = Boolean(me?.groupPrograms);
    const hasPt = Boolean(me?.trainerStaff || me?.trainerClub);

    const items = await this.list(clubId, {
      ...query,
      kind: query.kind,
      performerId: user.sub,
      _own: true,
      // Admin / manager / SA control keeps SOLARIUM; trainers never see it.
      excludeKinds: ['SPA', 'SOLARIUM'],
    });

    // Defense in depth: kind + title (mistagged PT «Солярий»).
    const noSpa = items.filter(
      (item) => !isHiddenFromTrainerBookingControl(item),
    );

    if (!isReformer) return noSpa;

    return noSpa.filter((item) => {
      const hall = isReformerHallSession(item.roomTitle, item.title);
      if (hasPt) {
        // Own PT everywhere; GROUP all rooms if GP, else reformer hall only.
        if (item.kind === 'PT') return true;
        if (item.kind === 'GROUP') return isGp || hall;
        return false;
      }
      if (isGp) {
        return item.kind === 'GROUP' || hall;
      }
      return hall && (item.kind === 'GROUP' || item.kind === 'PT');
    });
  }

  @Post('trainer/booking-control/remark')
  @Roles(UserRole.TRAINER)
  openRemarkTrainer(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.openRemark(
      user,
      body.sessionKey ?? '',
      body.comment ?? '',
    );
  }

  @Post('trainer/booking-control/trainer-seen')
  @Roles(UserRole.TRAINER)
  trainerSeen(
    @CurrentUser() user: JwtPayload,
    @Body() body: {
      sessionKey?: string;
      seenClientIds?: string[];
      comment?: string;
    },
  ) {
    return this.bookingControl.saveTrainerSeen(
      user,
      body.sessionKey ?? '',
      body.seenClientIds ?? [],
      body.comment,
    );
  }

  @Post('trainer/booking-control/approve')
  @Roles(UserRole.TRAINER)
  approveTrainer(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.approveGroup(
      user,
      body.sessionKey ?? '',
      body.comment,
    );
  }

  @Post('trainer/booking-control/revise')
  @Roles(UserRole.TRAINER)
  reviseTrainer(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      sessionKey?: string;
      mode?: 'update' | 'rereview';
      comment?: string;
    },
  ) {
    return this.bookingControl.performerReviseSession(user, body.sessionKey ?? '', {
      mode: body.mode === 'rereview' ? 'rereview' : 'update',
      comment: body.comment,
    });
  }

  @Get('specialist/booking-control')
  @Roles(UserRole.SPECIALIST)
  listSpecialist(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListQuery,
  ) {
    if (query.sessionKey?.trim()) {
      return this.bookingControl.detail(
        requireClubId(user),
        query.sessionKey.trim(),
        { userId: user.sub, ownOnly: true },
      );
    }
    return this.list(requireClubId(user), {
      ...query,
      kind: 'SPA',
      performerId: user.sub,
      _own: true,
    });
  }

  @Post('specialist/booking-control/remark')
  @Roles(UserRole.SPECIALIST)
  openRemarkSpecialist(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.openRemark(
      user,
      body.sessionKey ?? '',
      body.comment ?? '',
    );
  }

  @Post('specialist/booking-control/spa-adopt-journal')
  @Roles(UserRole.SPECIALIST)
  adoptSpaJournalSpecialist(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; serviceId?: string; bookingId?: string },
  ) {
    return this.bookingControl.adoptSpaToJournal(
      user,
      body.sessionKey ?? '',
      { serviceId: body.serviceId, bookingId: body.bookingId, ownOnly: true },
    );
  }

  @Post('specialist/booking-control/spa-adopt-journal-bulk')
  @Roles(UserRole.SPECIALIST)
  bulkAdoptSpaJournalSpecialist(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKeys?: string[] },
  ) {
    return this.bookingControl.bulkAdoptSpaToJournal(
      user,
      body.sessionKeys ?? [],
      { ownOnly: true },
    );
  }

  @Post('specialist/booking-control/approve')
  @Roles(UserRole.SPECIALIST)
  approveSpecialist(
    @CurrentUser() user: JwtPayload,
    @Body() body: { sessionKey?: string; comment?: string },
  ) {
    return this.bookingControl.approveGroup(
      user,
      body.sessionKey ?? '',
      body.comment,
    );
  }

  @Post('specialist/booking-control/revise')
  @Roles(UserRole.SPECIALIST)
  reviseSpecialist(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      sessionKey?: string;
      mode?: 'update' | 'rereview';
      comment?: string;
    },
  ) {
    return this.bookingControl.performerReviseSession(user, body.sessionKey ?? '', {
      mode: body.mode === 'rereview' ? 'rereview' : 'update',
      comment: body.comment,
    });
  }

  @Get('trainer/manager-tasks')
  @Roles(UserRole.TRAINER)
  listTrainerManagerTasks(@CurrentUser() user: JwtPayload) {
    return this.managerTasks.listForAssignee(user);
  }

  @Post('trainer/manager-tasks/:id/done')
  @Roles(UserRole.TRAINER)
  doneTrainerManagerTask(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: { comment?: string },
  ) {
    return this.managerTasks.completeByAssignee(user, id, body.comment);
  }

  @Get('specialist/manager-tasks')
  @Roles(UserRole.SPECIALIST)
  listSpecialistManagerTasks(@CurrentUser() user: JwtPayload) {
    return this.managerTasks.listForAssignee(user);
  }

  @Post('specialist/manager-tasks/:id/done')
  @Roles(UserRole.SPECIALIST)
  doneSpecialistManagerTask(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: { comment?: string },
  ) {
    return this.managerTasks.completeByAssignee(user, id, body.comment);
  }

  private list(
    clubId: string,
    query: ListQuery & {
      _own?: boolean;
      excludeKinds?: Array<'SPA' | 'SOLARIUM' | 'GROUP' | 'PT'>;
    },
    opts?: { hidePersonalPt?: boolean },
  ) {
    const from =
      query.from?.trim() ||
      new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    const to =
      query.to?.trim() || new Date().toISOString().slice(0, 10);
    const kind = (query.kind?.toUpperCase() || 'ALL') as
      | 'ALL'
      | 'GROUP'
      | 'PT'
      | 'SPA'
      | 'SOLARIUM';
    const status = (query.status?.toUpperCase() || 'ALL') as
      | 'ALL'
      | 'SCHEDULED'
      | 'COMPLETED'
      | 'CANCELLED';
    const payment = (query.payment?.toUpperCase() || 'ALL') as
      | 'ALL'
      | 'PAID'
      | 'DEBT'
      | 'GIFT';
    const flagRaw = query.flag?.trim()?.toUpperCase();
    const flag =
      flagRaw === 'EXPIRING_PACKAGE' || flagRaw === 'LATE_ADD'
        ? flagRaw
        : undefined;
    const hallRaw = query.hall?.trim()?.toUpperCase();
    const hall = hallRaw === 'REFORMER' ? ('REFORMER' as const) : undefined;
    const reformerRaw = query.reformer?.trim()?.toLowerCase();
    const reformer =
      reformerRaw === 'personal' ? ('personal' as const) : undefined;
    return this.bookingControl.list(clubId, {
      from,
      to,
      kind,
      status,
      payment,
      payTag: query.payTag?.trim() || undefined,
      flag,
      hall,
      reformer,
      needsReview:
        query.needsReview === '1' || query.needsReview === 'true',
      performerId: query._own ? undefined : query.performerId,
      restrictPerformerId: query._own ? query.performerId : undefined,
      client: query.client?.trim() || undefined,
      clientId: query.clientId?.trim() || undefined,
      notIn1c: query.notIn1c === '1' || query.notIn1c === 'true',
      missingJournal:
        query.missingJournal === '1' || query.missingJournal === 'true',
      excludeKinds: query.excludeKinds,
      hidePersonalPt: opts?.hidePersonalPt,
    });
  }
}
