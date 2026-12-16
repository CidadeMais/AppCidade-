import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { deleteStoredImage } from "../src/services/upload.js";

// Fase 3 (D-038): consolidação de pontos, nível, confiabilidade, peso, detecção e notificações.

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const DAY = 24 * 60 * 60 * 1000;
const createdUserIds: string[] = [];
let app: Awaited<ReturnType<typeof buildApp>>;
let outrosId = "";
let gestor = "";

type Res = { status: number; body: Record<string, any> };

async function request(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  options: { token?: string; body?: unknown; payload?: Buffer; headers?: Record<string, string> } = {},
): Promise<Res> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await app.inject({
    method,
    url,
    headers,
    payload: options.payload ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
  });
  let json: unknown = null;
  try {
    json = response.json();
  } catch {
    json = response.body;
  }
  return { status: response.statusCode, body: json as Record<string, any> };
}

let seq = 0;
/** Conta com `ageDays` dias (padrão 10: votos válidos e fora da regra de contas novas). */
async function user(name: string, ageDays = 10) {
  seq += 1;
  const res = await request("POST", "/auth/register", {
    body: { name, email: `pontos-${Date.now()}-${seq}@cidade.plus`, password: "senha1234", cep: "11030000" },
  });
  expect(res.status).toBe(200);
  const id = String(res.body.user.id);
  createdUserIds.push(id);
  await prisma.user.update({ where: { id }, data: { createdAt: new Date(Date.now() - ageDays * DAY) } });
  return { id, token: String(res.body.accessToken) };
}

async function occurrence(token: string, latitude = -23.9501) {
  const boundary = "----CidadePlusPontos";
  const upload = await request("POST", "/uploads/image", {
    token,
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="f.png"\r\nContent-Type: image/png\r\n\r\n`),
      PNG_1X1,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  });
  const res = await request("POST", "/occurrences", {
    token,
    body: {
      title: "Teste de pontos",
      description: "Criada pelo teste da Fase 3.",
      latitude,
      longitude: -46.3101,
      categoryId: outrosId,
      media: [{ url: upload.body.url, thumbnailUrl: upload.body.thumbnailUrl, publicId: upload.body.publicId }],
    },
  });
  expect(res.status).toBe(200);
  return String(res.body.id);
}

const vote = (token: string, id: string, kind: "STILL_THERE" | "RESOLVED") =>
  request("PUT", `/occurrences/${id}/situation`, { token, body: { kind } });
const profile = async (token: string) => (await request("GET", "/me/profile", { token })).body.gamification;
const notifications = async (token: string) => (await request("GET", "/me/notifications", { token })).body;

/** Insere eventos já concedidos (histórico) para testar teto, nível e confiabilidade. */
async function grantedHistory(userId: string, count: number, points: number, type = "SITUATION_STILL_THERE" as const) {
  await prisma.contributionEvent.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      userId,
      type,
      points,
      refType: "SITUATION_VOTE",
      refId: `historico-${userId}-${i}`,
      status: "GRANTED" as const,
      decisionReason: "CONFIRMED",
      decidedAt: new Date(),
    })),
  });
}

describe("Fase 3: pontos, nível, confiabilidade e notificações (D-038)", () => {
  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    const categories = (await request("GET", "/categories")).body as unknown as Array<{ id: string; name: string }>;
    outrosId = categories.find((c) => c.name === "Outros")!.id;
    const login = await request("POST", "/auth/login", {
      body: { email: "gestor@cidade.plus", password: process.env.SEED_MANAGER_PASSWORD ?? "gestor1234" },
    });
    gestor = String(login.body.accessToken);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const media = await prisma.occurrenceMedia.findMany({ where: { occurrence: { userId: { in: createdUserIds } } } });
      await Promise.all(media.map((m) => deleteStoredImage(m.publicId)));
      await prisma.occurrence.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
    await prisma.$disconnect();
  });

  it("confirmação concede: +10 ao autor e +2 a quem confirmou, com notificações", async () => {
    const autor = await user("Autor Pontos");
    const a = await user("Verificador A");
    const b = await user("Verificador B");
    const id = await occurrence(autor.token);
    expect(await profile(autor.token)).toMatchObject({ points: 0, pendingPoints: 10, level: { number: 1, name: "Morador atento" } });

    await vote(a.token, id, "STILL_THERE");
    await vote(b.token, id, "STILL_THERE");

    expect(await profile(autor.token)).toMatchObject({ points: 10, pendingCount: 0 });
    expect(await profile(a.token)).toMatchObject({ points: 2 });

    const list = await notifications(autor.token);
    expect(list.items.map((n: any) => n.type)).toEqual(["POINTS", "COMMUNITY_STATE"]);
    expect(list.items[0]).toMatchObject({ title: "Você ganhou 10 pontos", points: 10, read: false });
    expect(list.items[1].title).toBe("Sua ocorrência foi confirmada");
    expect(list.unread).toBe(2);

    expect((await request("POST", "/me/notifications/read", { token: autor.token, body: {} })).body.updated).toBe(2);
    expect((await request("GET", "/me/notifications/unread", { token: autor.token })).body.unread).toBe(0);
  });

  it("status oficial adiante concede a criação e avisa o autor", async () => {
    const autor = await user("Autor Oficial");
    const id = await occurrence(autor.token);
    expect((await request("PATCH", `/admin/occurrences/${id}/status`, { token: gestor, body: { status: "RECEBIDA" } })).status).toBe(200);
    expect(await profile(autor.token)).toMatchObject({ points: 10 });
    const list = await notifications(autor.token);
    expect(list.items.find((n: any) => n.type === "OFFICIAL_STATUS")?.body).toMatch(/agora está recebida/);
  });

  it("'parece resolvido' só é concedido 30 dias depois da resolução; reaberta reverte", async () => {
    const autor = await user("Autor Resolve");
    const [r1, r2, r3] = await Promise.all([user("Res Um"), user("Res Dois"), user("Res Tres")]);
    const id = await occurrence(autor.token);
    for (const r of [r1, r2, r3]) await vote(r.token, id, "RESOLVED");
    expect(await profile(r1.token)).toMatchObject({ points: 0, pendingPoints: 3 });

    // 40 dias depois do início da quarentena: resolvida há 33 dias, sem reabrir.
    await prisma.occurrence.update({ where: { id }, data: { communityStateAt: new Date(Date.now() - 40 * DAY) } });
    expect(await profile(r1.token)).toMatchObject({ points: 3 });

    // Outra ocorrência: resolvida e depois reaberta → reverte (erro na confiabilidade).
    const id2 = await occurrence(autor.token, -23.9511);
    const x = await user("Contesta");
    await vote(r2.token, id2, "RESOLVED");
    await vote(autor.token, id2, "RESOLVED"); // autor: sinal forte → possivelmente
    await vote(x.token, id2, "STILL_THERE"); // contestação → reaberta
    await request("GET", "/me/profile", { token: r2.token });
    const ev = await prisma.contributionEvent.findFirst({
      where: { userId: r2.id, type: "SITUATION_RESOLVED", refId: { in: (await prisma.situationVote.findMany({ where: { occurrenceId: id2 } })).map((v) => v.id) } },
    });
    expect(ev).toMatchObject({ status: "REVERSED", decisionReason: "REOPENED" });
  });

  it("teto diário: o que passa de 30 pontos de votos é reduzido", async () => {
    const autor = await user("Autor Teto");
    const a = await user("Votante Teto");
    const b = await user("Outro Teto");
    await grantedHistory(a.id, 1, 29);
    const id = await occurrence(autor.token);
    await vote(a.token, id, "STILL_THERE");
    await vote(b.token, id, "STILL_THERE");
    expect(await profile(a.token)).toMatchObject({ points: 30 });
    const ev = await prisma.contributionEvent.findFirst({ where: { userId: a.id, type: "SITUATION_STILL_THERE", status: "GRANTED", decisionReason: "CAPPED" } });
    expect(ev?.points).toBe(1);
  });

  it("subir de nível gera aviso; o nível não cai por penalidade", async () => {
    const autor = await user("Autor Nivel");
    await grantedHistory(autor.id, 1, 15, "OCCURRENCE_CREATED");
    const id = await occurrence(autor.token);
    await prisma.occurrence.update({ where: { id }, data: { status: "RECEBIDA" } }); // concede +10 → 25
    expect((await profile(autor.token)).level).toMatchObject({ number: 2, name: "Observador" });
    const list = await notifications(autor.token);
    expect(list.items.some((n: any) => n.type === "LEVEL_UP" && n.title === "Novo nível: Observador")).toBe(true);

    await prisma.contributionEvent.create({
      data: { userId: autor.id, type: "OCCURRENCE_INVALIDATED", points: -10, refType: "OCCURRENCE", refId: "x", status: "GRANTED" },
    });
    expect(await profile(autor.token)).toMatchObject({ points: 15, level: { number: 2 } });
  });

  it("confiabilidade: faixas no perfil e peso nos votos", async () => {
    const veterana = await user("Veterana Muito Confiavel");
    await grantedHistory(veterana.id, 20, 2);
    expect((await profile(veterana.token)).trust).toMatchObject({ tier: "HIGHLY_TRUSTED", label: "Muito confiável" });
    const nova = await user("Pessoa Nova");
    expect((await profile(nova.token)).trust).toMatchObject({ tier: "NEW", label: "Nova" });

    // 3 "resolvido" (peso 1) × 1 "ainda está aqui" da veterana (peso ~1,42): 3/4,42 < 75%.
    const autor = await user("Autor Peso");
    const rs = await Promise.all([user("Peso Um"), user("Peso Dois"), user("Peso Tres")]);
    const id = await occurrence(autor.token, -23.9521);
    await vote(veterana.token, id, "STILL_THERE");
    for (const r of rs) await vote(r.token, id, "RESOLVED");
    expect((await request("GET", `/occurrences/${id}`)).body.community.state).toBe("CHECKING");

    // Com uma pessoa nova no lugar da veterana (peso 1): 3/4 = 75% → possivelmente resolvida.
    const id2 = await occurrence(autor.token, -23.9531);
    await vote(nova.token, id2, "STILL_THERE");
    for (const r of rs) await vote(r.token, id2, "RESOLVED");
    expect((await request("GET", `/occurrences/${id2}`)).body.community.state).toBe("MAYBE_RESOLVED");
  });

  it("detecção: 3 contas novas votando juntas ficam suspeitas, não contam e os pontos ficam retidos", async () => {
    const autor = await user("Autor Suspeita");
    const novas = await Promise.all([user("Nova Um", 3), user("Nova Dois", 3), user("Nova Tres", 3)]);
    const id = await occurrence(autor.token, -23.9541);
    for (const n of novas) await vote(n.token, id, "STILL_THERE");
    const votes = await prisma.situationVote.findMany({ where: { occurrenceId: id } });
    expect(votes.every((v) => v.suspicious)).toBe(true);
    expect((await request("GET", `/occurrences/${id}`)).body.community).toMatchObject({ state: "NONE", confirmations: 0 });
    expect(await profile(novas[0]!.token)).toMatchObject({ points: 0, pendingPoints: 2 });
  });

  it("comentário na sua ocorrência e moderação geram avisos", async () => {
    const autor = await user("Autor Avisos");
    const vizinho = await user("Lucas Vizinho Souza");
    const id = await occurrence(autor.token, -23.9551);
    await request("POST", `/occurrences/${id}/comments`, { token: vizinho.token, body: { body: "Vi isso hoje de manhã." } });
    const list = await notifications(autor.token);
    expect(list.items[0]).toMatchObject({ type: "NEW_COMMENT", occurrenceId: id });
    expect(list.items[0].body).toBe("Lucas S.: “Vi isso hoje de manhã.”");
  });
});
