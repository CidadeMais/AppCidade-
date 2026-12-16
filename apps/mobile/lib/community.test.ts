// Rodar na raiz do repositório: npx vitest run apps/mobile/lib
import { describe, expect, it } from "vitest";
import {
  COMMUNITY_VISUAL,
  communityFootnote,
  communityHeadline,
  displayName,
  reasonsSummary,
  reportReasonsFor,
  shouldAskAuthor,
  timeAgo,
  timelineLabel,
  voteChangeWait,
} from "./community";
import type { CommunityInfo, PublicOccurrence } from "./types";

const NOW = new Date("2026-12-08T12:00:00Z").getTime();
const DAY = 86_400_000;
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const base: CommunityInfo = {
  state: "NONE",
  since: iso(0),
  confirmations: 0,
  resolvedVotes: 0,
  supports: 0,
  lastActivityAt: null,
  frozen: false,
  stale: false,
};

describe("textos da comunidade (D-036)", () => {
  it("nunca diz 'resolvido' puro: sempre 'parece', 'segundo a comunidade' e N pessoas", () => {
    expect(communityHeadline({ ...base, state: "CONFIRMED", confirmations: 3 })).toBe("Confirmada por 3 pessoas.");
    expect(communityHeadline({ ...base, state: "MAYBE_RESOLVED", resolvedVotes: 1 })).toMatch(/^1 pessoa indicou que pode ter sido resolvida/);
    expect(communityHeadline({ ...base, state: "MAYBE_RESOLVED", resolvedVotes: 3 })).toMatch(/^3 pessoas indicaram/);
    expect(communityHeadline({ ...base, state: "COMMUNITY_RESOLVED" })).toMatch(/segundo a comunidade/);
    for (const v of Object.values(COMMUNITY_VISUAL)) expect(v.label).not.toBe("Resolvida");
  });

  it("tempo relativo e linha de apoio", () => {
    expect(timeAgo(iso(30_000), NOW)).toBe("agora há pouco");
    expect(timeAgo(iso(3 * 3_600_000), NOW)).toBe("há 3 h");
    expect(timeAgo(iso(DAY), NOW)).toBe("há 1 dia");
    expect(communityFootnote({ ...base, lastActivityAt: iso(2 * DAY), supports: 4 }, NOW)).toBe(
      "Última verificação há 2 dias · 4 pessoas afetadas",
    );
    expect(communityFootnote(base, NOW)).toBe("");
  });

  it("espera para mudar o voto", () => {
    expect(voteChangeWait(undefined, NOW)).toBeNull();
    expect(voteChangeWait(iso(-5 * 3_600_000 + 1), NOW)).toBe("em 5 h");
    expect(voteChangeWait(iso(60_000), NOW)).toBeNull();
  });

  it("pergunta ao autor só depois de 30 dias parada e se não estiver em resolução", () => {
    const occ = (over: Partial<PublicOccurrence>): PublicOccurrence =>
      ({
        id: "o",
        title: "t",
        status: "REPORTADA",
        category: { id: "c", name: "Outros" },
        latitude: 0,
        longitude: 0,
        thumbnailUrl: null,
        votes: { UTIL: 0, PERSISTE: 0, INCORRETA: 0, total: 0 },
        createdAt: iso(40 * DAY),
        community: base,
        viewer: { isAuthor: true, canEdit: true, myVote: null, supported: false },
        ...over,
      }) as PublicOccurrence;
    expect(shouldAskAuthor(occ({}), NOW)).toBe(true);
    expect(shouldAskAuthor(occ({ createdAt: iso(10 * DAY) }), NOW)).toBe(false);
    expect(shouldAskAuthor(occ({ viewer: { isAuthor: false, canEdit: false, myVote: null, supported: false } }), NOW)).toBe(false);
    expect(shouldAskAuthor(occ({ community: { ...base, state: "MAYBE_RESOLVED" } }), NOW)).toBe(false);
    expect(shouldAskAuthor(occ({ community: { ...base, frozen: true } }), NOW)).toBe(false);
  });

  it("rótulos da linha do tempo", () => {
    const status = (s: string) => (s === "EM_ATENDIMENTO" ? "Em atendimento" : s);
    expect(timelineLabel({ type: "CREATED" }, status)).toBe("Ocorrência registrada");
    expect(timelineLabel({ type: "OFFICIAL_STATUS", to: "EM_ATENDIMENTO" }, status)).toBe("Prefeitura: Em atendimento");
    expect(timelineLabel({ type: "COMMUNITY_STATE", to: "REOPENED" }, status)).toBe("Comunidade: reaberta");
  });
});

describe("comentários e denúncia (D-037)", () => {
  it("nome de exibição igual ao da API", () => {
    expect(displayName("Maria da Silva Santos")).toBe("Maria S.");
    expect(displayName("  Pedro  ")).toBe("Pedro");
    expect(displayName("")).toBe("Morador");
  });

  it("motivos por tipo de conteúdo e resumo da fila", () => {
    expect(reportReasonsFor("COMMENT")).toEqual(["FALSE", "INAPPROPRIATE"]);
    expect(reportReasonsFor("OCCURRENCE")).toHaveLength(4);
    expect(reasonsSummary({ DUPLICATE: 1, FALSE: 3 })).toBe("Informação falsa 3 · Duplicada 1");
  });
});

