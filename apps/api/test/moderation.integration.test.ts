import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { displayName, hasOffensiveLanguage } from "../src/modules/community/comments.service.js";
import { deleteStoredImage } from "../src/services/upload.js";

// Fase 2 (D-037): comentários, denúncia com ocultação automática, moderação e bloqueio.

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const DAY = 24 * 60 * 60 * 1000;
const createdUserIds: string[] = [];
let app: Awaited<ReturnType<typeof buildApp>>;
let outrosId = "";
let admin = "";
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
async function user(name: string) {
  seq += 1;
  const email = `moderacao-${Date.now()}-${seq}@cidade.plus`;
  const res = await request("POST", "/auth/register", { body: { name, email, password: "senha1234", cep: "11030000" } });
  expect(res.status).toBe(200);
  const id = String(res.body.user.id);
  createdUserIds.push(id);
  await prisma.user.update({ where: { id }, data: { createdAt: new Date(Date.now() - 2 * DAY) } });
  return { id, email, token: String(res.body.accessToken), refreshToken: String(res.body.refreshToken) };
}

async function login(email: string, password: string) {
  const res = await request("POST", "/auth/login", { body: { email, password } });
  expect(res.status).toBe(200);
  return String(res.body.accessToken);
}

async function occurrence(token: string) {
  const boundary = "----CidadePlusModeracao";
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
      title: "Teste de moderação",
      description: "Criada pelo teste da Fase 2.",
      latitude: -23.9601,
      longitude: -46.3201,
      categoryId: outrosId,
      media: [{ url: upload.body.url, thumbnailUrl: upload.body.thumbnailUrl, publicId: upload.body.publicId }],
    },
  });
  expect(res.status).toBe(200);
  return String(res.body.id);
}

const report = (token: string, targetType: "OCCURRENCE" | "COMMENT", targetId: string, reason = "INAPPROPRIATE") =>
  request("POST", "/reports", { token, body: { targetType, targetId, reason } });
const comments = async (id: string, token?: string) =>
  ((await request("GET", `/occurrences/${id}/timeline`, { token })).body as unknown as Array<Record<string, any>>).filter(
    (i) => i.type === "COMMENT",
  );

describe("Fase 2: comentários, denúncia e moderação (D-037)", () => {
  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    const categories = (await request("GET", "/categories")).body as unknown as Array<{ id: string; name: string }>;
    outrosId = categories.find((c) => c.name === "Outros")!.id;
    admin = await login("admin@cidade.plus", process.env.SEED_ADMIN_PASSWORD ?? "admin1234");
    gestor = await login("gestor@cidade.plus", process.env.SEED_MANAGER_PASSWORD ?? "gestor1234");
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const media = await prisma.occurrenceMedia.findMany({ where: { occurrence: { userId: { in: createdUserIds } } } });
      await Promise.all(media.map((m) => deleteStoredImage(m.publicId)));
      const occ = await prisma.occurrence.findMany({ where: { userId: { in: createdUserIds } }, select: { id: true } });
      await prisma.contentReport.deleteMany({ where: { targetId: { in: occ.map((o) => o.id) } } });
      await prisma.occurrence.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
    await prisma.$disconnect();
  });

  it("nome de exibição e filtro de palavras", () => {
    expect(displayName("Maria da Silva Santos")).toBe("Maria S.");
    expect(displayName("Pedro")).toBe("Pedro");
    expect(hasOffensiveLanguage("Esse buraco é uma MERDA")).toBe(true);
    expect(hasOffensiveLanguage("Desgraçado")).toBe(true); // sem acento também
    expect(hasOffensiveLanguage("O computador da prefeitura")).toBe(false); // palavra inteira só
  });

  it("comentário: aparece como 'Maria S.', com selo do voto e do autor do relato; editar em 15 min; excluir é lógico", async () => {
    const autora = await user("Maria Autora Silva");
    const joao = await user("João Pereira");
    const id = await occurrence(autora.token);

    await request("PUT", `/occurrences/${id}/situation`, { token: joao.token, body: { kind: "STILL_THERE" } });
    const created = await request("POST", `/occurrences/${id}/comments`, { token: joao.token, body: { body: "Passei hoje e continua lá." } });
    expect(created.status).toBe(200);
    await request("POST", `/occurrences/${id}/comments`, { token: autora.token, body: { body: "Obrigada por confirmar!" } });

    const list = await comments(id, joao.token);
    expect(list).toHaveLength(2);
    const doJoao = list.find((c) => c.id === created.body.id)!;
    expect(doJoao).toMatchObject({
      body: "Passei hoje e continua lá.",
      state: "visible",
      author: { name: "João P.", isOccurrenceAuthor: false, isStaff: false },
      vote: "STILL_THERE",
      mine: true,
      canEdit: true,
    });
    expect(list.find((c) => c.id !== created.body.id)!.author).toMatchObject({ name: "Maria S.", isOccurrenceAuthor: true });
    // Ninguém além do comentário recebe dados pessoais (nada de e-mail ou nome completo).
    expect(JSON.stringify(list)).not.toContain("Pereira");

    expect((await request("PATCH", `/comments/${created.body.id}`, { token: joao.token, body: { body: "Passei hoje: continua lá." } })).status).toBe(200);
    expect((await request("PATCH", `/comments/${created.body.id}`, { token: autora.token, body: { body: "Invasão" } })).status).toBe(403);
    await prisma.comment.update({ where: { id: created.body.id }, data: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } });
    expect((await request("PATCH", `/comments/${created.body.id}`, { token: joao.token, body: { body: "Tarde demais" } })).status).toBe(409);

    expect((await request("DELETE", `/comments/${created.body.id}`, { token: joao.token })).status).toBe(200);
    const after = (await comments(id)).find((c) => c.id === created.body.id)!;
    expect(after).toMatchObject({ state: "removed", body: null, author: null, edited: true });
  });

  it("comentário com ofensa ou curto demais é recusado", async () => {
    const a = await user("Ana Teste");
    const id = await occurrence(a.token);
    const offensive = await request("POST", `/occurrences/${id}/comments`, { token: a.token, body: { body: "que porra é essa" } });
    expect(offensive.status).toBe(400);
    expect(offensive.body.message).toMatch(/linguagem ofensiva/);
    expect((await request("POST", `/occurrences/${id}/comments`, { token: a.token, body: { body: "ok" } })).status).toBe(400);
  });

  it("3 denúncias de pessoas diferentes ocultam a ocorrência; autor e moderação ainda veem", async () => {
    const autor = await user("Autor Denunciado");
    const [r1, r2, r3] = await Promise.all([user("R Um"), user("R Dois"), user("R Tres")]);
    const id = await occurrence(autor.token);

    expect((await report(autor.token, "OCCURRENCE", id)).status).toBe(409); // o próprio conteúdo
    expect((await report(r1.token, "OCCURRENCE", id, "FALSE")).status).toBe(200);
    expect((await report(r1.token, "OCCURRENCE", id)).status).toBe(409); // uma vez por pessoa
    await report(r2.token, "OCCURRENCE", id, "FALSE");
    expect((await request("GET", `/occurrences/${id}`)).status).toBe(200); // 2: ainda visível
    await report(r3.token, "OCCURRENCE", id, "DUPLICATE");

    const list = (await request("GET", "/occurrences")).body as unknown as Array<{ id: string }>;
    expect(list.some((o) => o.id === id)).toBe(false);
    expect((await request("GET", `/occurrences/${id}`, { token: r1.token })).status).toBe(404);
    const own = await request("GET", `/occurrences/${id}`, { token: autor.token });
    expect(own.status).toBe(200);
    expect(own.body.hidden).toBe(true);
    expect((await request("GET", `/occurrences/${id}`, { token: gestor })).status).toBe(200);
    // Oculta não recebe votos.
    expect((await request("PUT", `/occurrences/${id}/situation`, { token: r1.token, body: { kind: "STILL_THERE" } })).status).toBe(404);
  });

  it("moderação: fila só para a equipe; 'procede' oculta de vez e mexe no livro-razão; 'não procede' restaura", async () => {
    const autor = await user("Autor Fila");
    const [r1, r2, r3] = await Promise.all([user("F Um"), user("F Dois"), user("F Tres")]);
    const id = await occurrence(autor.token);
    const other = await occurrence(autor.token);
    for (const r of [r1, r2, r3]) await report(r.token, "OCCURRENCE", id, "FALSE");
    await report(r1.token, "OCCURRENCE", other, "DUPLICATE");

    expect((await request("GET", "/moderation/queue", { token: r1.token })).status).toBe(403);
    const queue = await request("GET", "/moderation/queue", { token: gestor });
    expect(queue.status).toBe(200);
    const items = queue.body as unknown as Array<Record<string, any>>;
    const item = items.find((i) => i.targetId === id)!;
    expect(item).toMatchObject({ total: 3, reasons: { FALSE: 3 }, occurrence: { hidden: true }, author: { name: "Autor Fila" } });

    const upheld = await request("POST", "/moderation/decide", { token: gestor, body: { targetType: "OCCURRENCE", targetId: id, decision: "UPHOLD" } });
    expect(upheld.status).toBe(200);
    const row = await prisma.occurrence.findUnique({ where: { id } });
    expect(row?.hiddenReason).toBe("MODERATOR");
    const events = await prisma.contributionEvent.findMany({ where: { refType: "OCCURRENCE", refId: id } });
    expect(events.find((e) => e.type === "OCCURRENCE_CREATED")?.status).toBe("REVERSED");
    expect(events.filter((e) => e.type === "OCCURRENCE_INVALIDATED").map((e) => e.points)).toEqual([-10]);
    expect(events.filter((e) => e.type === "REPORT_UPHELD")).toHaveLength(3);

    const rejected = await request("POST", "/moderation/decide", { token: gestor, body: { targetType: "OCCURRENCE", targetId: other, decision: "REJECT" } });
    expect(rejected.status).toBe(200);
    expect((await request("GET", `/occurrences/${other}`)).status).toBe(200);
    expect((await prisma.contentReport.findFirst({ where: { targetId: other } }))?.status).toBe("REJECTED");
    // Sem denúncias abertas, não há o que decidir.
    expect((await request("POST", "/moderation/decide", { token: gestor, body: { targetType: "OCCURRENCE", targetId: other, decision: "UPHOLD" } })).status).toBe(409);
  });

  it("comentário oculto por denúncias aparece como 'em revisão'; quem escreveu ainda vê o texto", async () => {
    const autor = await user("Autor Coment");
    const ofensor = await user("Carlos Ofensor");
    const reporters = await Promise.all([user("C Um"), user("C Dois"), user("C Tres")]);
    const id = await occurrence(autor.token);
    const c = await request("POST", `/occurrences/${id}/comments`, { token: ofensor.token, body: { body: "Comentário fora do tema." } });
    for (const r of reporters) await report(r.token, "COMMENT", c.body.id);

    const publicView = (await comments(id)).find((x) => x.id === c.body.id)!;
    expect(publicView).toMatchObject({ state: "hidden", body: null });
    const ownView = (await comments(id, ofensor.token)).find((x) => x.id === c.body.id)!;
    expect(ownView).toMatchObject({ state: "hidden", body: "Comentário fora do tema." });
  });

  it("bloqueio (só ADMIN): conta bloqueada não grava, não entra e não renova a sessão", async () => {
    const alvo = await user("Conta Bloqueada");
    expect((await request("POST", `/moderation/users/${alvo.id}/block`, { token: gestor })).status).toBe(403);
    expect((await request("POST", `/moderation/users/${alvo.id}/block`, { token: admin })).status).toBe(200);

    const write = await request("POST", "/reports", { token: alvo.token, body: { targetType: "OCCURRENCE", targetId: "00000000-0000-0000-0000-000000000000", reason: "FALSE" } });
    expect(write.status).toBe(403);
    expect(write.body.message).toMatch(/bloqueada/);
    expect((await request("GET", "/me", { token: alvo.token })).status).toBe(200); // leitura continua
    expect((await request("POST", "/auth/login", { body: { email: alvo.email, password: "senha1234" } })).status).toBe(403);
    expect((await request("POST", "/auth/refresh", { body: { refreshToken: alvo.refreshToken } })).status).toBe(401);

    expect((await request("POST", `/moderation/users/${alvo.id}/unblock`, { token: admin })).status).toBe(200);
    expect((await request("POST", "/auth/login", { body: { email: alvo.email, password: "senha1234" } })).status).toBe(200);
  });

  it("rota antiga: 'incorreta' vira denúncia 'falsa'; a do autor na própria não faz nada", async () => {
    const autor = await user("Autor Antigo");
    const vizinho = await user("Vizinho Antigo");
    const id = await occurrence(autor.token);
    expect((await request("POST", `/occurrences/${id}/evaluations`, { token: vizinho.token, body: { type: "INCORRETA" } })).status).toBe(200);
    expect((await request("POST", `/occurrences/${id}/evaluations`, { token: autor.token, body: { type: "INCORRETA" } })).status).toBe(200);
    const reports = await prisma.contentReport.findMany({ where: { targetId: id } });
    expect(reports.map((r) => [r.reporterId === vizinho.id, r.reason, r.status])).toEqual([[true, "FALSE", "OPEN"]]);
    const detail = await request("GET", `/occurrences/${id}`);
    expect(detail.body.votes.INCORRETA).toBe(0); // formato antigo: denúncias não aparecem como voto
  });
});
