import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FitgoAnalyticsHttpProvider } from '@fitgo/1c-adapter';
import { PrismaService } from '../prisma/prisma.service';
import {
  addMoscowDays,
  moscowDayKey,
  parseClubWallClock,
} from './moscow-time';

const RESOURCE_KEY = 'client_registrations';
/** First backfill: cover sales-cache horizon (~13 months). */
const BACKFILL_DAYS = 400;
/** Nightly overlap for cards dated back a few days. */
const NIGHTLY_LOOKBACK_DAYS = 14;

@Injectable()
export class ClientRegistrationsSyncService {
  private readonly logger = new Logger(ClientRegistrationsSyncService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private provider(): FitgoAnalyticsHttpProvider | null {
    const baseUrl = this.config.get<string>('FORMA_ANALYTICS_URL')?.trim();
    const apiKey = this.config.get<string>('FORMA_API_KEY')?.trim() ?? '';
    const basicAuth =
      this.config.get<string>('FORMA_BASIC_AUTH')?.trim() ?? '';
    if (!baseUrl || !apiKey) return null;
    return new FitgoAnalyticsHttpProvider({ baseUrl, apiKey, basicAuth });
  }

  /** Last 14 days — nightly / LIGHT. */
  operationalWindow(now = new Date()): { from: string; to: string } {
    const to = moscowDayKey(now);
    return { from: addMoscowDays(to, -NIGHTLY_LOOKBACK_DAYS), to };
  }

  /** ~13 months — FULL / first backfill. */
  backfillWindow(now = new Date()): { from: string; to: string } {
    const to = moscowDayKey(now);
    return { from: addMoscowDays(to, -BACKFILL_DAYS), to };
  }

  async syncClub(
    clubId: string,
    opts?: { from?: string; to?: string; forceBackfill?: boolean },
  ): Promise<{
    from: string;
    to: string;
    upserted: number;
    endpointMissing: boolean;
  }> {
    if (this.running.has(clubId)) {
      return {
        from: opts?.from ?? '',
        to: opts?.to ?? '',
        upserted: 0,
        endpointMissing: false,
      };
    }
    this.running.add(clubId);
    try {
      const win =
        opts?.from && opts?.to
          ? { from: opts.from, to: opts.to }
          : opts?.forceBackfill
            ? this.backfillWindow()
            : this.operationalWindow();
      return await this.syncRange(clubId, win.from, win.to);
    } finally {
      this.running.delete(clubId);
    }
  }

  async syncRange(
    clubId: string,
    from: string,
    to: string,
  ): Promise<{
    from: string;
    to: string;
    upserted: number;
    endpointMissing: boolean;
  }> {
    await this.prisma.salesSyncState.upsert({
      where: { clubId_resourceKey: { clubId, resourceKey: RESOURCE_KEY } },
      create: {
        clubId,
        resourceKey: RESOURCE_KEY,
        lastStatus: 'running',
        lastRunAt: new Date(),
      },
      update: {
        lastStatus: 'running',
        lastRunAt: new Date(),
        lastError: null,
      },
    });

    const provider = this.provider();
    if (!provider?.getRegisteredClients) {
      await this.mark(
        clubId,
        'skipped',
        'Analytics URL / getRegisteredClients unavailable',
      );
      return { from, to, upserted: 0, endpointMissing: true };
    }

    try {
      // Do NOT pass Club.externalId as clubUnitId — that is Forma schedule id,
      // not Справочник.СтруктурныеЕдиницы UUID. One FitGO club = this 1C DB.
      const windows = eachMonthWindow(from, to);
      let upserted = 0;
      let withoutUnit = 0;
      let sawPayload = false;

      for (const win of windows) {
        const page = await provider.getRegisteredClients({
          from: win.from,
          to: win.to,
        });
        if (!page) {
          if (!sawPayload && win === windows[0]) {
            await this.mark(
              clubId,
              'skipped',
              'GET /v1/clients/registered not published (1C)',
            );
            return { from, to, upserted: 0, endpointMissing: true };
          }
          continue;
        }
        sawPayload = true;
        withoutUnit += Number(page.withoutUnit) || 0;

        for (const item of page.items) {
          const externalId = item.externalId?.trim();
          if (!externalId) continue;
          const registeredAt = parseClubWallClock(item.registeredAt);
          if (!registeredAt) continue;

          const name = [item.lastName, item.firstName]
            .map((s) => s?.trim())
            .filter(Boolean)
            .join(' ');
          const itemUnit = item.clubUnitId?.trim() || null;

          await this.prisma.clubClientRegistration.upsert({
            where: {
              clubId_clientExternalId: {
                clubId,
                clientExternalId: externalId,
              },
            },
            create: {
              clubId,
              clientExternalId: externalId,
              registeredAt,
              clientName: name || null,
              phone: normalizePhone(item.phone),
              clubUnitId: itemUnit,
              source: item.source?.trim() || null,
              channel: item.channel?.trim() || null,
              authorExternalId: item.authorExternalId?.trim() || null,
              authorName: item.authorName?.trim() || null,
              syncedAt: new Date(),
            },
            update: {
              registeredAt,
              clientName: name || null,
              phone: normalizePhone(item.phone),
              clubUnitId: itemUnit,
              source: item.source?.trim() || null,
              channel: item.channel?.trim() || null,
              authorExternalId: item.authorExternalId?.trim() || null,
              authorName: item.authorName?.trim() || null,
              syncedAt: new Date(),
            },
          });
          upserted += 1;
        }
      }

      await this.mark(clubId, 'ok', null, { withoutUnit });
      this.logger.log(
        `Client registrations ${clubId}: upserted=${upserted} withoutUnit=${withoutUnit} ${from}..${to}`,
      );
      return { from, to, upserted, endpointMissing: false };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.mark(clubId, 'error', msg);
      this.logger.warn(`Client registrations ${clubId}: ${msg}`);
      return { from, to, upserted: 0, endpointMissing: false };
    }
  }

  private async mark(
    clubId: string,
    status: string,
    error: string | null,
    meta?: { withoutUnit?: number },
  ) {
    await this.prisma.salesSyncState.update({
      where: { clubId_resourceKey: { clubId, resourceKey: RESOURCE_KEY } },
      data: {
        lastStatus: status,
        lastError: error,
        lastSuccessAt: status === 'ok' ? new Date() : undefined,
        cursor:
          meta?.withoutUnit != null
            ? JSON.stringify({ withoutUnit: meta.withoutUnit })
            : undefined,
      },
    });
  }
}

function normalizePhone(raw: string | undefined | null): string | null {
  if (!raw?.trim()) return null;
  const digits = raw.replace(/\D+/g, '');
  return digits.length >= 7 ? digits : raw.trim();
}

function eachMonthWindow(
  from: string,
  to: string,
): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  const end = new Date(`${to}T00:00:00.000Z`);
  let cur = new Date(`${from}T00:00:00.000Z`);
  if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime())) return out;
  while (cur <= end) {
    const winFrom = cur.toISOString().slice(0, 10);
    const monthEnd = new Date(
      Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 0),
    );
    const winToDate = monthEnd < end ? monthEnd : end;
    const winTo = winToDate.toISOString().slice(0, 10);
    out.push({ from: winFrom, to: winTo });
    cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1));
  }
  return out;
}
