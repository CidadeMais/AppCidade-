import { resolveResidentialAddress } from "../cep/resolve-address.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../utils/http-error.js";
import { createSession } from "./session.js";
import { hashPassword, verifyPassword } from "../../utils/password.js";
import { toPrivateUser } from "./auth.dto.js";
import type { LoginBody, RegisterBody } from "./auth.schemas.js";

export async function registerCitizen(input: RegisterBody) {
  // Cadastro pelo CEP (D-035): nome, e-mail, senha e CEP. O CPF não é pedido nem gravado.
  const existing = await prisma.user.findUnique({ where: { email: input.email } });

  if (existing) {
    throw new HttpError(409, "E-mail já cadastrado.");
  }

  const address = await resolveResidentialAddress(input.cep);

  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      cep: address.cep,
      neighborhood: address.neighborhoodName,
      santosNeighborhoodId: address.santosNeighborhoodId,
      passwordHash: await hashPassword(input.password),
      role: "CITIZEN",
    },
  });

  return createSession(user);
}

export async function login(input: LoginBody) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
  });

  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    throw new HttpError(401, "E-mail ou senha inválidos.");
  }
  if (user.blockedAt) {
    throw new HttpError(403, "Sua conta está bloqueada pela moderação.");
  }

  return createSession(user);
}

export async function getMe(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new HttpError(401, "Usuário não encontrado.");
  }

  return toPrivateUser(user);
}
