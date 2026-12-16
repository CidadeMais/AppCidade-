import type { ContributionType, Prisma, Role, SituationKind } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../utils/http-error.js";
import { COMMENT_EDIT_WINDOW_MS, displayName } from "./comments.service.js";
import { notifyCommunityChange, voteWeights } from "../gamification/gamification.service.js";
import {
  COMMUNITY_RULES,
  distanceBucket,
  distanceMeters,
  effectiveState,
  isOfficialFinal,
  nextState,
} from "./community-state.js";

/**
 * Validação comunitária (D-036): votos de situação com histórico, apoio, linha do tempo,
 * ocorrências parecidas e o livro-razão de contribuições (só eventos pendentes na Fase 1).
 */

type Tx = Prisma.TransactionClient;

const activeOccurrence = { deletedAt: null };

/** Pontos propostos (plano, tabela 7.2). Só valem quando concedidos (Fase 3). */
export const CONTRIBUTION_POINTS: Record<ContributionType, number> = {
  OCCURRENCE_CREATED: 10,
  SITUATION_STILL_THERE: 2,
  SITUATION_RESOLVED: 3,
  COVERAGE_BONUS: 3,
  /** Denúncia procedente (D-037). */
  REPORT_UPHELD: 2,
  /** Ocorrência invalidada pela moderação: penalidade (D-037). */
  OCCURRENCE_INVALIDATED: -10,
};

/**
 * Grava um evento no livro-razão, com o bairro de residência do usuário (pelo CEP). Pendente por
 * padrão; a moderação grava já concedido (D-038).
 */
export async function recordContribution(
  tx: Tx,
  input: {
    userId: string;
    type: ContributionType;
    refType: "OCCURRENCE" | "SITUATION_VOTE";
    refId: string;
    granted?: { reason: string; at: Date };
  },
) {
  const { granted, ...data } = input;
  const user = await tx.user.findUnique({ where: { id: input.userId }, select: { neighborhood: true } });
  await tx.contributionEvent.create({
    data: {
      ...data,
      points: CONTRIBUTION_POINTS[input.type],
      neighborhood: user?.neighborhood ?? null,
      ...(granted ? { status: "GRANTED" as const, decisionReason: granted.reason, decidedAt: granted.at } : {}),
    },
  });
}

/** Remoção pelo autor (D-032): os pontos pendentes da criação deixam de valer. */
export async function reverseOccurrenceContributions(tx: Tx, occurrenceId: string) {
  await tx.contributionEvent.updateMany({
    where: { refType: "OCCURRENCE", refId: occurrenceId, status: "PENDING" },
    // Remoção pelo próprio autor não conta como erro na confiabilidade (D-038).
    data: { status: "REVERSED", decidedAt: new Date(), decisionReason: "REMOVED_BY_AUTHOR" },
  });
}

async function lockOccurrence(tx: Tx, occurrenceId: string) {
  // Serializa votos simultâneos na mesma ocorrência (plano, seção 13).
  await tx.$queryRaw`SELECT "id" FROM "occurrences" WHERE "id" = ${occurrenceId} FOR UPDATE`;
  // Oculta por denúncia/moderação (D-037) não recebe votos nem apoios.
  const occurrence = await tx.occurrence.findFirst({ where: { id: occurrenceId, ...activeOccurrence, hiddenAt: null } });
  if (!occurrence) {
    throw new HttpError(404, "Ocorrência não encontrada.");
  }
  return occurrence;
}

/** Recalcula o estado comunitário e os contadores, gravando o histórico das mudanças. */
async function recompute(tx: Tx, occurrenceId: string, now: Date) {
  const occurrence = await tx.occurrence.findUniqueOrThrow({ where: { id: occurrenceId } });
  if (isOfficialFinal(occurrence.status)) return occurrence;

  const current = await tx.situationVote.findMany({
    where: { occurrenceId, supersededAt: null },
    include: { user: { select: { createdAt: true } } },
  });
  // Peso pela confiabilidade de quem votou (Fase 3, D-038).
  const weights = await voteWeights(current.map((v) => v.userId), tx);
  const votes = current.map((v) => ({
    userId: v.userId,
    kind: v.kind,
    createdAt: v.createdAt,
    suspicious: v.suspicious,
    userCreatedAt: v.user.createdAt,
    weight: weights.get(v.userId) ?? 1,
  }));

  const stored = { state: occurrence.communityState, stateAt: occurrence.communityStateAt };
  const effective = effectiveState(stored, now);
  const history: Prisma.CommunityStateHistoryCreateManyInput[] = [];
  if (effective.state !== stored.state) {
    // A quarentena venceu antes desta escrita: grava a transição com a data real.
    history.push({ occurrenceId, from: stored.state, to: effective.state, reason: { quarantineEnded: true }, createdAt: effective.stateAt });
  }

  const { state, tally } = nextState(effective, votes, occurrence.userId, now);
  const changed = state !== effective.state;
  if (changed) {
    history.push({
      occurrenceId,
      from: effective.state,
      to: state,
      reason: { confirmations: tally.confirmations, resolvers: tally.resolvers, authorResolved: tally.authorResolved },
      createdAt: now,
    });
  }
  if (history.length) await tx.communityStateHistory.createMany({ data: history });
  if (changed) await notifyCommunityChange(tx, occurrence, state, tally.confirmations);

  const lastSituation = await tx.situationVote.aggregate({ where: { occurrenceId }, _max: { createdAt: true } });
  return tx.occurrence.update({
    where: { id: occurrenceId },
    data: {
      communityState: state,
      communityStateAt: changed ? now : effective.stateAt,
      stillThereCount: tally.confirmations,
      resolvedCount: tally.resolvers,
      lastSituationAt: lastSituation._max.createdAt,
      reopenCount: changed && state === "REOPENED" ? { increment: 1 } : undefined,
    },
  });
}

/**
 * Voto de situação ("ainda está aqui" / "parece resolvido"). Vale o último de cada pessoa;
 * os anteriores ficam no histórico. Mudar de voto exige 24 h desde o anterior. Repetir o mesmo
 * voto não muda nada. Só a faixa de distância é guardada, nunca a posição de quem votou.
 */
export async function castSituationVote(
  userId: string,
  occurrenceId: string,
  input: { kind: SituationKind; latitude?: number; longitude?: number },
  now = new Date(),
) {
  await prisma.$transaction(async (tx) => {
    const occurrence = await lockOccurrence(tx, occurrenceId);
    if (isOfficialFinal(occurrence.status)) {
      throw new HttpError(409, "Esta ocorrência já foi encerrada pela prefeitura.");
    }

    const previous = await tx.situationVote.findFirst({ where: { occurrenceId, userId, supersededAt: null } });
    if (previous?.kind === input.kind) return;
    if (previous) {
      const allowedAt = previous.createdAt.getTime() + COMMUNITY_RULES.voteChangeIntervalMs;
      if (now.getTime() < allowedAt) {
        const hours = Math.ceil((allowedAt - now.getTime()) / (60 * 60 * 1000));
        throw new HttpError(409, `Você poderá mudar seu voto em ${hours} h.`);
      }
      await tx.situationVote.update({ where: { id: previous.id }, data: { supersededAt: now } });
    }

    const position =
      input.latitude !== undefined && input.longitude !== undefined
        ? { latitude: input.latitude, longitude: input.longitude }
        : null;
    const vote = await tx.situationVote.create({
      data: {
        occurrenceId,
        userId,
        kind: input.kind,
        distanceBucket: distanceBucket(position, {
          latitude: Number(occurrence.latitude),
          longitude: Number(occurrence.longitude),
        }),
        createdAt: now,
      },
    });

    await flagSuspicious(tx, { voteId: vote.id, userId, occurrence, kind: input.kind, now });

    // Livro-razão: nada para o autor; um evento por pessoa e ocorrência a cada 30 dias.
    if (userId !== occurrence.userId) {
      const since = new Date(now.getTime() - COMMUNITY_RULES.voteWindowMs);
      const recentVotes = await tx.situationVote.findMany({
        where: { occurrenceId, userId, createdAt: { gte: since } },
        select: { id: true },
      });
      const alreadyCounted = await tx.contributionEvent.count({
        where: { userId, refType: "SITUATION_VOTE", refId: { in: recentVotes.map((v) => v.id).filter((id) => id !== vote.id) } },
      });
      if (alreadyCounted === 0) {
        await recordContribution(tx, {
          userId,
          type: input.kind === "STILL_THERE" ? "SITUATION_STILL_THERE" : "SITUATION_RESOLVED",
          refType: "SITUATION_VOTE",
          refId: vote.id,
        });
        // Bônus de cobertura: 1ª verificação de ocorrência parada há 30 dias ou mais.
        const quietSince = occurrence.lastSituationAt ?? occurrence.createdAt;
        if (now.getTime() - quietSince.getTime() >= COMMUNITY_RULES.voteWindowMs) {
          await recordContribution(tx, { userId, type: "COVERAGE_BONUS", refType: "SITUATION_VOTE", refId: vote.id });
        }
      }
    }

    await recompute(tx, occurrenceId, now);
  });
}

/**
 * Detecção simples de abuso (Fase 3, D-038). Marca como suspeitos (não contam; pontos retidos):
 * (a) 3+ contas com menos de 7 dias votando o mesmo na mesma ocorrência em 15 min;
 * (b) a mesma pessoa com 5+ votos em 10 min em ocorrências a menos de 500 m umas das outras.
 */
async function flagSuspicious(
  tx: Tx,
  input: { voteId: string; userId: string; occurrence: { id: string; userId: string; latitude: Prisma.Decimal; longitude: Prisma.Decimal }; kind: SituationKind; now: Date },
) {
  const { now } = input;
  const newAccount = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const coordinated = await tx.situationVote.findMany({
    where: {
      occurrenceId: input.occurrence.id,
      kind: input.kind,
      supersededAt: null,
      createdAt: { gte: new Date(now.getTime() - 15 * 60 * 1000) },
      user: { createdAt: { gte: newAccount } },
      userId: { not: input.occurrence.userId }, // o autor não entra na conta de "coordenadas"
    },
    select: { id: true, userId: true },
  });
  const ids = new Set<string>();
  if (new Set(coordinated.map((v) => v.userId)).size >= 3) coordinated.forEach((v) => ids.add(v.id));

  const burst = await tx.situationVote.findMany({
    where: { userId: input.userId, createdAt: { gte: new Date(now.getTime() - 10 * 60 * 1000) } },
    include: { occurrence: { select: { latitude: true, longitude: true } } },
  });
  const here = { latitude: Number(input.occurrence.latitude), longitude: Number(input.occurrence.longitude) };
  const nearby = burst.filter(
    (v) => distanceMeters(here, { latitude: Number(v.occurrence.latitude), longitude: Number(v.occurrence.longitude) }) <= 500,
  );
  if (nearby.length >= 5) nearby.forEach((v) => ids.add(v.id));

  if (ids.size > 0) await tx.situationVote.updateMany({ where: { id: { in: [...ids] } }, data: { suspicious: true } });
}

/** "Também me afeta" (liga/desliga). Não valida a existência nem gera pontos. */
export async function setSupport(userId: string, occurrenceId: string, on: boolean) {
  await prisma.$transaction(async (tx) => {
    const occurrence = await lockOccurrence(tx, occurrenceId);
    if (occurrence.userId === userId) {
      throw new HttpError(409, "Você registrou esta ocorrência.");
    }
    if (on) {
      await tx.occurrenceSupport.upsert({
        where: { userId_occurrenceId: { userId, occurrenceId } },
        create: { userId, occurrenceId },
        update: {},
      });
    } else {
      await tx.occurrenceSupport.deleteMany({ where: { userId, occurrenceId } });
    }
    const supportCount = await tx.occurrenceSupport.count({ where: { occurrenceId } });
    await tx.occurrence.update({ where: { id: occurrenceId }, data: { supportCount } });
  });
}

/** O que quem está logado já fez nesta ocorrência (corrige o 409 ao reabrir o detalhe). */
export async function viewerCommunity(userId: string, occurrenceId: string) {
  const [vote, support] = await Promise.all([
    prisma.situationVote.findFirst({ where: { occurrenceId, userId, supersededAt: null } }),
    prisma.occurrenceSupport.findUnique({ where: { userId_occurrenceId: { userId, occurrenceId } } }),
  ]);
  return {
    myVote: vote
      ? {
          kind: vote.kind,
          at: vote.createdAt,
          canChangeAt: new Date(vote.createdAt.getTime() + COMMUNITY_RULES.voteChangeIntervalMs),
        }
      : null,
    supported: Boolean(support),
  };
}

export type CommentItem = {
  type: "COMMENT";
  at: Date;
  id: string;
  /** null quando oculto (para os outros) ou removido. */
  body: string | null;
  state: "visible" | "hidden" | "removed";
  /** "Maria S." + foto e selos; null quando removido pelo autor. */
  author: { name: string; avatarUrl: string | null; isOccurrenceAuthor: boolean; isStaff: boolean } | null;
  /** Selo do voto de situação ligado ao comentário. */
  vote: SituationKind | null;
  edited: boolean;
  mine: boolean;
  /** O autor ainda pode editar (até 15 min). */
  canEdit: boolean;
};

export type TimelineItem =
  | { type: "CREATED"; at: Date }
  | { type: "OFFICIAL_STATUS"; at: Date; from: string | null; to: string }
  | { type: "COMMUNITY_STATE"; at: Date; from: string | null; to: string }
  | CommentItem;

/**
 * Linha do tempo: criação, status oficial, estado comunitário e comentários (D-037). Só os
 * comentários identificam alguém, e apenas como "Maria S.". Ocorrência oculta só aparece para o
 * autor e a moderação.
 */
export async function getTimeline(
  occurrenceId: string,
  viewer: { id: string; role: Role } | null = null,
  now = new Date(),
): Promise<TimelineItem[]> {
  const occurrence = await prisma.occurrence.findFirst({
    where: { id: occurrenceId, ...activeOccurrence },
    include: {
      statusHistory: { where: { previousStatus: { not: null } }, orderBy: { createdAt: "asc" } },
      communityHistory: { orderBy: { createdAt: "asc" } },
      comments: {
        orderBy: { createdAt: "asc" },
        include: { user: { select: { name: true, avatarUrl: true, role: true } } },
      },
    },
  });
  const staff = viewer?.role === "MANAGER" || viewer?.role === "ADMIN";
  if (!occurrence || (occurrence.hiddenAt && occurrence.userId !== viewer?.id && !staff)) {
    throw new HttpError(404, "Ocorrência não encontrada.");
  }
  const voteKinds = new Map(
    (
      await prisma.situationVote.findMany({
        where: { id: { in: occurrence.comments.map((c) => c.situationVoteId).filter((id): id is string => Boolean(id)) } },
        select: { id: true, kind: true },
      })
    ).map((v) => [v.id, v.kind]),
  );
  const comments: CommentItem[] = occurrence.comments.map((c) => {
    const mine = viewer?.id === c.userId;
    const state = c.deletedAt ? "removed" : c.hiddenAt ? "hidden" : "visible";
    return {
      type: "COMMENT",
      at: c.createdAt,
      id: c.id,
      body: state === "visible" || (state === "hidden" && (mine || staff)) ? c.body : null,
      state,
      author:
        state === "removed"
          ? null
          : {
              name: displayName(c.user.name),
              avatarUrl: c.user.avatarUrl,
              isOccurrenceAuthor: c.userId === occurrence.userId,
              isStaff: c.user.role === "MANAGER" || c.user.role === "ADMIN",
            },
      vote: c.situationVoteId ? (voteKinds.get(c.situationVoteId) ?? null) : null,
      edited: Boolean(c.editedAt),
      mine,
      canEdit: mine && state === "visible" && now.getTime() - c.createdAt.getTime() <= COMMENT_EDIT_WINDOW_MS,
    };
  });

  const items: TimelineItem[] = [
    { type: "CREATED", at: occurrence.createdAt },
    ...occurrence.statusHistory.map((h) => ({
      type: "OFFICIAL_STATUS" as const,
      at: h.createdAt,
      from: h.previousStatus,
      to: h.newStatus,
    })),
    ...occurrence.communityHistory.map((h) => ({
      type: "COMMUNITY_STATE" as const,
      at: h.createdAt,
      from: h.from,
      to: h.to,
    })),
    ...comments,
  ];
  // Quarentena vencida ainda não gravada: aparece já na linha do tempo.
  const effective = effectiveState({ state: occurrence.communityState, stateAt: occurrence.communityStateAt }, now);
  if (!isOfficialFinal(occurrence.status) && effective.state !== occurrence.communityState) {
    items.push({ type: "COMMUNITY_STATE", at: effective.stateAt, from: occurrence.communityState, to: effective.state });
  }
  return items.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** Raio do aviso de duplicata na criação. */
export const SIMILAR_RADIUS_METERS = 50;

/** Ocorrências abertas da mesma categoria a menos de 50 m (aviso antes de criar). */
export async function findSimilar(input: { latitude: number; longitude: number; categoryId: string }) {
  // Caixa de ~60 m no banco; distância exata no código.
  const dLat = 0.00055;
  const dLng = 0.00055 / Math.cos((input.latitude * Math.PI) / 180);
  const candidates = await prisma.occurrence.findMany({
    where: {
      ...activeOccurrence,
      hiddenAt: null,
      categoryId: input.categoryId,
      status: { notIn: ["RESOLVIDA", "ARQUIVADA", "INVALIDA"] },
      communityState: { not: "COMMUNITY_RESOLVED" },
      latitude: { gte: input.latitude - dLat, lte: input.latitude + dLat },
      longitude: { gte: input.longitude - dLng, lte: input.longitude + dLng },
    },
    include: { media: { take: 1, orderBy: { createdAt: "asc" } } },
  });
  return candidates
    .map((o) => ({
      id: o.id,
      title: o.title,
      status: o.status,
      thumbnailUrl: o.media[0]?.thumbnailUrl ?? null,
      createdAt: o.createdAt,
      distanceMeters: Math.round(
        distanceMeters(input, { latitude: Number(o.latitude), longitude: Number(o.longitude) }),
      ),
    }))
    .filter((o) => o.distanceMeters <= SIMILAR_RADIUS_METERS)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 3);
}
