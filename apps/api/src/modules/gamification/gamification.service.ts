import type { ContributionEvent, NotificationType, OccurrenceStatus, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../utils/http-error.js";
import { effectiveState } from "../community/community-state.js";
import { cappedPoints, computeTrust, levelFor, saoPauloDay, voteWeight } from "./rules.js";

/**
 * Fase 3 (D-038): consolidação do livro-razão (conceder/reverter), pontos, nível,
 * confiabilidade, peso dos votos e notificações dentro do app. Sem agendador: a consolidação
 * roda quando a pessoa abre o perfil ou as notificações.
 */

type Db = Prisma.TransactionClient | typeof prisma;

const DAY = 24 * 60 * 60 * 1000;
/** "Parece resolvido" só é concedido depois de a resolução se sustentar por este tempo. */
const RESOLUTION_HOLD_MS = 30 * DAY;
const VOTE_TYPES = ["SITUATION_STILL_THERE", "SITUATION_RESOLVED", "COVERAGE_BONUS"] as const;
const OFFICIAL_PROGRESS: readonly OccurrenceStatus[] = ["RECEBIDA", "EM_ANALISE", "EM_ATENDIMENTO", "RESOLVIDA"];

export const STATUS_LABEL: Record<OccurrenceStatus, string> = {
  REPORTADA: "Reportada",
  RECEBIDA: "Recebida",
  EM_ANALISE: "Em análise",
  EM_ATENDIMENTO: "Em atendimento",
  RESOLVIDA: "Resolvida",
  ARQUIVADA: "Arquivada",
  INVALIDA: "Inválida",
};

// --------------------------------------------------------------------------- notificações

export async function notify(
  db: Db,
  input: {
    userId: string;
    type: NotificationType;
    title: string;
    body: string;
    occurrenceId?: string | null;
    points?: number | null;
    dedupeKey?: string | null;
  },
) {
  await db.notification.createMany({
    data: [
      {
        ...input,
        title: input.title.slice(0, 120),
        body: input.body.slice(0, 300),
        occurrenceId: input.occurrenceId ?? null,
        points: input.points ?? null,
        dedupeKey: input.dedupeKey ?? null,
      },
    ],
    skipDuplicates: true,
  });
}

const quote = (title: string) => `“${title.length > 60 ? `${title.slice(0, 57)}…` : title}”`;

/** Aviso ao autor quando o estado comunitário da ocorrência muda (D-036/D-038). */
export async function notifyCommunityChange(
  db: Db,
  occurrence: { id: string; userId: string; title: string },
  to: string,
  confirmations: number,
) {
  const texts: Record<string, [string, string]> = {
    CONFIRMED: ["Sua ocorrência foi confirmada", `${confirmations} pessoas confirmaram que o problema existe: ${quote(occurrence.title)}.`],
    MAYBE_RESOLVED: ["Sua ocorrência pode ter sido resolvida", `A comunidade indicou que ${quote(occurrence.title)} pode estar resolvida. Se não estiver, diga “ainda está aqui”.`],
    COMMUNITY_RESOLVED: ["Resolvida segundo a comunidade", `${quote(occurrence.title)} ficou 7 dias sem contestação e foi considerada resolvida pela comunidade.`],
    REOPENED: ["O problema voltou", `Relatos indicam que ${quote(occurrence.title)} voltou a acontecer.`],
  };
  const text = texts[to];
  if (!text) return;
  await notify(db, { userId: occurrence.userId, type: "COMMUNITY_STATE", title: text[0], body: text[1], occurrenceId: occurrence.id });
}

// --------------------------------------------------------------------------- confiabilidade

/** Acertos e erros de cada pessoa (seção 7.3). Remoção pelo autor e teto diário não contam. */
export async function trustOf(userIds: readonly string[], db: Db = prisma) {
  const ids = [...new Set(userIds)];
  const result = new Map<string, ReturnType<typeof computeTrust>>();
  if (ids.length === 0) return result;
  const [granted, wrong, rejected] = await Promise.all([
    db.contributionEvent.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, status: "GRANTED", type: { in: ["OCCURRENCE_CREATED", "SITUATION_STILL_THERE", "SITUATION_RESOLVED", "REPORT_UPHELD"] } },
      _count: { _all: true },
    }),
    db.contributionEvent.groupBy({
      by: ["userId"],
      where: {
        userId: { in: ids },
        status: "REVERSED",
        decisionReason: { in: ["INVALIDATED", "REOPENED"] },
        type: { in: ["OCCURRENCE_CREATED", "SITUATION_STILL_THERE", "SITUATION_RESOLVED"] },
      },
      _count: { _all: true },
    }),
    db.contentReport.groupBy({ by: ["reporterId"], where: { reporterId: { in: ids }, status: "REJECTED" }, _count: { _all: true } }),
  ]);
  const count = <T extends { _count: { _all: number } }>(rows: T[], key: (r: T) => string, id: string) =>
    rows.find((r) => key(r) === id)?._count._all ?? 0;
  for (const id of ids) {
    const correct = count(granted, (r) => r.userId, id);
    // Denúncia rejeitada pesa metade: não desencorajar denúncias de boa-fé.
    const errors = count(wrong, (r) => r.userId, id) + 0.5 * count(rejected, (r) => r.reporterId, id);
    result.set(id, computeTrust(correct, errors));
  }
  return result;
}

/** Peso de cada pessoa nos votos de situação (Fase 3: 0,5 a 1,5). */
export async function voteWeights(userIds: readonly string[], db: Db = prisma) {
  const trust = await trustOf(userIds, db);
  return new Map([...trust].map(([id, t]) => [id, voteWeight(t.score)]));
}

// --------------------------------------------------------------------------- consolidação

type Decision = { status: "GRANTED" | "REVERSED"; reason: string } | null;

/**
 * Decide os eventos pendentes de uma pessoa (regras na seção "Fase 3" do plano) e gera as
 * notificações de pontos e de nível. Idempotente: pode rodar a cada leitura.
 */
export async function settleUser(userId: string, now = new Date()) {
  const pending = await prisma.contributionEvent.findMany({ where: { userId, status: "PENDING" }, orderBy: { createdAt: "asc" } });
  const before = await positivePoints(userId);

  // Fim de quarentena ainda não gravado nas ocorrências da pessoa: avisa uma vez.
  const maybe = await prisma.occurrence.findMany({
    where: { userId, deletedAt: null, communityState: "MAYBE_RESOLVED" },
    select: { id: true, userId: true, title: true, communityState: true, communityStateAt: true },
  });
  for (const o of maybe) {
    if (effectiveState({ state: o.communityState, stateAt: o.communityStateAt }, now).state === "COMMUNITY_RESOLVED") {
      await notify(prisma, {
        userId,
        type: "COMMUNITY_STATE",
        title: "Resolvida segundo a comunidade",
        body: `${quote(o.title)} ficou 7 dias sem contestação e foi considerada resolvida pela comunidade.`,
        occurrenceId: o.id,
        dedupeKey: `COMMUNITY_RESOLVED:${o.id}:${o.communityStateAt.getTime()}`,
      });
    }
  }
  if (pending.length === 0) return { granted: 0, reversed: 0 };

  const voteIds = pending.filter((e) => e.refType === "SITUATION_VOTE").map((e) => e.refId);
  const votes = await prisma.situationVote.findMany({ where: { id: { in: voteIds } } });
  const voteById = new Map(votes.map((v) => [v.id, v]));
  const occurrenceIds = [
    ...pending.filter((e) => e.refType === "OCCURRENCE").map((e) => e.refId),
    ...votes.map((v) => v.occurrenceId),
  ];
  const occurrences = await prisma.occurrence.findMany({
    where: { id: { in: occurrenceIds } },
    include: { communityHistory: { orderBy: { createdAt: "asc" } }, statusHistory: { select: { newStatus: true } } },
  });
  const occById = new Map(occurrences.map((o) => [o.id, o]));

  const invalid = (o: (typeof occurrences)[number]) => o.status === "INVALIDA" || o.hiddenReason === "MODERATOR";
  const officialReached = (o: (typeof occurrences)[number], statuses: readonly OccurrenceStatus[]) =>
    statuses.includes(o.status) || o.statusHistory.some((h) => statuses.includes(h.newStatus));

  function decide(event: ContributionEvent): Decision {
    if (event.type === "OCCURRENCE_CREATED") {
      const o = occById.get(event.refId);
      if (!o) return null;
      if (o.deletedAt) return { status: "REVERSED", reason: "REMOVED_BY_AUTHOR" };
      if (invalid(o)) return { status: "REVERSED", reason: "INVALIDATED" };
      if (o.communityHistory.some((h) => h.to === "CONFIRMED")) return { status: "GRANTED", reason: "CONFIRMED" };
      if (officialReached(o, OFFICIAL_PROGRESS)) return { status: "GRANTED", reason: "OFFICIAL" };
      return null;
    }
    if (event.refType !== "SITUATION_VOTE") return null;
    const vote = voteById.get(event.refId);
    const o = vote ? occById.get(vote.occurrenceId) : undefined;
    if (!vote || !o) return null;
    if (vote.suspicious) return null; // retido até a revisão
    if (invalid(o)) return { status: "REVERSED", reason: "INVALIDATED" };
    if (vote.kind === "STILL_THERE") {
      // Correto se a ocorrência foi confirmada (ou reaberta) em torno do voto, ou se o oficial avançou.
      const near = o.communityHistory.some(
        (h) => (h.to === "CONFIRMED" || h.to === "REOPENED") && Math.abs(h.createdAt.getTime() - vote.createdAt.getTime()) <= 30 * DAY,
      );
      if (near) return { status: "GRANTED", reason: "CONFIRMED" };
      if (officialReached(o, ["EM_ATENDIMENTO", "RESOLVIDA"])) return { status: "GRANTED", reason: "OFFICIAL" };
      return null;
    }
    // "Parece resolvido": só depois de a resolução se sustentar.
    if (o.communityHistory.some((h) => h.to === "REOPENED" && h.createdAt > vote.createdAt)) {
      return { status: "REVERSED", reason: "REOPENED" };
    }
    if (o.status === "RESOLVIDA") return { status: "GRANTED", reason: "OFFICIAL" };
    const eff = effectiveState({ state: o.communityState, stateAt: o.communityStateAt }, now);
    if (eff.state === "COMMUNITY_RESOLVED" && now.getTime() - eff.stateAt.getTime() >= RESOLUTION_HOLD_MS) {
      return { status: "GRANTED", reason: "RESOLVED" };
    }
    return null;
  }

  // Bônus de cobertura segue o voto ao qual está ligado.
  const mainDecision = new Map<string, Decision>();
  const ordered = [...pending.filter((e) => e.type !== "COVERAGE_BONUS"), ...pending.filter((e) => e.type === "COVERAGE_BONUS")];
  let granted = 0;
  let reversed = 0;
  const grantedLines: string[] = [];

  await prisma.$transaction(async (tx) => {
    for (const event of ordered) {
      const decision = event.type === "COVERAGE_BONUS" ? (mainDecision.get(event.refId) ?? null) : decide(event);
      if (event.type !== "COVERAGE_BONUS" && event.refType === "SITUATION_VOTE") mainDecision.set(event.refId, decision);
      if (!decision) continue;

      let points = event.points;
      let reason = decision.reason;
      if (decision.status === "GRANTED" && (VOTE_TYPES as readonly string[]).includes(event.type)) {
        // Teto diário (dia de São Paulo do voto) de pontos vindos de votos.
        const day = saoPauloDay(event.createdAt);
        const sameDay = await tx.contributionEvent.findMany({
          where: { userId, status: "GRANTED", type: { in: [...VOTE_TYPES] }, createdAt: { gte: new Date(event.createdAt.getTime() - DAY), lte: new Date(event.createdAt.getTime() + DAY) } },
          select: { points: true, createdAt: true },
        });
        const already = sameDay.filter((e) => saoPauloDay(e.createdAt) === day).reduce((sum, e) => sum + e.points, 0);
        const capped = cappedPoints(points, already);
        if (capped !== points) reason = "CAPPED";
        points = capped;
      }
      await tx.contributionEvent.update({
        where: { id: event.id },
        data: { status: decision.status, decisionReason: reason, decidedAt: now, points },
      });
      if (decision.status === "GRANTED") {
        granted += points;
        if (points > 0) grantedLines.push(describe(event.type));
      } else if (decision.reason !== "REMOVED_BY_AUTHOR") {
        reversed += event.points;
      }
    }

    if (granted > 0) {
      await notify(tx, {
        userId,
        type: "POINTS",
        title: `Você ganhou ${granted} pontos`,
        body: summarize(grantedLines),
        points: granted,
      });
    }
    if (reversed > 0) {
      await notify(tx, {
        userId,
        type: "POINTS",
        title: `${reversed} pontos pendentes não foram confirmados`,
        body: "Uma contribuição não se confirmou (ocorrência invalidada ou problema que voltou). Isso faz parte: siga verificando o que você vê.",
        points: -reversed,
      });
    }
  });

  const after = await positivePoints(userId);
  const [lvlBefore, lvlAfter] = [levelFor(before), levelFor(after)];
  if (lvlAfter.number > lvlBefore.number) {
    await notify(prisma, {
      userId,
      type: "LEVEL_UP",
      title: `Novo nível: ${lvlAfter.name}`,
      body: `Você chegou ao nível ${lvlAfter.number} com ${after} pontos. Obrigado por cuidar da cidade!`,
      dedupeKey: `LEVEL:${lvlAfter.number}`,
    });
  }
  return { granted, reversed };
}

function describe(type: string) {
  switch (type) {
    case "OCCURRENCE_CREATED":
      return "ocorrência confirmada";
    case "SITUATION_STILL_THERE":
      return "verificação confirmada";
    case "SITUATION_RESOLVED":
      return "resolução confirmada";
    case "COVERAGE_BONUS":
      return "bônus de verificação";
    default:
      return "contribuição";
  }
}

function summarize(lines: string[]) {
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(l, (counts.get(l) ?? 0) + 1);
  return [...counts].map(([l, n]) => (n > 1 ? `${n}× ${l}` : `1 ${l}`)).join(", ") + ".";
}

async function positivePoints(userId: string) {
  const sum = await prisma.contributionEvent.aggregate({ where: { userId, status: "GRANTED", points: { gt: 0 } }, _sum: { points: true } });
  return sum._sum.points ?? 0;
}

// --------------------------------------------------------------------------- perfil

const TIER_LABEL = {
  NEW: "Nova",
  FORMING: "Em formação",
  TRUSTED: "Confiável",
  HIGHLY_TRUSTED: "Muito confiável",
} as const;

/** Resumo da gamificação para o perfil (o próprio usuário). Sem ranking (seção 7.5). */
export async function gamificationSummary(userId: string) {
  await settleUser(userId);
  const [net, positive, pending, trust] = await Promise.all([
    prisma.contributionEvent.aggregate({ where: { userId, status: "GRANTED" }, _sum: { points: true } }),
    positivePoints(userId),
    prisma.contributionEvent.aggregate({ where: { userId, status: "PENDING" }, _sum: { points: true }, _count: { _all: true } }),
    trustOf([userId]),
  ]);
  const t = trust.get(userId)!;
  return {
    points: net._sum.points ?? 0,
    pendingPoints: Math.max(0, pending._sum.points ?? 0),
    pendingCount: pending._count._all,
    level: levelFor(positive),
    trust: { tier: t.tier, label: TIER_LABEL[t.tier], decided: Math.round(t.decided) },
  };
}

// --------------------------------------------------------------------------- notificações (rotas)

export async function listNotifications(userId: string, skip: number, take: number) {
  await settleUser(userId);
  const [items, total, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, skip, take }),
    prisma.notification.count({ where: { userId } }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return {
    items: items.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      occurrenceId: n.occurrenceId,
      points: n.points,
      read: Boolean(n.readAt),
      createdAt: n.createdAt,
    })),
    total,
    unread,
  };
}

export async function unreadCount(userId: string) {
  await settleUser(userId);
  return { unread: await prisma.notification.count({ where: { userId, readAt: null } }) };
}

/** Marca como lidas as indicadas (ou todas, sem `ids`). Só as da própria pessoa. */
export async function markRead(userId: string, ids?: string[]) {
  if (ids && ids.length === 0) throw new HttpError(400, "Nada para marcar.");
  const { count } = await prisma.notification.updateMany({
    where: { userId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
  return { updated: count };
}
