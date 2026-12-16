/**
 * Regras puras de pontos, níveis e confiabilidade (D-038; plano de gamificação, seção 7).
 * Sem banco: testadas em `test/gamification-rules.test.ts`.
 */

/** Níveis (tabela 7.4): nomes cívicos, não competitivos. */
export const LEVELS = [
  { number: 1, name: "Morador atento", min: 0 },
  { number: 2, name: "Observador", min: 20 },
  { number: 3, name: "Colaborador", min: 60 },
  { number: 4, name: "Guardião do bairro", min: 150 },
  { number: 5, name: "Referência local", min: 400 },
  { number: 6, name: "Agente da cidade", min: 1000 },
] as const;

/**
 * Nível a partir dos pontos POSITIVOS concedidos (penalidades não derrubam o nível; só a
 * reversão de algo concedido derruba).
 */
export function levelFor(positivePoints: number) {
  let index = 0;
  for (let i = 0; i < LEVELS.length; i++) if (positivePoints >= LEVELS[i]!.min) index = i;
  const current = LEVELS[index]!;
  const next = LEVELS[index + 1] ?? null;
  return {
    number: current.number,
    name: current.name,
    min: current.min,
    nextMin: next?.min ?? null,
    nextName: next?.name ?? null,
    progress: next ? Math.min(1, (positivePoints - current.min) / (next.min - current.min)) : 1,
  };
}

export type TrustTier = "NEW" | "FORMING" | "TRUSTED" | "HIGHLY_TRUSTED";

/** Confiabilidade com prior Beta(2,2): começa em 0,5 e só se afasta com histórico (seção 7.3). */
export function computeTrust(correct: number, errors: number) {
  const decided = correct + errors;
  const score = (correct + 2) / (decided + 4);
  let tier: TrustTier;
  if (decided < 5) tier = "NEW";
  else if (decided >= 20 && score >= 0.8) tier = "HIGHLY_TRUSTED";
  else if (score >= 0.6) tier = "TRUSTED";
  else tier = "FORMING"; // inclui < 0,35 (uso só interno: peso menor)
  return { score, decided, tier };
}

/** Peso do voto: 0,5 a 1,5 conforme a confiabilidade (quem é novo pesa 1). */
export function voteWeight(score: number) {
  return Math.min(1.5, Math.max(0.5, 0.5 + score));
}

/** Teto diário de pontos vindos de votos e bônus de cobertura (seção 7.2). */
export const DAILY_VOTE_POINTS_CAP = 30;

/** Dia (AAAA-MM-DD) no fuso de São Paulo, para o teto diário. */
export function saoPauloDay(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** Quanto do evento cabe no teto do dia, dado o que já foi concedido naquele dia. */
export function cappedPoints(points: number, alreadyGrantedToday: number) {
  if (points <= 0) return points;
  return Math.max(0, Math.min(points, DAILY_VOTE_POINTS_CAP - alreadyGrantedToday));
}
