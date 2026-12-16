import { describe, expect, it } from "vitest";
import {
  COMMUNITY_RULES,
  distanceBucket,
  effectiveState,
  nextState,
  tally,
  type CurrentVote,
} from "../src/modules/community/community-state.js";

// Motor do estado comunitário (D-036): regras da seção 6/8 do plano de gamificação.

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-08T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const AUTHOR = "autor";

/** Voto vigente de uma pessoa com conta antiga (válida), feito há `days` dias. */
const vote = (userId: string, kind: CurrentVote["kind"], days = 1, extra: Partial<CurrentVote> = {}): CurrentVote => ({
  userId,
  kind,
  createdAt: ago(days),
  suspicious: false,
  userCreatedAt: ago(365),
  ...extra,
});
const open = (state: "NONE" | "CONFIRMED" | "CHECKING" | "REOPENED" = "NONE", days = 10) => ({ state, stateAt: ago(days) });

describe("votos válidos", () => {
  it("só contam votos dos últimos 30 dias, não suspeitos, de conta com 24 h no momento do voto", () => {
    const t = tally(
      [
        vote("a", "STILL_THERE", 1),
        vote("b", "STILL_THERE", 31), // fora da janela
        vote("c", "STILL_THERE", 1, { suspicious: true }),
        vote("d", "STILL_THERE", 1, { userCreatedAt: ago(1.5) }), // conta com 12 h ao votar
        vote("e", "STILL_THERE", 1, { userCreatedAt: ago(3) }),
      ],
      AUTHOR,
      NOW,
    );
    expect(t.confirmations).toBe(2); // a, e
  });

  it("o 'ainda está aqui' do autor não confirma a própria ocorrência", () => {
    const t = tally([vote(AUTHOR, "STILL_THERE"), vote("a", "STILL_THERE")], AUTHOR, NOW);
    expect(t.confirmations).toBe(1);
  });
});

describe("transições", () => {
  it("2 pessoas diferentes confirmando → Confirmada", () => {
    expect(nextState(open(), [vote("a", "STILL_THERE")], AUTHOR, NOW).state).toBe("NONE");
    expect(nextState(open(), [vote("a", "STILL_THERE"), vote("b", "STILL_THERE")], AUTHOR, NOW).state).toBe("CONFIRMED");
  });

  it("primeiro 'parece resolvido' sem maioria → Em verificação", () => {
    const votes = [vote("a", "STILL_THERE", 3), vote("b", "STILL_THERE", 3), vote("c", "RESOLVED", 1)];
    expect(nextState(open("CONFIRMED"), votes, AUTHOR, NOW).state).toBe("CONFIRMED"); // maioria ainda confirma
    const tie = [vote("a", "STILL_THERE", 3), vote("c", "RESOLVED", 1)];
    expect(nextState(open(), tie, AUTHOR, NOW).state).toBe("CHECKING");
  });

  it("limite de resolução: ≥ 3 pessoas, ≥ 75% e recência → Possivelmente resolvida", () => {
    const three = [vote("r1", "RESOLVED", 2), vote("r2", "RESOLVED", 1), vote("r3", "RESOLVED", 1)];
    expect(nextState(open("CONFIRMED"), three, AUTHOR, NOW).state).toBe("MAYBE_RESOLVED");
    // 2 pessoas não bastam.
    expect(nextState(open(), three.slice(0, 2), AUTHOR, NOW).state).toBe("CHECKING");
    // 3 × 2 = 60%: abaixo de 75% e sem maioria clara → Em verificação.
    const split = [...three, vote("s1", "STILL_THERE", 5), vote("s2", "STILL_THERE", 5)];
    expect(nextState(open(), split, AUTHOR, NOW).state).toBe("CHECKING");
  });

  it("exemplo do plano (12 × 2): votos antigos não seguram; os mais recentes seguram", () => {
    const resolvers = Array.from({ length: 12 }, (_, i) => vote(`r${i}`, "RESOLVED", 5));
    const oldStill = [vote("s1", "STILL_THERE", 29), vote("s2", "STILL_THERE", 29)];
    expect(nextState(open("CONFIRMED"), [...resolvers, ...oldStill], AUTHOR, NOW).state).toBe("MAYBE_RESOLVED");
    // Os 2 "ainda está aqui" são de ontem (depois de todos os "resolvido"): falta recência.
    const recentStill = [vote("s1", "STILL_THERE", 1), vote("s2", "STILL_THERE", 1)];
    expect(nextState(open("CONFIRMED"), [...resolvers, ...recentStill], AUTHOR, NOW).state).not.toBe("MAYBE_RESOLVED");
  });

  it("'parece resolvido' do autor é sinal forte → Possivelmente resolvida", () => {
    expect(nextState(open(), [vote(AUTHOR, "RESOLVED")], AUTHOR, NOW).state).toBe("MAYBE_RESOLVED");
    // ...mas não se alguém confirmou depois dele.
    const later = [vote(AUTHOR, "RESOLVED", 3), vote("a", "STILL_THERE", 1)];
    expect(nextState(open(), later, AUTHOR, NOW).state).toBe("CHECKING");
  });

  it("quarentena: 1 contestação de outra pessoa → Reaberta; 7 dias sem contestação → resolvida pela comunidade", () => {
    const maybe = { state: "MAYBE_RESOLVED" as const, stateAt: ago(2) };
    const votes = [vote("r1", "RESOLVED", 3), vote("r2", "RESOLVED", 3), vote("r3", "RESOLVED", 3)];
    expect(nextState(maybe, [...votes, vote("x", "STILL_THERE", 1)], AUTHOR, NOW).state).toBe("REOPENED");
    // O autor dizendo "ainda está aqui" não contesta.
    expect(nextState(maybe, [...votes, vote(AUTHOR, "STILL_THERE", 1)], AUTHOR, NOW).state).toBe("MAYBE_RESOLVED");

    const expired = effectiveState({ state: "MAYBE_RESOLVED", stateAt: ago(8) }, NOW);
    expect(expired.state).toBe("COMMUNITY_RESOLVED");
    expect(expired.stateAt.getTime()).toBe(ago(8).getTime() + COMMUNITY_RULES.quarantineMs);
    expect(effectiveState({ state: "MAYBE_RESOLVED", stateAt: ago(6) }, NOW).state).toBe("MAYBE_RESOLVED");
  });

  it("resolvida pela comunidade reabre com 2 pessoas em até 90 dias", () => {
    const resolved = { state: "COMMUNITY_RESOLVED" as const, stateAt: ago(10) };
    expect(nextState(resolved, [vote("x", "STILL_THERE", 1)], AUTHOR, NOW).state).toBe("COMMUNITY_RESOLVED");
    expect(nextState(resolved, [vote("x", "STILL_THERE", 1), vote("y", "STILL_THERE", 2)], AUTHOR, NOW).state).toBe("REOPENED");
    // Confirmações de antes da resolução não reabrem.
    expect(nextState(resolved, [vote("x", "STILL_THERE", 12), vote("y", "STILL_THERE", 1)], AUTHOR, NOW).state).toBe("COMMUNITY_RESOLVED");
  });

  it("reaberta se mantém até haver confirmações ou novo 'resolvido'", () => {
    expect(nextState(open("REOPENED"), [vote("x", "STILL_THERE", 1)], AUTHOR, NOW).state).toBe("REOPENED");
    expect(nextState(open("REOPENED"), [vote("x", "STILL_THERE"), vote("y", "STILL_THERE")], AUTHOR, NOW).state).toBe("CONFIRMED");
    expect(nextState(open("REOPENED"), [vote("x", "STILL_THERE", 2), vote("r", "RESOLVED", 1)], AUTHOR, NOW).state).toBe("CHECKING");
  });
});

describe("faixa de distância (só registrada)", () => {
  const point = { latitude: -23.9618, longitude: -46.3333 };
  it("perto (< 300 m), médio (< 2 km), longe e sem localização", () => {
    expect(distanceBucket({ latitude: -23.9610, longitude: -46.3333 }, point)).toBe("NEAR"); // ~90 m
    expect(distanceBucket({ latitude: -23.9718, longitude: -46.3333 }, point)).toBe("MID"); // ~1,1 km
    expect(distanceBucket({ latitude: -24.0118, longitude: -46.3333 }, point)).toBe("FAR"); // ~5,6 km
    expect(distanceBucket(null, point)).toBe("UNKNOWN");
  });
});
