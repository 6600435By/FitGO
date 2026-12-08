import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AvailabilityBlockKind,
  PersonalBookingStatus,
  SplitSessionStatus,
} from '@prisma/client';
import type { TrainerSplitMember } from '@fitgo/shared-types';
import type { JwtPayload } from '../auth/jwt.strategy';
import { requireClubId } from '../auth/require-club-id';
import { PrismaService } from '../prisma/prisma.service';
import { TrainerRosterService } from '../trainer/trainer-roster.service';
import type {
  CreateSplitSessionDto,
  SplitSessionMemberInputDto,
  UpdateSplitSessionDto,
} from './dto/create-split-session.dto';

const SESSION_DURATION_MIN = 60;

type SplitWithMembers = {
  id: string;
  startAt: Date;
  endAt: Date;
  status: SplitSessionStatus;
  members: Array<{
    clientId: string;
    client: { firstName: string; lastName: string };
  }>;
};

function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) {
  return aStart < bEnd && aEnd > bStart;
}

function occupiedRange(b: {
  startAt: Date;
  endAt: Date;
  bufferBeforeMin?: number | null;
  bufferAfterMin?: number | null;
}) {
  const before = (b.bufferBeforeMin ?? 0) * 60_000;
  const after = (b.bufferAfterMin ?? 0) * 60_000;
  return {
    start: new Date(b.startAt.getTime() - before),
    end: new Date(b.endAt.getTime() + after),
  };
}

@Injectable()
export class SplitSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly roster: TrainerRosterService,
  ) {}

  async create(user: JwtPayload, dto: CreateSplitSessionDto) {
    const start = new Date(dto.startAt);
    if (Number.isNaN(start.getTime())) {
      throw new BadRequestException('Некорректная дата');
    }
    const end = new Date(start.getTime() + SESSION_DURATION_MIN * 60_000);
    const clientIds = await this.resolveMembers(user, dto.members);

    await this.assertSlotFree(user.sub, start, end);

    const clubId = requireClubId(user);
    const session = await this.prisma.splitSession.create({
      data: {
        clubId,
        trainerId: user.sub,
        startAt: start,
        endAt: end,
        status: SplitSessionStatus.SCHEDULED,
        members: {
          create: clientIds.map((clientId) => ({ clientId })),
        },
      },
      include: {
        members: { include: { client: true } },
      },
    });

    return this.toDto(session);
  }

  async update(user: JwtPayload, sessionId: string, dto: UpdateSplitSessionDto) {
    const existing = await this.requireOwnScheduled(user.sub, sessionId);

    const start = dto.startAt ? new Date(dto.startAt) : existing.startAt;
    if (Number.isNaN(start.getTime())) {
      throw new BadRequestException('Некорректная дата');
    }
    const end = new Date(start.getTime() + SESSION_DURATION_MIN * 60_000);
    const moved =
      start.getTime() !== existing.startAt.getTime() ||
      end.getTime() !== existing.endAt.getTime();

    if (moved) {
      await this.assertSlotFree(user.sub, start, end, sessionId);
    }

    const clientIds = dto.members
      ? await this.resolveMembers(user, dto.members)
      : null;

    const session = await this.prisma.$transaction(async (tx) => {
      if (clientIds) {
        await tx.splitSessionMember.deleteMany({ where: { sessionId } });
        await tx.splitSessionMember.createMany({
          data: clientIds.map((clientId) => ({ sessionId, clientId })),
        });
      }
      return tx.splitSession.update({
        where: { id: sessionId },
        data: moved ? { startAt: start, endAt: end } : {},
        include: {
          members: { include: { client: true } },
        },
      });
    });

    return this.toDto(session);
  }

  async cancel(user: JwtPayload, sessionId: string) {
    await this.requireOwnScheduled(user.sub, sessionId);
    const session = await this.prisma.splitSession.update({
      where: { id: sessionId },
      data: { status: SplitSessionStatus.CANCELLED },
      include: {
        members: { include: { client: true } },
      },
    });
    return this.toDto(session);
  }

  private async assertSlotFree(
    trainerId: string,
    start: Date,
    end: Date,
    excludeSplitId?: string,
  ) {
    const bookings = await this.prisma.personalTrainingBooking.findMany({
      where: {
        trainerId,
        status: PersonalBookingStatus.CONFIRMED,
        startAt: { lt: end },
        endAt: { gt: start },
      },
    });
    for (const other of bookings) {
      const occ = occupiedRange(other);
      if (rangesOverlap(occ.start, occ.end, start, end)) {
        throw new ConflictException('Время пересекается с другой записью');
      }
    }

    const split = await this.prisma.splitSession.findFirst({
      where: {
        trainerId,
        status: SplitSessionStatus.SCHEDULED,
        id: excludeSplitId ? { not: excludeSplitId } : undefined,
        startAt: { lt: end },
        endAt: { gt: start },
      },
    });
    if (split) {
      throw new ConflictException('Время пересекается с другим сплитом');
    }

    const blocker = await this.prisma.trainerAvailabilityBlock.findFirst({
      where: {
        trainerId,
        kind: {
          in: [
            AvailabilityBlockKind.HOLD_CLIENT,
            AvailabilityBlockKind.PERSONAL_BLOCK,
          ],
        },
        startAt: { lt: end },
        endAt: { gt: start },
      },
    });
    if (blocker) {
      throw new ConflictException(
        blocker.kind === AvailabilityBlockKind.HOLD_CLIENT
          ? 'Время занято резервом'
          : 'Время занято блокировкой',
      );
    }
  }

  private async requireOwnScheduled(trainerId: string, sessionId: string) {
    const session = await this.prisma.splitSession.findFirst({
      where: { id: sessionId, trainerId },
      include: {
        members: { include: { client: true } },
      },
    });
    if (!session) {
      throw new NotFoundException('Сплит не найден');
    }
    if (session.status === SplitSessionStatus.CANCELLED) {
      throw new BadRequestException('Сплит уже отменён');
    }
    return session;
  }

  private async resolveMembers(
    user: JwtPayload,
    members: SplitSessionMemberInputDto[],
  ): Promise<string[]> {
    if (members.length < 1 || members.length > 2) {
      throw new BadRequestException('В сплите от 1 до 2 клиентов');
    }
    const ids: string[] = [];
    for (const m of members) {
      const clientId = await this.roster.resolveClientForAssign(
        user.sub,
        user,
        {
          clientId: m.clientId,
          phone: m.phone,
          firstName: m.firstName,
          lastName: m.lastName,
          clientExternalId: m.clientExternalId,
        },
      );
      if (ids.includes(clientId)) {
        throw new BadRequestException('Один клиент нельзя добавить дважды');
      }
      ids.push(clientId);
    }
    return ids;
  }

  private memberViews(session: SplitWithMembers): TrainerSplitMember[] {
    return session.members.map((m) => ({
      clientId: m.clientId,
      clientName: `${m.client.firstName} ${m.client.lastName}`.trim(),
    }));
  }

  private toDto(session: SplitWithMembers) {
    return {
      id: session.id,
      startAt: session.startAt.toISOString(),
      endAt: session.endAt.toISOString(),
      status: session.status,
      members: this.memberViews(session),
    };
  }
}
