import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@fitgo/shared-types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { type WorkoutSheet } from '@fitgo/shared-types';
import type { JwtPayload } from '../auth/jwt.strategy';
import { requireClubId } from '../auth/require-club-id';
import { BookPersonalTrainingDto } from './dto/book-personal-training.dto';
import { SetWorkScheduleDto } from './dto/set-work-schedule.dto';
import { ApplySessionPlanDto } from './dto/apply-session-plan.dto';
import { UpdateSessionPlanDto } from './dto/update-session-plan.dto';
import { SetAvailabilityBlocksDto } from './dto/set-availability-blocks.dto';
import { PublishScheduleDto } from './dto/publish-schedule.dto';
import { AssignPersonalBookingDto } from './dto/assign-personal-booking.dto';
import { CreateAvailabilityHoldDto } from './dto/create-availability-hold.dto';
import { CreateBookingSeriesDto } from './dto/create-booking-series.dto';
import {
  CreateSplitSessionDto,
  UpdateSplitSessionDto,
} from './dto/create-split-session.dto';
import { UpdateTrainerBookingDto } from './dto/update-trainer-booking.dto';
import { PersonalTrainingService } from './personal-training.service';
import { SplitSessionService } from './split-session.service';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class PersonalTrainingController {
  constructor(
    private readonly personalTraining: PersonalTrainingService,
    private readonly splitSessions: SplitSessionService,
  ) {}

  @Get('trainer/work-schedule')
  @Roles(UserRole.TRAINER)
  getWorkSchedule(@CurrentUser() user: JwtPayload) {
    return this.personalTraining.getTrainerWorkSchedule(user);
  }

  @Put('trainer/work-schedule')
  @Roles(UserRole.TRAINER)
  setWorkSchedule(
    @CurrentUser() user: JwtPayload,
    @Body() dto: SetWorkScheduleDto,
  ) {
    return this.personalTraining.setTrainerWorkSchedule(user, dto.slots);
  }

  @Get('trainer/personal-bookings')
  @Roles(UserRole.TRAINER)
  getTrainerBookings(@CurrentUser() user: JwtPayload) {
    return this.personalTraining.getTrainerPersonalBookings(user);
  }

  @Get('trainer/calendar')
  @Roles(UserRole.TRAINER)
  getTrainerCalendar(
    @CurrentUser() user: JwtPayload,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.personalTraining.getTrainerCalendar(user, from, to);
  }

  @Get('trainer/availability-blocks')
  @Roles(UserRole.TRAINER)
  getAvailabilityBlocks(
    @CurrentUser() user: JwtPayload,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.personalTraining.getAvailabilityBlocks(user, from, to);
  }

  @Put('trainer/availability-blocks')
  @Roles(UserRole.TRAINER)
  setAvailabilityBlocks(
    @CurrentUser() user: JwtPayload,
    @Body() dto: SetAvailabilityBlocksDto,
  ) {
    return this.personalTraining.setAvailabilityBlocks(
      user,
      dto.periodStart,
      dto.periodEnd,
      dto.blocks,
    );
  }

  @Post('trainer/schedule/fill-from-template')
  @Roles(UserRole.TRAINER)
  fillFromTemplate(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PublishScheduleDto,
  ) {
    return this.personalTraining.fillFromTemplate(
      user,
      dto.periodStart,
      dto.periodEnd,
    );
  }

  @Post('trainer/schedule/publish')
  @Roles(UserRole.TRAINER)
  publishSchedule(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PublishScheduleDto,
  ) {
    return this.personalTraining.publishSchedule(
      user,
      dto.periodStart,
      dto.periodEnd,
      dto.blockIds,
    );
  }

  @Get('trainer/schedule/publish-summary')
  @Roles(UserRole.TRAINER)
  publishSummary(
    @CurrentUser() user: JwtPayload,
    @Query('periodStart') periodStart: string,
    @Query('periodEnd') periodEnd: string,
  ) {
    return this.personalTraining.getPublishSummary(
      user,
      periodStart,
      periodEnd,
    );
  }

  @Post('trainer/schedule/holds')
  @Roles(UserRole.TRAINER)
  createHold(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateAvailabilityHoldDto,
  ) {
    return this.personalTraining.createAvailabilityHold(user, dto);
  }

  @Delete('trainer/schedule/holds/:blockId')
  @Roles(UserRole.TRAINER)
  deleteHold(
    @CurrentUser() user: JwtPayload,
    @Param('blockId') blockId: string,
  ) {
    return this.personalTraining.deleteAvailabilityHold(user, blockId);
  }

  @Get('trainer/booking-series')
  @Roles(UserRole.TRAINER)
  listSeries(@CurrentUser() user: JwtPayload) {
    return this.personalTraining.listBookingSeries(user);
  }

  @Post('trainer/booking-series')
  @Roles(UserRole.TRAINER)
  createSeries(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateBookingSeriesDto,
  ) {
    return this.personalTraining.createBookingSeries(user, dto);
  }

  @Delete('trainer/booking-series/:seriesId')
  @Roles(UserRole.TRAINER)
  deactivateSeries(
    @CurrentUser() user: JwtPayload,
    @Param('seriesId') seriesId: string,
  ) {
    return this.personalTraining.deactivateBookingSeries(user, seriesId);
  }

  @Post('trainer/booking-series/generate')
  @Roles(UserRole.TRAINER)
  generateSeries(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PublishScheduleDto,
  ) {
    return this.personalTraining.generateSeriesForPeriod(
      user,
      new Date(dto.periodStart),
      new Date(dto.periodEnd),
    );
  }

  @Get('trainer/clients/:clientId/pt-basis')
  @Roles(UserRole.TRAINER)
  clientPtBasis(
    @CurrentUser() user: JwtPayload,
    @Param('clientId') clientId: string,
  ) {
    return this.personalTraining.getClientPtBasisOptions(user, clientId);
  }

  @Post('trainer/personal-bookings')
  @Roles(UserRole.TRAINER)
  assignPersonalBooking(
    @CurrentUser() user: JwtPayload,
    @Body() dto: AssignPersonalBookingDto,
  ) {
    return this.personalTraining.assignPersonalBooking(user, {
      clientId: dto.clientId,
      phone: dto.phone,
      firstName: dto.firstName,
      lastName: dto.lastName,
      clientExternalId: dto.clientExternalId,
      startAt: dto.startAt,
      isComplimentary: dto.isComplimentary ?? false,
      ptFlow: dto.ptFlow,
      payKind: dto.payKind,
      basisServiceName: dto.basisServiceName,
    });
  }

  @Post('trainer/split-sessions')
  @Roles(UserRole.TRAINER)
  createSplitSession(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateSplitSessionDto,
  ) {
    return this.splitSessions.create(user, dto);
  }

  @Patch('trainer/split-sessions/:sessionId')
  @Roles(UserRole.TRAINER)
  updateSplitSession(
    @CurrentUser() user: JwtPayload,
    @Param('sessionId') sessionId: string,
    @Body() dto: UpdateSplitSessionDto,
  ) {
    return this.splitSessions.update(user, sessionId, dto);
  }

  @Post('trainer/split-sessions/:sessionId/cancel')
  @Roles(UserRole.TRAINER)
  cancelSplitSession(
    @CurrentUser() user: JwtPayload,
    @Param('sessionId') sessionId: string,
  ) {
    return this.splitSessions.cancel(user, sessionId);
  }

  @Patch('trainer/personal-bookings/:bookingId')
  @Roles(UserRole.TRAINER)
  updateTrainerPersonalBooking(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
    @Body() dto: UpdateTrainerBookingDto,
  ) {
    return this.personalTraining.updateTrainerPersonalBooking(user, bookingId, {
      startAt: dto.startAt,
      clientId: dto.clientId,
      status: dto.status,
      action: dto.action,
      cancelReason: dto.cancelReason,
      debitPackage: dto.debitPackage,
      seriesScope: dto.seriesScope,
      bufferBeforeMin: dto.bufferBeforeMin,
      bufferAfterMin: dto.bufferAfterMin,
    });
  }

  @Delete('trainer/personal-bookings/:bookingId')
  @Roles(UserRole.TRAINER)
  deleteTrainerPersonalBooking(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
  ) {
    return this.personalTraining.deleteTrainerPersonalBooking(user, bookingId);
  }

  @Get('client/trainers')
  @Roles(UserRole.CLIENT)
  listTrainers(@CurrentUser() user: JwtPayload) {
    return this.personalTraining.listAvailableTrainers(requireClubId(user));
  }

  @Get('client/trainers/:trainerId/slots')
  @Roles(UserRole.CLIENT)
  getTrainerSlots(
    @CurrentUser() user: JwtPayload,
    @Param('trainerId') trainerId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.personalTraining.getTrainerAvailableSlots(
      requireClubId(user),
      trainerId,
      from,
      to,
    );
  }

  @Post('client/personal-bookings')
  @Roles(UserRole.CLIENT)
  bookPersonal(
    @CurrentUser() user: JwtPayload,
    @Body() dto: BookPersonalTrainingDto,
  ) {
    return this.personalTraining.bookPersonalSession(
      user,
      dto.trainerId,
      dto.startAt,
    );
  }

  @Get('client/personal-bookings')
  @Roles(UserRole.CLIENT)
  getClientPersonalBookings(@CurrentUser() user: JwtPayload) {
    return this.personalTraining.getClientPersonalBookings(user);
  }

  @Delete('client/personal-bookings/:bookingId')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  cancelPersonal(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
  ) {
    return this.personalTraining.cancelPersonalBooking(user, bookingId);
  }

  @Get('personal-bookings/goal-templates')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  getGoalTemplates() {
    return this.personalTraining.getGoalTemplates();
  }

  @Get('personal-bookings/:bookingId')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  getSessionDetail(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
  ) {
    return this.personalTraining.getSessionDetail(user, bookingId);
  }

  @Get('personal-bookings/:bookingId/previous-sheet')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  getPreviousSheet(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
  ) {
    return this.personalTraining.getPreviousWorkoutSheet(user, bookingId);
  }

  @Get('personal-bookings/:bookingId/circuit-history')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  getCircuitHistory(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
  ) {
    return this.personalTraining.getCircuitHistory(user, bookingId);
  }

  @Put('personal-bookings/:bookingId/plan')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  updateSessionPlan(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
    @Body() dto: UpdateSessionPlanDto,
  ) {
    return this.personalTraining.updateSessionPlan(
      user,
      bookingId,
      dto.goals,
      dto.workoutSheet as WorkoutSheet | undefined,
    );
  }

  @Get('personal-bookings/:bookingId/apply-targets')
  @Roles(UserRole.TRAINER)
  listApplyTargets(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
  ) {
    return this.personalTraining.listPlanApplyTargets(user, bookingId);
  }

  @Post('personal-bookings/:bookingId/apply-plan')
  @Roles(UserRole.TRAINER)
  applyPlan(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
    @Body() dto: ApplySessionPlanDto,
  ) {
    return this.personalTraining.applyPlanToBookings(
      user,
      bookingId,
      dto.targetBookingIds,
    );
  }

  @Post('personal-bookings/:bookingId/goals/:goalId/confirm')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  confirmSessionGoal(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
    @Param('goalId') goalId: string,
  ) {
    return this.personalTraining.confirmSessionGoal(user, bookingId, goalId);
  }

  @Post('personal-bookings/:bookingId/tasks/:taskId/confirm')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  confirmSessionTask(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.personalTraining.confirmSessionTask(user, bookingId, taskId);
  }

  @Post('personal-bookings/:bookingId/complete')
  @Roles(UserRole.CLIENT, UserRole.TRAINER)
  completeSession(
    @CurrentUser() user: JwtPayload,
    @Param('bookingId') bookingId: string,
  ) {
    return this.personalTraining.completeSession(user, bookingId);
  }
}
