import type { CommunityState, OccurrenceStatus, SituationKind } from "@prisma/client";

/**
 * Motor do estado comunitário (D-036; plano gamificacao-e-validacao-comunitaria, seções 6 e 8).
 * Lógica PURA (sem banco): recebe os votos vigentes e devolve o próximo estado. Testada em
 * `test/community-state.test.ts`. Todos os prazos e limites ficam aqui.
 *
 * Camada separada do status oficial: nada aqui altera `Occurrence.status`.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const COMMUNITY_RULES = {
  /** Votos mais antigos que isto não contam (vida útil de uma observação de rua). */
  voteWindowMs: 30 * DAY,
  /** Contas mais novas que isto votam, mas o voto não conta (contas criadas para votar). */
  minAccountAgeMs: 24 * HOUR,
  /** Intervalo mínimo entre mudanças de voto da mesma pessoa na mesma ocorrência. */
  voteChangeIntervalMs: 24 * HOUR,
  /** Pessoas diferentes confirmando para "Confirmada". */
  minConfirmations: 2,
  /** Pessoas diferentes dizendo "parece resolvido" para atingir o limite de resolução. */
  minResolvers: 3,
  /** Proporção mínima de "resolvido" entre os votos válidos. */
  resolvedRatio: 0.75,
  /** "Possivelmente resolvida" vira "resolvida pela comunidade" depois disto sem contestação. */
  quarantineMs: 7 * DAY,
  /** Até quando uma resolução da comunidade pode ser reaberta. */
  reopenWindowMs: 90 * DAY,
  /** Pessoas com "ainda está aqui" depois da resolução para reabrir. */
  reopenConfirmations: 2,
  /** Sem atividade de situação por este tempo, a ocorrência aparece como desatualizada. */
  staleAfterMs: 60 * DAY,
  /** Sem atividade por este tempo, o autor é perguntado se o problema continua. */
  askAuthorAfterMs: 30 * DAY,
  /** Faixas de distância (metros) do voto — só registradas, não pesam na Fase 1. */
  nearMeters: 300,
  midMeters: 2000,
} as const;

/** Status oficiais finais: o estado comunitário congela e a votação de situação fecha. */
export const FINAL_OFFICIAL_STATUSES: readonly OccurrenceStatus[] = ["RESOLVIDA", "ARQUIVADA", "INVALIDA"];

export function isOfficialFinal(status: OccurrenceStatus) {
  return FINAL_OFFICIAL_STATUSES.includes(status);
}

export type CurrentVote = {
  userId: string;
  kind: SituationKind;
  createdAt: Date;
  suspicious: boolean;
  /** Data de criação da conta de quem votou. */
  userCreatedAt: Date;
  /** Peso pela confiabilidade (Fase 3, D-038): 0,5 a 1,5. Ausente = 1. */
  weight?: number;
};

export type StoredCommunity = {
  state: CommunityState;
  stateAt: Date;
};

/**
 * Estado que vale AGORA: a quarentena vencida já conta como "resolvida pela comunidade"
 * (cálculo na leitura; gravado na próxima escrita com a data real do vencimento).
 */
export function effectiveState(stored: StoredCommunity, now: Date): StoredCommunity {
  if (stored.state === "MAYBE_RESOLVED" && now.getTime() - stored.stateAt.getTime() >= COMMUNITY_RULES.quarantineMs) {
    return { state: "COMMUNITY_RESOLVED", stateAt: new Date(stored.stateAt.getTime() + COMMUNITY_RULES.quarantineMs) };
  }
  return stored;
}

export type Tally = {
  /** Pessoas (sem o autor) com "ainda está aqui" válido. */
  confirmations: number;
  /** Pessoas (com o autor) com "parece resolvido" válido. */
  resolvers: number;
  lastStillThereAt: Date | null;
  lastResolvedAt: Date | null;
  /** O autor disse "parece resolvido" depois do último "ainda está aqui" válido. */
  authorResolved: boolean;
  thresholdReached: boolean;
  /** Somas ponderadas pela confiabilidade (proporção e maioria usam o peso; mínimos contam pessoas). */
  confirmWeight: number;
  resolveWeight: number;
};

export function isValidVote(vote: CurrentVote, now: Date) {
  return (
    !vote.suspicious &&
    now.getTime() - vote.createdAt.getTime() <= COMMUNITY_RULES.voteWindowMs &&
    // Idade da conta NO MOMENTO DO VOTO: voto de conta recém-criada nunca passa a contar.
    vote.createdAt.getTime() - vote.userCreatedAt.getTime() >= COMMUNITY_RULES.minAccountAgeMs
  );
}

/** Conta os votos válidos (um por pessoa: o vigente). */
export function tally(votes: readonly CurrentVote[], authorId: string, now: Date): Tally {
  const valid = votes.filter((vote) => isValidVote(vote, now));
  const stillThere = valid.filter((vote) => vote.kind === "STILL_THERE" && vote.userId !== authorId);
  const resolved = valid.filter((vote) => vote.kind === "RESOLVED");
  const latest = (list: CurrentVote[]) =>
    list.reduce<Date | null>((max, vote) => (!max || vote.createdAt > max ? vote.createdAt : max), null);
  const lastStillThereAt = latest(stillThere);
  const lastResolvedAt = latest(resolved);
  const confirmations = stillThere.length;
  const resolvers = resolved.length;
  const weightOf = (list: CurrentVote[]) => list.reduce((sum, vote) => sum + (vote.weight ?? 1), 0);
  const confirmWeight = weightOf(stillThere);
  const resolveWeight = weightOf(resolved);
  const afterLastStill = (date: Date) => !lastStillThereAt || date > lastStillThereAt;

  const authorVote = resolved.find((vote) => vote.userId === authorId);
  const authorResolved = Boolean(authorVote && afterLastStill(authorVote.createdAt));
  const byCommunity =
    resolvers >= COMMUNITY_RULES.minResolvers &&
    resolveWeight / (resolveWeight + confirmWeight) >= COMMUNITY_RULES.resolvedRatio &&
    Boolean(lastResolvedAt && afterLastStill(lastResolvedAt));

  return {
    confirmations,
    resolvers,
    lastStillThereAt,
    lastResolvedAt,
    authorResolved,
    thresholdReached: byCommunity || authorResolved,
    confirmWeight,
    resolveWeight,
  };
}

/**
 * Próximo estado a partir do estado efetivo e dos votos válidos. Regras (plano, seção 6):
 * - aberta (sem confirmação, confirmada, em verificação, reaberta) → possivelmente resolvida
 *   ao atingir o limite; senão confirmada (≥ 2 e maioria); senão em verificação (algum
 *   "resolvido"); reaberta se mantém até haver confirmações ou novo "resolvido";
 * - possivelmente resolvida: 1 "ainda está aqui" de outra pessoa depois do início → reaberta;
 * - resolvida pela comunidade: até 90 dias, 2 pessoas com "ainda está aqui" depois → reaberta.
 */
export function nextState(current: StoredCommunity, votes: readonly CurrentVote[], authorId: string, now: Date) {
  const t = tally(votes, authorId, now);
  const stillThereAfter = (date: Date) =>
    new Set(
      votes
        .filter((v) => isValidVote(v, now) && v.kind === "STILL_THERE" && v.userId !== authorId && v.createdAt > date)
        .map((v) => v.userId),
    ).size;

  let state: CommunityState = current.state;
  switch (current.state) {
    case "MAYBE_RESOLVED":
      if (stillThereAfter(current.stateAt) >= 1) state = "REOPENED";
      break;
    case "COMMUNITY_RESOLVED": {
      const withinWindow = now.getTime() - current.stateAt.getTime() <= COMMUNITY_RULES.reopenWindowMs;
      if (withinWindow && stillThereAfter(current.stateAt) >= COMMUNITY_RULES.reopenConfirmations) state = "REOPENED";
      break;
    }
    default:
      if (t.thresholdReached) state = "MAYBE_RESOLVED";
      else if (t.confirmations >= COMMUNITY_RULES.minConfirmations && t.confirmWeight > t.resolveWeight) state = "CONFIRMED";
      else if (t.resolvers >= 1) state = "CHECKING";
      else if (current.state === "REOPENED") state = "REOPENED";
      else state = "NONE";
  }
  return { state, tally: t };
}

/** Faixa de distância entre quem vota e a ocorrência (as coordenadas não são guardadas). */
export function distanceBucket(
  from: { latitude: number; longitude: number } | null,
  to: { latitude: number; longitude: number },
): "NEAR" | "MID" | "FAR" | "UNKNOWN" {
  if (!from) return "UNKNOWN";
  const meters = distanceMeters(from, to);
  if (meters < COMMUNITY_RULES.nearMeters) return "NEAR";
  if (meters < COMMUNITY_RULES.midMeters) return "MID";
  return "FAR";
}

export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}
