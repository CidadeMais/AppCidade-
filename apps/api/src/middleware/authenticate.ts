import type { Role } from "@prisma/client";
import type { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../lib/prisma.js";
import { HttpError } from "../utils/http-error.js";
import { verifyAccessToken } from "../utils/jwt.js";

export const BLOCKED_MESSAGE = "Sua conta está bloqueada pela moderação.";

export async function authenticate(
  request: FastifyRequest,
  _reply: FastifyReply,
) {
  const header = request.headers.authorization;

  if (!header?.startsWith("Bearer ")) {
    throw new HttpError(401, "Token de acesso ausente.");
  }

  try {
    const payload = verifyAccessToken(header.slice("Bearer ".length));
    request.authUser = { id: payload.sub, role: payload.role };
  } catch {
    throw new HttpError(401, "Token de acesso inválido ou expirado.");
  }

  // Conta bloqueada pela moderação (D-037) não grava nada; leitura continua.
  if (request.method !== "GET") {
    const user = await prisma.user.findUnique({ where: { id: request.authUser.id }, select: { blockedAt: true } });
    if (!user) throw new HttpError(401, "Usuário não encontrado.");
    if (user.blockedAt) throw new HttpError(403, BLOCKED_MESSAGE);
  }
}

/** Login opcional com o papel (rotas públicas que mostram mais à moderação, D-037). */
export function optionalAuthUser(request: FastifyRequest): { id: string; role: Role } | null {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  try {
    const payload = verifyAccessToken(header.slice("Bearer ".length));
    return { id: payload.sub, role: payload.role };
  } catch {
    return null;
  }
}

/**
 * Login opcional: rotas públicas que mostram algo a mais para quem está logado (ex.:
 * `viewer` no detalhe da ocorrência, D-032). Token ausente ou inválido não gera erro.
 */
export function optionalAuthUserId(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return null;
  }
  try {
    return verifyAccessToken(header.slice("Bearer ".length)).sub;
  } catch {
    return null;
  }
}
