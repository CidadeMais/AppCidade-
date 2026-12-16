import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { deleteStoredImage } from "../src/services/upload.js";

// Validação comunitária, livro-razão, parecidas, cadastro sem CPF e limite (D-035, D-036).

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const DAY = 24 * 60 * 60 * 1000;
const createdUserIds: string[] = [];
let app: Awaited<ReturnType<typeof buildApp>>;
let outrosId = "";
let otherCategoryId = "";

type Res = { status: number; body: Record<string, any> };

async function request(
  method: "GET" | "POST" | "PUT" | "DELETE",
  url: string,
  options: { token?: string; body?: unknown; payload?: Buffer; headers?: Record<string, string>; on?: typeof app } = {},
): Promise<Res> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await (options.on ?? app).inject({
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
/** Conta com 10 dias (votos válidos e fora da regra de contas novas da D-038), a não ser que `fresh`. */
async function user(name: string, fresh = false) {
  seq += 1;
  const res = await request("POST", "/auth/register", {
    body: { name, email: `comunidade-${Date.now()}-${seq}@cidade.plus`, password: "senha1234", cep: "11030000" },
  });
  expect(res.status).toBe(200);
  const id = String(res.body.user.id);
  createdUserIds.push(id);
  if (!fresh) await prisma.user.update({ where: { id }, data: { createdAt: new Date(Date.now() - 10 * DAY) } });
  return { id, token: String(res.body.accessToken) };
}

async function occurrence(token: string, at = { latitude: -23.9701, longitude: -46.3301 }, categoryId = outrosId) {
  const boundary = "----CidadePlusComunidade";
  const upload = await request("POST", "/uploads/image", {
    token,
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="f.png"\r\nContent-Type: image/png\r\n\r\n`),
      PNG_1X1,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  });
  expect(upload.status).toBe(200);
  const res = await request("POST", "/occurrences", {
    token,
    body: {
      title: "Teste da comunidade",
      description: "Criada pelo teste de validação comunitária.",
      ...at,
      categoryId,
      media: [{ url: upload.body.url, thumbnailUrl: upload.body.thumbnailUrl, publicId: upload.body.publicId }],
    },
  });
  expect(res.status).toBe(200);
  return String(res.body.id);
}

const situation = (token: string, id: string, kind: "STILL_THERE" | "RESOLVED", extra: object = {}) =>
  request("PUT", `/occurrences/${id}/situation`, { token, body: { kind, ...extra } });

describe("validação comunitária (D-036)", () => {
  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    const categories = (await request("GET", "/categories")).body as unknown as Array<{ id: string; name: string; subcategories: unknown[] }>;
    outrosId = categories.find((c) => c.name === "Outros")!.id;
    otherCategoryId = categories.find((c) => c.name !== "Outros")!.id;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const media = await prisma.occurrenceMedia.findMany({ where: { occurrence: { userId: { in: createdUserIds } } } });
      await Promise.all(media.map((m) => deleteStoredImage(m.publicId)));
      await prisma.evaluation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.occurrence.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
    await prisma.$disconnect();
  });

  it("cadastro só com CEP: o CPF não é pedido nem gravado (mesmo se o app antigo enviar)", async () => {
    const semCpf = await request("POST", "/auth/register", {
      body: { name: "Sem CPF", email: `semcpf-${Date.now()}@cidade.plus`, password: "senha1234", cep: "11030000" },
    });
    expect(semCpf.status).toBe(200);
    createdUserIds.push(semCpf.body.user.id);
    expect(semCpf.body.user.neighborhood).toBeTruthy(); // bairro pelo CEP, para o perfil
    expect(semCpf.body.user.cpf).toBeNull();

    const appAntigo = await request("POST", "/auth/register", {
      body: { name: "App antigo", email: `antigo-${Date.now()}@cidade.plus`, password: "senha1234", cpf: "12345678901", cep: "11030000" },
    });
    expect(appAntigo.status).toBe(200);
    createdUserIds.push(appAntigo.body.user.id);
    const row = await prisma.user.findUnique({ where: { id: appAntigo.body.user.id } });
    expect(row?.cpf).toBeNull();
  });

  it("confirmação por 2 pessoas; o autor não se confirma; o detalhe devolve o meu voto", async () => {
    const autor = await user("Autor");
    const a = await user("Vizinha A");
    const b = await user("Vizinho B");
    const id = await occurrence(autor.token);

    const own = await situation(autor.token, id, "STILL_THERE");
    expect(own.status).toBe(200);
    expect(own.body.community).toMatchObject({ state: "NONE", confirmations: 0 });

    const first = await situation(a.token, id, "STILL_THERE", { latitude: -23.9702, longitude: -46.3301 });
    expect(first.body.community).toMatchObject({ state: "NONE", confirmations: 1 });
    expect(first.body.viewer.myVote).toMatchObject({ kind: "STILL_THERE" });

    const second = await situation(b.token, id, "STILL_THERE");
    expect(second.body.community).toMatchObject({ state: "CONFIRMED", confirmations: 2 });

    // Só a faixa de distância é guardada (nada de coordenadas de quem votou).
    const stored = await prisma.situationVote.findFirst({ where: { occurrenceId: id, userId: a.id } });
    expect(stored?.distanceBucket).toBe("NEAR");
    expect(Object.keys(stored!)).not.toContain("latitude");

    // Reabrir o detalhe mostra o voto (antes devolvia 409 ao tocar de novo).
    const detail = await request("GET", `/occurrences/${id}`, { token: a.token });
    expect(detail.body.viewer.myVote.kind).toBe("STILL_THERE");
  });

  it("mudar de voto exige 24 h; repetir o mesmo voto não muda nada; o histórico fica", async () => {
    const autor = await user("Autor 2");
    const a = await user("Votante");
    const id = await occurrence(autor.token);
    await situation(a.token, id, "STILL_THERE");
    expect((await situation(a.token, id, "STILL_THERE")).status).toBe(200);
    const blocked = await situation(a.token, id, "RESOLVED");
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toMatch(/mudar seu voto em/);

    await prisma.situationVote.updateMany({ where: { occurrenceId: id, userId: a.id }, data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
    expect((await situation(a.token, id, "RESOLVED")).status).toBe(200);
    const all = await prisma.situationVote.findMany({ where: { occurrenceId: id, userId: a.id }, orderBy: { createdAt: "asc" } });
    expect(all.map((v) => [v.kind, v.supersededAt === null])).toEqual([
      ["STILL_THERE", false],
      ["RESOLVED", true],
    ]);
  });

  it("conta nova vota, mas o voto não conta", async () => {
    const autor = await user("Autor 3");
    const novaA = await user("Nova A", true);
    const novaB = await user("Nova B", true);
    const id = await occurrence(autor.token);
    await situation(novaA.token, id, "STILL_THERE");
    const res = await situation(novaB.token, id, "STILL_THERE");
    expect(res.body.community).toMatchObject({ state: "NONE", confirmations: 0 });
  });

  it("resolução: 'parece resolvido' do autor → possivelmente; contestação → reaberta; tudo na linha do tempo", async () => {
    const autor = await user("Autor 4");
    const x = await user("Contestador");
    const id = await occurrence(autor.token);

    const maybe = await situation(autor.token, id, "RESOLVED");
    expect(maybe.body.community.state).toBe("MAYBE_RESOLVED");

    const reopened = await situation(x.token, id, "STILL_THERE");
    expect(reopened.body.community.state).toBe("REOPENED");

    const timeline = await request("GET", `/occurrences/${id}/timeline`);
    expect(timeline.status).toBe(200);
    const items = timeline.body as unknown as Array<{ type: string; to?: string }>;
    expect(items.map((i) => i.to ?? i.type)).toEqual(["REOPENED", "MAYBE_RESOLVED", "CREATED"]);
    // Nada na linha do tempo identifica quem votou.
    expect(JSON.stringify(items)).not.toContain(autor.id);
  });

  it("3 pessoas com 'parece resolvido' → possivelmente; 7 dias sem contestação → resolvida pela comunidade", async () => {
    const autor = await user("Autor 5");
    const voters = await Promise.all([user("R1"), user("R2"), user("R3")]);
    const id = await occurrence(autor.token);
    for (const v of voters) await situation(v.token, id, "RESOLVED");
    const before = await request("GET", `/occurrences/${id}`);
    expect(before.body.community.state).toBe("MAYBE_RESOLVED");

    // Quarentena vencida: o estado já aparece na leitura (cálculo na leitura).
    // Simula 8 dias depois: o estado e o histórico voltam no tempo juntos.
    const eightDaysAgo = new Date(Date.now() - 8 * DAY);
    await prisma.occurrence.update({ where: { id }, data: { communityStateAt: eightDaysAgo } });
    await prisma.communityStateHistory.updateMany({ where: { occurrenceId: id }, data: { createdAt: eightDaysAgo } });
    const after = await request("GET", `/occurrences/${id}`);
    expect(after.body.community.state).toBe("COMMUNITY_RESOLVED");
    const items = (await request("GET", `/occurrences/${id}/timeline`)).body as unknown as Array<{ to?: string }>;
    // A mudança de estado mais recente é o fim da quarentena (calculado na leitura).
    expect(items.find((i) => i.to)!.to).toBe("COMMUNITY_RESOLVED");
    // O status oficial não muda (duas camadas).
    expect(after.body.status).toBe("REPORTADA");
  });

  it("status oficial encerrado congela a votação", async () => {
    const autor = await user("Autor 6");
    const a = await user("Votante 6");
    const id = await occurrence(autor.token);
    await prisma.occurrence.update({ where: { id }, data: { status: "RESOLVIDA" } });
    const res = await situation(a.token, id, "STILL_THERE");
    expect(res.status).toBe(409);
    const detail = await request("GET", `/occurrences/${id}`);
    expect(detail.body.community.frozen).toBe(true);
  });

  it("'também me afeta': liga e desliga; o autor não apoia a própria", async () => {
    const autor = await user("Autor 7");
    const a = await user("Apoiadora");
    const id = await occurrence(autor.token);
    expect((await request("PUT", `/occurrences/${id}/support`, { token: autor.token })).status).toBe(409);
    const on = await request("PUT", `/occurrences/${id}/support`, { token: a.token });
    expect(on.body.community.supports).toBe(1);
    expect(on.body.viewer.supported).toBe(true);
    expect(on.body.votes.UTIL).toBe(1); // formato antigo mantido
    const off = await request("DELETE", `/occurrences/${id}/support`, { token: a.token });
    expect(off.body.community.supports).toBe(0);
  });

  it("livro-razão: pendentes com o bairro do usuário; nada para o autor; remoção reverte", async () => {
    const autor = await user("Autor 8");
    const a = await user("Verificadora");
    const id = await occurrence(autor.token);
    await situation(autor.token, id, "RESOLVED"); // autor: sem evento
    await situation(a.token, id, "STILL_THERE");

    const events = await prisma.contributionEvent.findMany({ where: { userId: { in: [autor.id, a.id] } }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => [e.userId === autor.id ? "autor" : "a", e.type, e.points, e.status])).toEqual([
      ["autor", "OCCURRENCE_CREATED", 10, "PENDING"],
      ["a", "SITUATION_STILL_THERE", 2, "PENDING"],
    ]);
    expect(events.every((e) => e.neighborhood)).toBe(true);

    expect((await request("DELETE", `/occurrences/${id}`, { token: autor.token })).status).toBe(200);
    const created = await prisma.contributionEvent.findFirst({ where: { refType: "OCCURRENCE", refId: id } });
    expect(created?.status).toBe("REVERSED");
  });

  it("parecidas: mesma categoria a menos de 50 m (aviso de duplicata)", async () => {
    const autor = await user("Autor 9");
    const spot = { latitude: -23.9801, longitude: -46.3401 };
    const id = await occurrence(autor.token, spot);
    const near = await request("GET", `/occurrences/similar?latitude=${spot.latitude + 0.0002}&longitude=${spot.longitude}&categoryId=${outrosId}`);
    expect(near.status).toBe(200);
    const list = near.body as unknown as Array<{ id: string; distanceMeters: number }>;
    expect(list.map((o) => o.id)).toContain(id);
    expect(list.find((o) => o.id === id)!.distanceMeters).toBeLessThanOrEqual(50);

    const far = await request("GET", `/occurrences/similar?latitude=${spot.latitude + 0.002}&longitude=${spot.longitude}&categoryId=${outrosId}`);
    expect((far.body as unknown as unknown[]).some((o: any) => o.id === id)).toBe(false);
    const otherCat = await request("GET", `/occurrences/similar?latitude=${spot.latitude}&longitude=${spot.longitude}&categoryId=${otherCategoryId}`);
    expect((otherCat.body as unknown as unknown[]).some((o: any) => o.id === id)).toBe(false);
  });

  it("limite de requisições: o 6º cadastro do mesmo IP em 1 h recebe 429", async () => {
    const limited = await buildApp({ rateLimit: true });
    await limited.ready();
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await request("POST", "/auth/register", {
          on: limited,
          body: { name: "Limite", email: `limite-${Date.now()}-${i}@cidade.plus`, password: "senha1234", cep: "11030000" },
        });
        statuses.push(res.status);
        if (res.status === 200) createdUserIds.push(res.body.user.id);
        if (res.status === 429) expect(res.body.message).toMatch(/Muitas tentativas/);
      }
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    } finally {
      await limited.close();
    }
  });
});
