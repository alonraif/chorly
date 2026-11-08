import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { notificationText, type MashovLinks, type MashovSettings } from '@chorly/shared';
import { MashovClient, MashovLoginFailed, MashovMfaRequired } from '@chorly/shared/dist/mashov';
import { syncMashovHomework } from '@chorly/shared/dist/mashov-sync';
import { decryptStoredSecret, encryptSecret, hasSecretKey, SecretUnreadable } from '@chorly/shared/dist/secret-box';
import { PrismaService } from '../prisma.service';
import { PushService } from '../push/push.service';

const TZ = process.env.TIMEZONE || 'Asia/Jerusalem';

@Injectable()
export class MashovService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  private requireKey() {
    if (!hasSecretKey()) throw new ServiceUnavailableException('INTEGRATIONS_ENC_KEY is not set on the server');
  }

  // Everything but the password and the Mashov session.
  async get(tenantId: string) {
    const [integration, links] = await Promise.all([
      this.prisma.mashovIntegration.findUnique({ where: { tenantId } }),
      this.prisma.mashovStudentLink.findMany({ where: { tenantId }, orderBy: { displayName: 'asc' } }),
    ]);
    return {
      keyConfigured: hasSecretKey(),
      configured: !!integration,
      settings: integration
        ? {
            semel: integration.semel,
            year: integration.year,
            username: integration.username,
            enabled: integration.enabled,
            dueTime: integration.dueTime,
            hasReward: integration.hasReward,
            rewardAmount: integration.rewardAmount?.toString() ?? null,
          }
        : null,
      status: integration
        ? {
            lastRunAt: integration.lastRunAt,
            lastStatus: integration.lastStatus,
            lastError: integration.lastError,
            lastImported: integration.lastImported,
          }
        : null,
      links: links.map((l) => ({ userId: l.userId, studentGuid: l.studentGuid, displayName: l.displayName })),
    };
  }

  async save(tenantId: string, data: MashovSettings) {
    this.requireKey();
    const existing = await this.prisma.mashovIntegration.findUnique({ where: { tenantId } });
    if (!existing && !data.password) throw new BadRequestException('Password is required');
    const loginChanged =
      !existing || !!data.password || existing.semel !== data.semel || existing.year !== data.year || existing.username !== data.username;
    const fields = {
      semel: data.semel,
      year: data.year,
      username: data.username,
      enabled: data.enabled,
      dueTime: data.dueTime,
      hasReward: data.hasReward,
      rewardAmount: data.hasReward && data.rewardAmount ? new Prisma.Decimal(data.rewardAmount) : null,
      // A different login can't reuse the old Mashov session.
      ...(loginChanged ? { sessionEnc: null, lastStatus: null, lastError: null } : {}),
      ...(data.password ? { passwordEnc: encryptSecret(data.password) } : {}),
    };
    if (existing) {
      await this.prisma.mashovIntegration.update({ where: { tenantId }, data: fields });
    } else {
      await this.prisma.mashovIntegration.create({ data: { tenantId, ...fields, passwordEnc: encryptSecret(data.password!) } });
    }
    return this.get(tenantId);
  }

  // Logs in with the saved login and lists the students the account sees, so the parent can link them.
  async test(tenantId: string) {
    this.requireKey();
    const integration = await this.prisma.mashovIntegration.findUnique({ where: { tenantId } });
    if (!integration) throw new NotFoundException('Mashov is not set up');
    try {
      const client = new MashovClient({
        semel: integration.semel,
        year: integration.year,
        username: integration.username,
        password: decryptStoredSecret(integration.passwordEnc),
      });
      const students = await client.login();
      await this.prisma.mashovIntegration.update({
        where: { tenantId },
        data: { sessionEnc: encryptSecret(JSON.stringify(client.session())), lastStatus: 'ok', lastError: null },
      });
      return { ok: true as const, students };
    } catch (err: any) {
      const status =
        err instanceof MashovMfaRequired ? 'mfa_required' : err instanceof MashovLoginFailed || err instanceof SecretUnreadable ? 'login_failed' : 'error';
      const message = String(err?.message || err).slice(0, 500);
      await this.prisma.mashovIntegration.update({ where: { tenantId }, data: { lastStatus: status, lastError: message, sessionEnc: null } });
      return { ok: false as const, status, error: message };
    }
  }

  async saveLinks(tenantId: string, data: MashovLinks) {
    const userIds = [...new Set(data.links.map((l) => l.userId))];
    const kids = await this.prisma.user.count({ where: { tenantId, id: { in: userIds }, role: 'child' } });
    if (kids !== userIds.length) throw new BadRequestException('Students can only be linked to children in this family');
    const guids = new Set(data.links.map((l) => l.studentGuid));
    if (guids.size !== data.links.length) throw new BadRequestException('Each student can be linked once');
    await this.prisma.$transaction([
      this.prisma.mashovStudentLink.deleteMany({ where: { tenantId } }),
      this.prisma.mashovStudentLink.createMany({
        data: data.links.map((l) => ({ tenantId, userId: l.userId, studentGuid: l.studentGuid, displayName: l.displayName ?? '' })),
      }),
    ]);
    return this.get(tenantId);
  }

  async runNow(tenantId: string) {
    this.requireKey();
    const result = await syncMashovHomework(this.prisma, tenantId, { zone: TZ });
    if (!result) throw new NotFoundException('Mashov is not set up');
    const byKid = new Map<string, string[]>();
    for (const hw of result.imported) byKid.set(hw.userId, [...(byKid.get(hw.userId) ?? []), hw.title]);
    for (const [userId, titles] of byKid) {
      await this.push.sendToUsers([userId], 'choreChanges', (locale) => ({ ...notificationText.homeworkAdded(locale, titles), url: '/child' }));
    }
    return { status: result.status, imported: result.imported.length, updated: result.updated, error: result.error ?? null };
  }

  // Homework chores already imported stay; only the login and the links go.
  async remove(tenantId: string) {
    await this.prisma.$transaction([
      this.prisma.mashovStudentLink.deleteMany({ where: { tenantId } }),
      this.prisma.mashovIntegration.deleteMany({ where: { tenantId } }),
    ]);
    return { ok: true };
  }
}
