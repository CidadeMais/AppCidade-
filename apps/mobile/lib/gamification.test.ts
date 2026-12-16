// Rodar na raiz do repositório: npx vitest run apps/mobile/lib
import { describe, expect, it } from "vitest";
import { badgeText, formatPoints, nextLevelText, pendingText } from "./gamification";
import type { Gamification } from "./types";

const g = (over: Partial<Gamification> = {}): Gamification => ({
  points: 48,
  pendingPoints: 0,
  pendingCount: 0,
  level: { number: 2, name: "Observador", min: 20, nextMin: 60, nextName: "Colaborador", progress: 28 / 40 },
  trust: { tier: "NEW", label: "Nova", decided: 2 },
  ...over,
});

describe("textos da gamificação (D-038)", () => {
  it("pontos com sinal", () => {
    expect(formatPoints(10)).toBe("+10");
    expect(formatPoints(-10)).toBe("−10");
    expect(formatPoints(0)).toBe("0");
  });

  it("quanto falta para o próximo nível e nível máximo", () => {
    expect(nextLevelText(g())).toBe("12 pontos para Colaborador");
    expect(nextLevelText(g({ level: { number: 6, name: "Agente da cidade", min: 1000, nextMin: null, nextName: null, progress: 1 } }))).toBe(
      "Você chegou ao nível máximo.",
    );
  });

  it("pendentes e contador do ícone", () => {
    expect(pendingText(g())).toBeNull();
    expect(pendingText(g({ pendingPoints: 12 }))).toBe("12 pontos aguardando confirmação");
    expect(badgeText(0)).toBeNull();
    expect(badgeText(3)).toBe("3");
    expect(badgeText(15)).toBe("9+");
  });
});
