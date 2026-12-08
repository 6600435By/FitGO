import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  ClubCrmLinkStatus,
  PersonalBookingStatus,
  PtClientIssue,
  TrainerClientLinkStatus,
  TrainerClientSource,
  TrustBand,
} from '@prisma/client';
import type { PtExternalIdConflict } from '@fitgo/shared-types';
import type { JwtPayload } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { ClientPhoneLookupService } from './client-phone-lookup.service';
import { isCompleteBelarusMobile, normalizePhone } from './phone.util';

type CardUser = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  phoneNormalized: string | null;
  externalId: string | null;
};

function cardName(u: { firstName: string; lastName: string }) {
  return `${u.lastName} ${u.firstName}`.trim();
}

@Injectable()
export class PtClientCardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly phoneLookup: ClientPhoneLookupService,
  ) {}

  /** True when no other FitGO user already stores this 1C card. */
  async canWriteExternalId(
    externalId: string,
    targetUserId: string,
  ): Promise<boolean> {
    const id = externalId.trim();
    if (!id) return false;
    const taken = await this.prisma.user.findFirst({
      where: { externalId: id, id: { not: targetUserId } },
      select: { id: true },
    });
    return !taken;
  }

  /**
   * Two FitGO cards already share one 1C id, or the phone's 1C card
   * belongs to someone else. Does not write and does not merge.
   */
  async conflictForClient(input: {
    clubId: string;
    client: CardUser;
  }): Promise<PtExternalIdConflict | undefined> {
    if (input.client.externalId?.trim()) {
      return this.conflictAmongOwners(
        input.client.externalId.trim(),
        input.client,
      );
    }
    const phone = input.client.phoneNormalized || input.client.phone;
    if (!phone || !isCompleteBelarusMobile(phone)) return undefined;
    let found: {
      externalId?: string;
      firstName?: string;
      lastName?: string;
    };
    try {
      found = await this.phoneLookup.lookupByPhoneInClub(
        input.clubId,
        phone,
        {
          allowUserExternalIdWrite: false,
          allowUserFioWrite: false,
        },
      );
    } catch {
      return undefined;
    }
    if (!found.externalId?.trim()) return undefined;
    const owners = await this.owners(found.externalId);
    const others = owners.filter((u) => u.id !== input.client.id);
    if (others.length === 0) return undefined;
    const oneCName = [found.lastName, found.firstName]
      .map((s) => s?.trim())
      .filter(Boolean)
      .join(' ');
    return {
      externalId: found.externalId,
      oneCName: oneCName || undefined,
      message: oneCName
        ? `Карточка 1С «${oneCName}» уже есть у другого клиента. Выберите, куда перенести эту запись. Вторую карточку с тем же кодом не создаём.`
        : 'Карточка 1С уже есть у другого клиента. Выберите, куда перенести эту запись.',
      cards: [this.toCard(input.client, input.client.id, found.externalId), ...others.map((u) => this.toCard(u, input.client.id, found.externalId!))],
    };
  }

  /**
   * Move one booking onto the admin-chosen FitGO card.
   * Other people who share the 1C id stay as they are.
   */
  async moveBooking(input: {
    bookingId: string;
    trainerId: string;
    toClientId: string;
  }) {
    const booking = await this.prisma.personalTrainingBooking.findFirst({
      where: { id: input.bookingId, trainerId: input.trainerId },
      select: { id: true, clientId: true, isLateAdd: true },
    });
    if (!booking) throw new NotFoundException('Запись не найдена');
    if (booking.clientId === input.toClientId) return;

    const fromId = booking.clientId;
    await this.prisma.personalTrainingBooking.update({
      where: { id: booking.id },
      data: { clientId: input.toClientId },
    });
    await this.ensureTrainerLink(input.trainerId, input.toClientId);

    const target = await this.prisma.user.findFirst({
      where: { id: input.toClientId },
      include: {
        clubMemberships: { take: 1 },
      },
    });
    if (target) {
      const issue = this.detectClientIssue(target);
      await this.prisma.personalTrainingBooking.update({
        where: { id: booking.id },
        data: {
          clientIssue: issue,
          clientIssueEscalated: false,
          trustBand:
            issue === PtClientIssue.NONE ? TrustBand.GREEN : TrustBand.AMBER,
          ...(issue === PtClientIssue.NONE
            ? { reviewFlag: booking.isLateAdd }
            : {}),
        },
      });
    }

    await this.deleteEmptyShadow(fromId, input.toClientId);
  }

  /**
   * Attach phone to the booking client. Same phone merges.
   * externalId is written only when no other FitGO user already has it.
   */
  async attachPhone(input: {
    actor: JwtPayload;
    clubId: string;
    bookingId: string;
    trainerId: string;
    shadowClientId: string;
    phone: string;
    requireOneC: boolean;
    isLateAdd: boolean;
  }) {
    if (!isCompleteBelarusMobile(input.phone)) {
      throw new BadRequestException('Некорректный номер телефона');
    }
    const phoneNormalized = normalizePhone(input.phone);
    if (phoneNormalized.length < 12 || !phoneNormalized.startsWith('375')) {
      throw new BadRequestException('Некорректный номер телефона');
    }

    const found = await this.phoneLookup.lookupByPhone(
      input.actor,
      input.phone,
      {
        allowUserExternalIdWrite: false,
        allowUserFioWrite: false,
      },
    );
    if (input.requireOneC && !found.externalId) {
      throw new BadRequestException('В 1С такого номера нет');
    }

    const shadow = await this.prisma.user.findUnique({
      where: { id: input.shadowClientId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        externalId: true,
        accountStatus: true,
      },
    });
    if (!shadow) throw new NotFoundException('Клиент не найден');

    let targetId =
      found.clientId && found.clientId !== shadow.id
        ? found.clientId
        : (
            await this.prisma.user.findFirst({
              where: { phoneNormalized },
              select: { id: true },
            })
          )?.id;

    const allowExt = found.externalId
      ? await this.canWriteExternalId(
          found.externalId,
          targetId && targetId !== shadow.id ? targetId : shadow.id,
        )
      : false;

    if (targetId && targetId !== shadow.id) {
      await this.mergeShadowClientInto({
        fromId: shadow.id,
        toId: targetId,
        trainerId: input.trainerId,
      });
    } else {
      targetId = shadow.id;
      const sameLast = this.lastNamesMatch(shadow.lastName, found.lastName);
      await this.prisma.user.update({
        where: { id: targetId },
        data: {
          phone: input.phone.trim().startsWith('+')
            ? `+${phoneNormalized}`
            : phoneNormalized,
          phoneNormalized,
          ...(allowExt && found.externalId && !shadow.externalId
            ? { externalId: found.externalId }
            : {}),
          ...(sameLast && found.firstName
            ? { firstName: found.firstName.trim() }
            : {}),
          ...(sameLast && found.lastName
            ? { lastName: found.lastName.trim() }
            : {}),
        },
      });
    }

    if (found.externalId && allowExt) {
      const target = await this.prisma.user.findUnique({
        where: { id: targetId },
        select: { externalId: true, lastName: true },
      });
      if (target && !target.externalId) {
        const stillFree = await this.canWriteExternalId(
          found.externalId,
          targetId!,
        );
        if (stillFree) {
          await this.prisma.user.update({
            where: { id: targetId },
            data: { externalId: found.externalId },
          });
        }
      }
      const sameLast = this.lastNamesMatch(target?.lastName, found.lastName);
      if (sameLast && (found.firstName || found.lastName)) {
        await this.prisma.user.update({
          where: { id: targetId },
          data: {
            ...(found.firstName ? { firstName: found.firstName.trim() } : {}),
            ...(found.lastName ? { lastName: found.lastName.trim() } : {}),
          },
        });
      }
    }

    await this.ensureTrainerLink(input.trainerId, targetId!);

    const fresh = await this.prisma.user.findFirst({
      where: { id: targetId },
      include: {
        clubMemberships: { where: { clubId: input.clubId }, take: 1 },
      },
    });
    const issue = this.detectClientIssue(fresh!);
    await this.prisma.personalTrainingBooking.updateMany({
      where: {
        trainerId: input.trainerId,
        clientId: targetId!,
        status: { not: PersonalBookingStatus.CANCELLED },
        OR: [
          { clientIssue: { not: PtClientIssue.NONE } },
          { id: input.bookingId },
        ],
      },
      data: {
        clientIssue: issue,
        clientIssueEscalated: false,
        ...(issue === PtClientIssue.NONE
          ? {
              trustBand: TrustBand.GREEN,
              reviewFlag: input.isLateAdd,
            }
          : { trustBand: TrustBand.AMBER }),
      },
    });
  }

  private async conflictAmongOwners(
    externalId: string,
    current: CardUser,
  ): Promise<PtExternalIdConflict | undefined> {
    const owners = await this.owners(externalId);
    if (owners.length < 2) return undefined;
    return {
      externalId,
      message:
        'Эта карточка 1С уже есть у нескольких людей в FitGO. Выберите, чья это запись. Карточки сами не склеиваются.',
      cards: owners.map((u) => this.toCard(u, current.id, externalId)),
    };
  }

  private async owners(externalId: string): Promise<CardUser[]> {
    const id = externalId.trim();
    if (!id) return [];
    return this.prisma.user.findMany({
      where: { externalId: id },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        phoneNormalized: true,
        externalId: true,
      },
      take: 8,
      orderBy: { createdAt: 'asc' },
    });
  }

  private toCard(
    u: CardUser,
    currentId: string,
    externalId: string,
  ): PtExternalIdConflict['cards'][number] {
    return {
      userId: u.id,
      name: cardName(u) || 'Без имени',
      phone: u.phone ?? undefined,
      current: u.id === currentId,
      ownsExternalId: u.externalId === externalId,
    };
  }

  private lastNamesMatch(
    a?: string | null,
    b?: string | null,
  ): boolean {
    const left = a?.trim().toLowerCase().replace(/ё/g, 'е') ?? '';
    const right = b?.trim().toLowerCase().replace(/ё/g, 'е') ?? '';
    if (!left || !right) return true;
    return left === right;
  }

  private detectClientIssue(client: {
    externalId?: string | null;
    phoneNormalized?: string | null;
    clubMemberships?: Array<{
      crmStatus?: string | null;
      externalId?: string | null;
    }>;
  }): PtClientIssue {
    if (!client.phoneNormalized) return PtClientIssue.NO_PHONE;
    const m = client.clubMemberships?.[0];
    const ext = client.externalId ?? m?.externalId;
    if (!ext) return PtClientIssue.CRM_UNMATCHED;
    if (m?.crmStatus === ClubCrmLinkStatus.PENDING_CRM) {
      return PtClientIssue.CRM_UNMATCHED;
    }
    return PtClientIssue.NONE;
  }

  private async ensureTrainerLink(trainerId: string, clientId: string) {
    await this.prisma.trainerClientLink.upsert({
      where: { trainerId_clientId: { trainerId, clientId } },
      create: {
        trainerId,
        clientId,
        status: TrainerClientLinkStatus.CONFIRMED,
        source: TrainerClientSource.MANUAL,
        confirmedAt: new Date(),
        clientAcceptedAt: new Date(),
      },
      update: { status: TrainerClientLinkStatus.CONFIRMED },
    });
  }

  /** Move trainer-scoped client refs from shadow → existing phone card; delete empty SHADOW. */
  private async mergeShadowClientInto(input: {
    fromId: string;
    toId: string;
    trainerId: string;
  }) {
    const { fromId, toId, trainerId } = input;
    if (fromId === toId) return;

    const oldLink = await this.prisma.trainerClientLink.findUnique({
      where: { trainerId_clientId: { trainerId, clientId: fromId } },
    });
    await this.ensureTrainerLink(trainerId, toId);
    if (oldLink?.notes) {
      await this.prisma.trainerClientLink.update({
        where: { trainerId_clientId: { trainerId, clientId: toId } },
        data: { notes: oldLink.notes },
      });
    }
    await this.prisma.trainerClientLink
      .delete({
        where: { trainerId_clientId: { trainerId, clientId: fromId } },
      })
      .catch(() => undefined);

    await this.prisma.personalTrainingBooking.updateMany({
      where: { trainerId, clientId: fromId },
      data: { clientId: toId },
    });
    await this.prisma.personalBookingSeries.updateMany({
      where: { trainerId, clientId: fromId },
      data: { clientId: toId },
    });
    await this.prisma.trainerNote.updateMany({
      where: { trainerId, clientId: fromId },
      data: { clientId: toId },
    });
    await this.prisma.clientGoal.updateMany({
      where: { trainerId, clientId: fromId },
      data: { clientId: toId },
    });
    await this.prisma.clientMeasurement.updateMany({
      where: { trainerId, clientId: fromId },
      data: { clientId: toId },
    });

    const balFrom = await this.prisma.trainerClientBalance.findUnique({
      where: { trainerId_clientId: { trainerId, clientId: fromId } },
    });
    if (balFrom) {
      const balTo = await this.prisma.trainerClientBalance.findUnique({
        where: { trainerId_clientId: { trainerId, clientId: toId } },
      });
      if (!balTo) {
        await this.prisma.trainerClientBalance.update({
          where: { id: balFrom.id },
          data: { clientId: toId },
        });
      } else {
        await this.prisma.trainerClientBalance.update({
          where: { id: balTo.id },
          data: {
            debtMinor: (balTo.debtMinor ?? 0) + (balFrom.debtMinor ?? 0),
            ...(balTo.sessionPriceMinor == null &&
            balFrom.sessionPriceMinor != null
              ? { sessionPriceMinor: balFrom.sessionPriceMinor }
              : {}),
          },
        });
        await this.prisma.trainerClientBalance
          .delete({ where: { id: balFrom.id } })
          .catch(() => undefined);
      }
    }

    const splitMembers = await this.prisma.splitSessionMember.findMany({
      where: { clientId: fromId, session: { trainerId } },
      select: { id: true, sessionId: true },
    });
    for (const m of splitMembers) {
      const clash = await this.prisma.splitSessionMember.findUnique({
        where: {
          sessionId_clientId: { sessionId: m.sessionId, clientId: toId },
        },
      });
      if (clash) {
        await this.prisma.splitSessionMember.delete({ where: { id: m.id } });
      } else {
        await this.prisma.splitSessionMember.update({
          where: { id: m.id },
          data: { clientId: toId },
        });
      }
    }

    await this.deleteEmptyShadow(fromId, toId);
  }

  /** Drop a phoneless shadow after its last booking moved. Keep a real client. */
  private async deleteEmptyShadow(fromId: string, toId: string) {
    const fromUser = await this.prisma.user.findUnique({
      where: { id: fromId },
      select: {
        accountStatus: true,
        phone: true,
        phoneNormalized: true,
      },
    });
    if (fromUser?.accountStatus !== AccountStatus.SHADOW) return;
    const stillBooked =
      (await this.prisma.personalTrainingBooking.count({
        where: { clientId: fromId },
      })) +
      (await this.prisma.personalBookingSeries.count({
        where: { clientId: fromId },
      })) +
      (await this.prisma.splitSessionMember.count({
        where: { clientId: fromId },
      }));
    if (stillBooked > 0) return;
    await this.prisma.trainerClientLink
      .deleteMany({ where: { clientId: fromId } })
      .catch(() => undefined);
    if (fromUser.phoneNormalized) {
      const target = await this.prisma.user.findUnique({
        where: { id: toId },
        select: { phoneNormalized: true },
      });
      if (target && !target.phoneNormalized) {
        const phone = fromUser.phone;
        const phoneNormalized = fromUser.phoneNormalized;
        try {
          await this.prisma.user.update({
            where: { id: fromId },
            data: { phone: null, phoneNormalized: null },
          });
          await this.prisma.user.update({
            where: { id: toId },
            data: { phone, phoneNormalized },
          });
        } catch {
          await this.prisma.user
            .update({
              where: { id: fromId },
              data: { phone, phoneNormalized },
            })
            .catch(() => undefined);
          return;
        }
      }
    }
    await this.prisma.user
      .delete({ where: { id: fromId } })
      .catch(() => undefined);
  }
}
