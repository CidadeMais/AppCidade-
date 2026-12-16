import { z } from "zod";
import { onlyDigits } from "../../utils/digits.js";

export const registerBodySchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(8).max(72),
  /**
   * D-035: o CPF não é mais pedido. Aceito (e ignorado) só para o app antigo, que ainda envia;
   * nunca é gravado.
   */
  cpf: z.string().optional(),
  cep: z
    .string()
    .transform(onlyDigits)
    .refine((value) => value.length === 8, "CEP deve ter 8 dígitos"),
});

export const loginBodySchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1),
});

export const refreshBodySchema = z.object({
  refreshToken: z.string().min(20).max(200),
});

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
