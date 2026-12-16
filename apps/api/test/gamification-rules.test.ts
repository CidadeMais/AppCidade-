import { describe, expect, it } from "vitest";
import { cappedPoints, computeTrust, levelFor, saoPauloDay, voteWeight } from "../src/modules/gamification/rules.js";

// Regras puras da Fase 3 (D-038): níveis, confiabilidade, peso e teto diário.

describe("níveis (tabela 7.4)", () => {
  it("limites e progresso até o próximo", () => {
    expect(levelFor(0)).toMatchObject({ number: 1, name: "Morador atento", nextMin: 20, progress: 0 });
    expect(levelFor(19).number).toBe(1);
    expect(levelFor(20)).toMatchObject({ number: 2, name: "Observador" });
    expect(levelFor(69)).toMatchObject({ number: 3, name: "Colaborador", progress: 9 / 90 });
    expect(levelFor(1500)).toMatchObject({ number: 6, nextMin: null, progress: 1 });
  });
});

describe("confiabilidade (seção 7.3)", () => {
  it("começa em 0,5 e só se afasta com histórico", () => {
    expect(computeTrust(0, 0)).toMatchObject({ score: 0.5, tier: "NEW" });
    expect(computeTrust(1, 0).tier).toBe("NEW"); // 1 caso não julga ninguém
    expect(computeTrust(5, 0)).toMatchObject({ tier: "TRUSTED" }); // 7/9 ≈ 0,78
    expect(computeTrust(20, 0)).toMatchObject({ tier: "HIGHLY_TRUSTED" }); // 22/24
    expect(computeTrust(18, 4).tier).toBe("TRUSTED"); // 20/26 ≈ 0,77 < 0,8
    expect(computeTrust(1, 9)).toMatchObject({ tier: "FORMING" }); // 3/14 ≈ 0,21: uso interno
  });

  it("peso do voto entre 0,5 e 1,5; quem é novo pesa 1", () => {
    expect(voteWeight(0.5)).toBe(1);
    expect(voteWeight(0)).toBe(0.5);
    expect(voteWeight(1)).toBe(1.5);
    expect(voteWeight(computeTrust(1, 9).score)).toBeLessThan(1);
  });
});

describe("teto diário de 30 pontos vindos de votos", () => {
  it("reduz o que passa do teto e não mexe em penalidades", () => {
    expect(cappedPoints(3, 0)).toBe(3);
    expect(cappedPoints(3, 28)).toBe(2);
    expect(cappedPoints(2, 30)).toBe(0);
    expect(cappedPoints(-10, 30)).toBe(-10);
  });

  it("o dia é o de São Paulo", () => {
    expect(saoPauloDay(new Date("2026-12-09T02:30:00Z"))).toBe("2026-12-08"); // 23h30 do dia 8 em SP
    expect(saoPauloDay(new Date("2026-12-09T03:30:00Z"))).toBe("2026-12-09");
  });
});
