import type { EvaluationType, Occurrence, OccurrenceMedia } from "@prisma/client";
import { COMMUNITY_RULES, effectiveState, isOfficialFinal } from "../community/community-state.js";

type VoteCount = Record<EvaluationType, number> & { total: number };

/**
 * Situação na comunidade (D-036), separada do status oficial. `state` já considera a
 * quarentena vencida; `stale` = sem atividade de situação há 60 dias (só exibição).
 */
export function communityView(occurrence: Occurrence, now = new Date()) {
  const effective = effectiveState({ state: occurrence.communityState, stateAt: occurrence.communityStateAt }, now);
  const lastActivity = occurrence.lastSituationAt ?? occurrence.createdAt;
  const frozen = isOfficialFinal(occurrence.status);
  return {
    state: effective.state,
    since: effective.stateAt,
    /** Pessoas (sem o autor) que confirmaram "ainda está aqui" nos últimos 30 dias. */
    confirmations: occurrence.stillThereCount,
    /** Pessoas que indicaram "parece resolvido" nos últimos 30 dias. */
    resolvedVotes: occurrence.resolvedCount,
    supports: occurrence.supportCount,
    lastActivityAt: occurrence.lastSituationAt,
    /** Votação de situação fechada (status oficial encerrado). */
    frozen,
    stale: !frozen && now.getTime() - lastActivity.getTime() >= COMMUNITY_RULES.staleAfterMs,
  };
}

export function toPublicOccurrence(input: {
  occurrence: Occurrence & {
    category: { id: string; name: string };
    subcategory: { id: string; name: string } | null;
    media: OccurrenceMedia[];
    /** Só as avaliações "incorreta" antigas (as demais foram migradas, D-036). */
    evaluations: { type: EvaluationType }[];
  };
}) {
  const { occurrence } = input;
  // Contagens no formato antigo, para o app que ainda não atualizou (D-036).
  const incorrect = occurrence.evaluations.filter((e) => e.type === "INCORRETA").length;
  const votes: VoteCount = {
    UTIL: occurrence.supportCount,
    PERSISTE: occurrence.stillThereCount,
    INCORRETA: incorrect,
    total: occurrence.supportCount + occurrence.stillThereCount + incorrect,
  };

  return {
    id: occurrence.id,
    title: occurrence.title,
    description: occurrence.description,
    status: occurrence.status,
    category: occurrence.category,
    // null em ocorrências anteriores às subcategorias (D-022) e na categoria "Outros".
    subcategory: occurrence.subcategory,
    latitude: Number(occurrence.latitude),
    longitude: Number(occurrence.longitude),
    thumbnailUrl: occurrence.media[0]?.thumbnailUrl ?? null,
    votes,
    community: communityView(occurrence),
    /** Oculta por denúncias/moderação (D-037): só o autor e a moderação chegam a ver. */
    hidden: Boolean(occurrence.hiddenAt),
    createdAt: occurrence.createdAt,
  };
}

export function toAdminOccurrence(input: {
  occurrence: Occurrence & {
    category: { id: string; name: string };
    subcategory: { id: string; name: string } | null;
    media: OccurrenceMedia[];
    evaluations: { type: EvaluationType }[];
    user: {
      id: string;
      name: string;
      email: string;
      /** null em contas criadas depois da D-035 (cadastro sem CPF). */
      cpf: string | null;
      cep: string;
      neighborhood: string;
    };
  };
}) {
  return {
    ...toPublicOccurrence(input),
    description: input.occurrence.description,
    author: input.occurrence.user,
    media: input.occurrence.media.map((item) => ({
      id: item.id,
      url: item.url,
      thumbnailUrl: item.thumbnailUrl,
      publicId: item.publicId,
      createdAt: item.createdAt,
    })),
    updatedAt: input.occurrence.updatedAt,
    /** Removida pelo autor (D-032); só a visão do gestor/admin mostra. */
    deletedAt: input.occurrence.deletedAt,
  };
}
