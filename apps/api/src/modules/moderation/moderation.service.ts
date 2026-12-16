import { Prisma, type ReportReason, type ReportTarget, type Role } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../utils/http-error.js";
import { recordContribution } from "../community/community.service.js";
import { notify } from "../gamification/gamification.service.js";

/**
 * Denúncia e moderação (D-037; plano de gamificação, Fase 2). Denúncias de 3 pessoas
 * diferentes ocultam o conteúdo até a revisão; MANAGER/ADMIN decidem na fila do app.
 */

/** Denúncias abertas de pessoas diferentes que ocultam o conteúdo até a revisão. */
export const AUTO_HIDE_REPORTS = 3;

export const STAFF_ROLES: readonly Role[] = ["MANAGER", "ADMIN"];
export const isStaff = (role: Role | null | undefined) => Boolean(role && STAFF_ROLES.includes(role));

const NOT_FOUND = "Conteúdo não encontrado.";

/** Dono do conteúdo denunciado (ocorrência ou comentário visível). */
async function targetOwner(targetType: ReportTarget, targetId: string) {
  if (targetType === "OCCURRENCE") {
    const o = await prisma.occurrence.findFirst({ where: { id: targetId, deletedAt: null }, select: { userId: true } });
    if (!o) throw new HttpError(404, NOT_FOUND);
    return o.userId;
  }
  const c = await prisma.comment.findFirst({
    where: { id: targetId, deletedAt: null, occurrence: { deletedAt: null } },
    select: { userId: true },
  });
  if (!c) throw new HttpError(404, NOT_FOUND);
  return c.userId;
}

async function openReporters(tx: Prisma.TransactionClient, targetType: ReportTarget, targetId: string) {
  const rows = await tx.contentReport.findMany({
    where: { targetType, targetId, status: "OPEN" },
    distinct: ["reporterId"],
    select: { reporterId: true },
  });
  return rows.length;
}

async function setHidden(
  tx: Prisma.TransactionClient,
  targetType: ReportTarget,
  targetId: string,
  data: { hiddenAt: Date | null; hiddenReason: "REPORTS" | "MODERATOR" | null },
) {
  if (targetType === "OCCURRENCE") await tx.occurrence.update({ where: { id: targetId }, data });
  else await tx.comment.update({ where: { id: targetId }, data });
}

/**
 * Denuncia um conteúdo. Não vale para o próprio conteúdo; uma vez por pessoa. Com 3 denúncias
 * abertas de pessoas diferentes, o conteúdo fica oculto até a revisão.
 */
export async function createReport(
  reporterId: string,
  input: { targetType: ReportTarget; targetId: string; reason: ReportReason; note?: string },
) {
  const owner = await targetOwner(input.targetType, input.targetId);
  if (owner === reporterId) {
    throw new HttpError(409, "Você não pode denunciar o próprio conteúdo.");
  }
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.contentReport.create({ data: { reporterId, ...input, note: input.note?.trim() || null } });
      const reporters = await openReporters(tx, input.targetType, input.targetId);
      const hidden =
        input.targetType === "OCCURRENCE"
          ? (await tx.occurrence.findUniqueOrThrow({ where: { id: input.targetId } })).hiddenAt
          : (await tx.comment.findUniqueOrThrow({ where: { id: input.targetId } })).hiddenAt;
      if (!hidden && reporters >= AUTO_HIDE_REPORTS) {
        await setHidden(tx, input.targetType, input.targetId, { hiddenAt: new Date(), hiddenReason: "REPORTS" });
      }
      return { reported: true };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "Você já denunciou este conteúdo.");
    }
    throw error;
  }
}

const authorSelect = { id: true, name: true, email: true, role: true, blockedAt: true } as const;

/** Fila de moderação: um item por conteúdo com denúncias abertas, os mais denunciados primeiro. */
export async function moderationQueue() {
  const groups = await prisma.contentReport.groupBy({
    by: ["targetType", "targetId", "reason"],
    where: { status: "OPEN" },
    _count: { _all: true },
    _min: { createdAt: true },
  });

  const byTarget = new Map<string, { targetType: ReportTarget; targetId: string; reasons: Partial<Record<ReportReason, number>>; total: number; since: Date }>();
  for (const g of groups) {
    const key = `${g.targetType}:${g.targetId}`;
    const item = byTarget.get(key) ?? { targetType: g.targetType, targetId: g.targetId, reasons: {}, total: 0, since: g._min.createdAt! };
    item.reasons[g.reason] = g._count._all;
    item.total += g._count._all;
    if (g._min.createdAt! < item.since) item.since = g._min.createdAt!;
    byTarget.set(key, item);
  }

  const items = [...byTarget.values()];
  const occurrenceIds = items.filter((i) => i.targetType === "OCCURRENCE").map((i) => i.targetId);
  const commentIds = items.filter((i) => i.targetType === "COMMENT").map((i) => i.targetId);
  const [occurrences, comments, notes] = await Promise.all([
    prisma.occurrence.findMany({
      where: { id: { in: occurrenceIds } },
      include: { user: { select: authorSelect }, media: { take: 1, orderBy: { createdAt: "asc" } }, category: { select: { name: true } } },
    }),
    prisma.comment.findMany({
      where: { id: { in: commentIds } },
      include: { user: { select: authorSelect }, occurrence: { select: { id: true, title: true } } },
    }),
    prisma.contentReport.findMany({
      where: { status: "OPEN", note: { not: null }, targetId: { in: [...occurrenceIds, ...commentIds] } },
      select: { targetId: true, note: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const occById = new Map(occurrences.map((o) => [o.id, o]));
  const comById = new Map(comments.map((c) => [c.id, c]));

  return items
    .map((item) => {
      const itemNotes = notes.filter((n) => n.targetId === item.targetId).map((n) => n.note!).slice(0, 3);
      if (item.targetType === "OCCURRENCE") {
        const o = occById.get(item.targetId);
        if (!o) return null;
        return {
          ...item,
          notes: itemNotes,
          occurrence: {
            id: o.id,
            title: o.title,
            description: o.description,
            category: o.category.name,
            status: o.status,
            thumbnailUrl: o.media[0]?.thumbnailUrl ?? null,
            hidden: Boolean(o.hiddenAt),
            removed: Boolean(o.deletedAt),
            createdAt: o.createdAt,
          },
          author: o.user,
        };
      }
      const c = comById.get(item.targetId);
      if (!c) return null;
      return {
        ...item,
        notes: itemNotes,
        comment: {
          id: c.id,
          body: c.body,
          occurrenceId: c.occurrence.id,
          occurrenceTitle: c.occurrence.title,
          hidden: Boolean(c.hiddenAt),
          removed: Boolean(c.deletedAt),
          createdAt: c.createdAt,
        },
        author: c.user,
      };
    })
    .filter((item) => item !== null)
    .sort((a, b) => b.total - a.total || a.since.getTime() - b.since.getTime());
}

/**
 * Decisão da moderação sobre todas as denúncias abertas de um conteúdo:
 * - UPHOLD (procede): fica oculto de vez; em ocorrência, os pontos da criação são revertidos,
 *   o autor recebe −10 pendente e quem denunciou, +2 pendentes (livro-razão, Fase 3 concede);
 * - REJECT (não procede): denúncias rejeitadas; volta a aparecer se estava oculto por denúncia.
 */
export async function decideReports(
  moderatorId: string,
  input: { targetType: ReportTarget; targetId: string; decision: "UPHOLD" | "REJECT" },
) {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const open = await tx.contentReport.findMany({
      where: { targetType: input.targetType, targetId: input.targetId, status: "OPEN" },
      select: { reporterId: true },
    });
    if (open.length === 0) {
      throw new HttpError(409, "Não há denúncias abertas para este conteúdo.");
    }
    await tx.contentReport.updateMany({
      where: { targetType: input.targetType, targetId: input.targetId, status: "OPEN" },
      data: { status: input.decision === "UPHOLD" ? "UPHELD" : "REJECTED", reviewedById: moderatorId, reviewedAt: now },
    });

    if (input.decision === "UPHOLD") {
      await setHidden(tx, input.targetType, input.targetId, { hiddenAt: now, hiddenReason: "MODERATOR" });
      if (input.targetType === "OCCURRENCE") {
        const occurrence = await tx.occurrence.findUniqueOrThrow({ where: { id: input.targetId } });
        // Criação revertida (mesmo se já concedida): erro na confiabilidade do autor (D-038).
        await tx.contributionEvent.updateMany({
          where: { refType: "OCCURRENCE", refId: occurrence.id, type: "OCCURRENCE_CREATED", status: { in: ["PENDING", "GRANTED"] } },
          data: { status: "REVERSED", decidedAt: now, decisionReason: "INVALIDATED" },
        });
        const granted = { reason: "MODERATION", at: now };
        await recordContribution(tx, { userId: occurrence.userId, type: "OCCURRENCE_INVALIDATED", refType: "OCCURRENCE", refId: occurrence.id, granted });
        for (const reporterId of new Set(open.map((r) => r.reporterId))) {
          await recordContribution(tx, { userId: reporterId, type: "REPORT_UPHELD", refType: "OCCURRENCE", refId: occurrence.id, granted });
          await notify(tx, {
            userId: reporterId,
            type: "POINTS",
            title: "Sua denúncia procedeu",
            body: `A moderação confirmou sua denúncia sobre “${occurrence.title}”. Obrigado por ajudar!`,
            occurrenceId: occurrence.id,
            points: 2,
          });
        }
      }
      // Aviso a quem publicou o conteúdo ocultado.
      if (input.targetType === "OCCURRENCE") {
        const o = await tx.occurrence.findUniqueOrThrow({ where: { id: input.targetId }, select: { id: true, userId: true, title: true } });
        await notify(tx, {
          userId: o.userId,
          type: "MODERATION",
          title: "Sua ocorrência foi ocultada",
          body: `A moderação analisou denúncias e ocultou “${o.title}”. Os pontos dela não serão concedidos.`,
          occurrenceId: o.id,
          points: -10,
        });
      } else {
        const c = await tx.comment.findUniqueOrThrow({ where: { id: input.targetId }, select: { userId: true, occurrenceId: true } });
        await notify(tx, {
          userId: c.userId,
          type: "MODERATION",
          title: "Seu comentário foi ocultado",
          body: "A moderação analisou denúncias e ocultou um comentário seu.",
          occurrenceId: c.occurrenceId,
        });
      }
    } else {
      const current =
        input.targetType === "OCCURRENCE"
          ? await tx.occurrence.findUniqueOrThrow({ where: { id: input.targetId } })
          : await tx.comment.findUniqueOrThrow({ where: { id: input.targetId } });
      if (current.hiddenReason === "REPORTS") {
        await setHidden(tx, input.targetType, input.targetId, { hiddenAt: null, hiddenReason: null });
        await notify(tx, {
          userId: current.userId,
          type: "MODERATION",
          title: "Seu conteúdo voltou a aparecer",
          body: "A moderação analisou as denúncias e concluiu que não procediam.",
          occurrenceId: "occurrenceId" in current ? current.occurrenceId : current.id,
        });
      }
    }
  });
  return { decided: true };
}

/** Bloqueio de conta (só ADMIN): não entra, não renova a sessão e não grava nada. */
export async function setBlocked(adminId: string, userId: string, blocked: boolean) {
  if (adminId === userId) {
    throw new HttpError(409, "Você não pode bloquear a própria conta.");
  }
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new HttpError(404, "Usuário não encontrado.");
  if (isStaff(user.role)) {
    throw new HttpError(409, "Contas da equipe não podem ser bloqueadas por aqui.");
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { blockedAt: blocked ? new Date() : null } }),
    // Bloquear encerra as sessões (os tokens de renovação deixam de valer).
    ...(blocked
      ? [prisma.refreshToken.updateMany({ where: { userId }, data: { revokedAt: new Date(), expiresAt: new Date() } })]
      : []),
  ]);
  return { blocked };
}
