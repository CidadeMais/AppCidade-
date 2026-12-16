import type { Gamification, NotificationType, TrustTier } from "./types";

/**
 * Textos e ícones da gamificação (D-038). Lógica pura, testada em `gamification.test.ts`.
 * Sem ranking: o perfil mostra o progresso da própria pessoa.
 */

export const TRUST_VISUAL: Record<TrustTier, { icon: string; hint: string }> = {
  NEW: { icon: "leaf-outline", hint: "Ainda com poucas contribuições decididas." },
  FORMING: { icon: "construct-outline", hint: "Suas contribuições ainda estão sendo confirmadas pela comunidade." },
  TRUSTED: { icon: "shield-checkmark-outline", hint: "Suas contribuições costumam se confirmar." },
  HIGHLY_TRUSTED: { icon: "ribbon-outline", hint: "Suas contribuições quase sempre se confirmam." },
};

/** "+10", "−10", "0". */
export function formatPoints(points: number) {
  if (points > 0) return `+${points}`;
  if (points < 0) return `−${Math.abs(points)}`;
  return "0";
}

/** Linha de progresso: "12 pontos para Colaborador" ou "Nível máximo". */
export function nextLevelText(g: Gamification) {
  if (g.level.nextMin === null || !g.level.nextName) return "Você chegou ao nível máximo.";
  const positiveNow = g.level.min + Math.round(g.level.progress * (g.level.nextMin - g.level.min));
  const missing = Math.max(0, g.level.nextMin - positiveNow);
  return `${missing === 1 ? "1 ponto" : `${missing} pontos`} para ${g.level.nextName}`;
}

/** Pendentes: "18 pontos aguardando confirmação". */
export function pendingText(g: Gamification) {
  if (g.pendingPoints <= 0) return null;
  return `${g.pendingPoints === 1 ? "1 ponto aguardando" : `${g.pendingPoints} pontos aguardando`} confirmação`;
}

export const NOTIFICATION_ICON: Record<NotificationType, string> = {
  COMMUNITY_STATE: "people-outline",
  OFFICIAL_STATUS: "business-outline",
  NEW_COMMENT: "chatbubble-ellipses-outline",
  MODERATION: "shield-outline",
  POINTS: "star-outline",
  LEVEL_UP: "trophy-outline",
};

/** Contador do ícone de notificações: até 9, depois "9+". */
export function badgeText(unread: number) {
  if (unread <= 0) return null;
  return unread > 9 ? "9+" : String(unread);
}
