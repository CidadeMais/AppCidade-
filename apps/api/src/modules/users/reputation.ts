import type { EvaluationType } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";

/**
 * REGRA PROVISÓRIA DE REPUTAÇÃO (D-024) — único lugar onde ela existe.
 *
 * As avaliações não têm nota: são UTIL, PERSISTE ou INCORRETA. Para exibir na escala do
 * Figma (0–5, ex.: "4.8"):
 *   reputação = 5 × (positivas ÷ total), com 1 casa decimal
 * Positivas: UTIL (o relato ajudou) e PERSISTE (alguém confirmou que o problema existe).
 * Negativa: INCORRETA.
 *
 * Só contam avaliações RECEBIDAS nas ocorrências do usuário, sem os votos dele mesmo. Cada
 * pessoa vota no máximo uma vez por ocorrência (unique userId+occurrenceId), então não há
 * duplicatas. Sem avaliações recebidas → score null ("Sem avaliações"), nunca zero.
 */
export const REPUTATION_SCALE = 5;

const POSITIVE: ReadonlySet<EvaluationType> = new Set(["UTIL", "PERSISTE"]);

export type Reputation = {
  /** 0–5 com uma casa decimal; null quando ainda não há avaliações recebidas. */
  score: number | null;
  scale: number;
  positive: number;
  received: number;
};

export function computeReputation(counts: Partial<Record<EvaluationType, number>>): Reputation {
  let received = 0;
  let positive = 0;
  for (const [type, count] of Object.entries(counts) as Array<[EvaluationType, number]>) {
    received += count;
    if (POSITIVE.has(type)) {
      positive += count;
    }
  }

  return {
    score: received === 0 ? null : Math.round((REPUTATION_SCALE * positive * 10) / received) / 10,
    scale: REPUTATION_SCALE,
    positive,
    received,
  };
}

/**
 * Conta no banco o que outras pessoas deram às ocorrências do autor. Desde a D-036, "útil" é o
 * apoio ("também me afeta") e "persiste" é o voto vigente "ainda está aqui"; "incorreta" segue
 * nas avaliações antigas até a denúncia (Fase 2). O significado da nota não muda.
 */
export async function getUserReputation(userId: string) {
  const [supports, stillThere, incorrect] = await Promise.all([
    prisma.occurrenceSupport.count({ where: { occurrence: { userId }, userId: { not: userId } } }),
    prisma.situationVote.count({
      where: { occurrence: { userId }, userId: { not: userId }, supersededAt: null, kind: "STILL_THERE" },
    }),
    // "Incorreta" virou denúncia "falsa" (D-037); as rejeitadas pela moderação não pesam.
    prisma.contentReport.count({
      where: {
        targetType: "OCCURRENCE",
        reason: "FALSE",
        status: { not: "REJECTED" },
        reporterId: { not: userId },
        targetId: { in: (await prisma.occurrence.findMany({ where: { userId }, select: { id: true } })).map((o) => o.id) },
      },
    }),
  ]);

  return computeReputation({ UTIL: supports, PERSISTE: stillThere, INCORRETA: incorrect });
}
