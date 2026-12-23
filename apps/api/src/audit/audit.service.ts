import { Injectable } from '@nestjs/common';
import { ActorType, Prisma } from '@prisma/client';
import { RequestMeta } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

export interface AuditEntry {
  event: string;
  actorUserId?: string | null;
  actorType?: ActorType;
  resourceType?: string;
  resourceId?: string;
  metadata?: Prisma.InputJsonValue;
}

export interface AdminActionEntry {
  actorUserId: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  justification?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
}

/**
 * Journal d'audit (§14.1) et journal d'administration (§9.4). Les deux tables sont en ajout seul
 * (trigger fasorent_append_only) : rien de ce qui est écrit ici ne peut être modifié ni supprimé.
 * Passer la transaction en cours pour que l'entrée soit écrite atomiquement avec l'action.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry, meta: RequestMeta = {}, db: Db = this.prisma): Promise<void> {
    await db.auditLog.create({
      data: {
        event: entry.event,
        actorType: entry.actorType ?? (entry.actorUserId ? ActorType.USER : ActorType.SYSTEM),
        actorUserId: entry.actorUserId ?? null,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        metadata: entry.metadata,
        ip: meta.ip,
        requestId: meta.requestId,
      },
    });
  }

  async adminAction(entry: AdminActionEntry, meta: RequestMeta = {}, db: Db = this.prisma): Promise<void> {
    await db.adminAction.create({
      data: { ...entry, ip: meta.ip, userAgent: meta.userAgent, requestId: meta.requestId },
    });
  }
}
