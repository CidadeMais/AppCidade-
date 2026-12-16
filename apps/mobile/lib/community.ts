import type { CommunityInfo, CommunityState, PublicOccurrence } from "./types";

/**
 * Textos e ícones da validação comunitária (D-036). Lógica pura, testada em
 * `community.test.ts`. Regras de linguagem do plano (seção 6.5): sempre "parece",
 * "segundo a comunidade" e "N pessoas", nunca "resolvido" puro; o verde "Resolvido" fica
 * reservado ao status oficial.
 */

type Visual = { label: string; icon: string; tone: "neutral" | "strong" | "alert" };

export const COMMUNITY_VISUAL: Record<CommunityState, Visual> = {
  NONE: { label: "Sem confirmação", icon: "ellipse-outline", tone: "neutral" },
  CONFIRMED: { label: "Confirmada", icon: "people-outline", tone: "strong" },
  CHECKING: { label: "Em verificação", icon: "help-circle-outline", tone: "neutral" },
  MAYBE_RESOLVED: { label: "Pode estar resolvida", icon: "hourglass-outline", tone: "neutral" },
  COMMUNITY_RESOLVED: { label: "Resolvida pela comunidade", icon: "checkmark-done-outline", tone: "strong" },
  REOPENED: { label: "Reaberta", icon: "refresh-outline", tone: "alert" },
};

const people = (n: number) => (n === 1 ? "1 pessoa" : `${n} pessoas`);

/** Frase principal do cartão "Situação na comunidade". */
export function communityHeadline(c: CommunityInfo) {
  switch (c.state) {
    case "CONFIRMED":
      return `Confirmada por ${people(c.confirmations)}.`;
    case "CHECKING":
      return "Há relatos divergentes. Você passou por lá?";
    case "MAYBE_RESOLVED":
      return `${people(c.resolvedVotes)} ${c.resolvedVotes === 1 ? "indicou" : "indicaram"} que pode ter sido resolvida. Aguardando 7 dias sem contestação.`;
    case "COMMUNITY_RESOLVED":
      return "Resolvida segundo a comunidade (não confirmado pela prefeitura).";
    case "REOPENED":
      return "Relatos indicam que o problema voltou.";
    default:
      return "Ainda não confirmada por outras pessoas.";
  }
}

/** "há 3 dias", "há 2 h", "agora há pouco". */
export function timeAgo(iso: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 2) return "agora há pouco";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return days === 1 ? "há 1 dia" : `há ${days} dias`;
  const months = Math.round(days / 30);
  return months === 1 ? "há 1 mês" : `há ${months} meses`;
}

/** Linha de apoio: última atividade e quantos se sentem afetados. */
export function communityFootnote(c: CommunityInfo, now = Date.now()) {
  const parts: string[] = [];
  if (c.lastActivityAt) parts.push(`Última verificação ${timeAgo(c.lastActivityAt, now)}`);
  if (c.supports > 0) parts.push(`${people(c.supports)} ${c.supports === 1 ? "afetada" : "afetadas"}`);
  return parts.join(" · ");
}

/** Quanto falta para poder mudar o voto (null = já pode). */
export function voteChangeWait(canChangeAt: string | undefined, now = Date.now()) {
  if (!canChangeAt) return null;
  const ms = new Date(canChangeAt).getTime() - now;
  if (ms <= 0) return null;
  const hours = Math.ceil(ms / 3_600_000);
  return hours <= 1 ? "em menos de 1 h" : `em ${hours} h`;
}

const ASK_AUTHOR_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** Pergunta ao autor depois de 30 dias sem atualização (plano, seção 6.4). */
export function shouldAskAuthor(o: PublicOccurrence, now = Date.now()) {
  const c = o.community;
  if (!o.viewer?.isAuthor || !c || c.frozen) return false;
  if (c.state === "MAYBE_RESOLVED" || c.state === "COMMUNITY_RESOLVED") return false;
  const last = new Date(c.lastActivityAt ?? o.createdAt).getTime();
  return now - last >= ASK_AUTHOR_AFTER_MS;
}

/** Rótulo de um item da linha do tempo. */
export function timelineLabel(item: { type: string; to?: string | null }, statusLabel: (s: string) => string) {
  if (item.type === "CREATED") return "Ocorrência registrada";
  if (item.type === "OFFICIAL_STATUS") return `Prefeitura: ${statusLabel(item.to ?? "")}`;
  const visual = COMMUNITY_VISUAL[item.to as CommunityState];
  return visual ? `Comunidade: ${visual.label.toLowerCase()}` : "Atualização da comunidade";
}

/** "Maria da Silva Santos" → "Maria S." (o mesmo formato da API nos comentários, D-037). */
export function displayName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Morador";
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]} ${parts[parts.length - 1]!.charAt(0).toUpperCase()}.`;
}

export type ReportReason = "FALSE" | "DUPLICATE" | "WRONG_LOCATION" | "INAPPROPRIATE";

/** Motivos de denúncia (D-037). "Local errado" e "duplicada" só fazem sentido para ocorrências. */
export const REPORT_REASONS: Record<ReportReason, { label: string; description: string }> = {
  FALSE: { label: "Informação falsa", description: "O problema não existe ou não é o que foi descrito." },
  DUPLICATE: { label: "Duplicada", description: "Já existe outra ocorrência do mesmo problema." },
  WRONG_LOCATION: { label: "Local errado", description: "O ponto no mapa não corresponde ao problema." },
  INAPPROPRIATE: { label: "Conteúdo inapropriado", description: "Ofensa, exposição de pessoas, spam ou algo fora do tema." },
};

export function reportReasonsFor(target: "OCCURRENCE" | "COMMENT"): ReportReason[] {
  return target === "OCCURRENCE" ? ["FALSE", "DUPLICATE", "WRONG_LOCATION", "INAPPROPRIATE"] : ["FALSE", "INAPPROPRIATE"];
}

/** "Falsa 3 · Duplicada 1" (fila de moderação). */
export function reasonsSummary(reasons: Partial<Record<ReportReason, number>>) {
  return (Object.keys(REPORT_REASONS) as ReportReason[])
    .filter((r) => reasons[r])
    .map((r) => `${REPORT_REASONS[r].label} ${reasons[r]}`)
    .join(" · ");
}

