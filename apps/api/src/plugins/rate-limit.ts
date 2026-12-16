import type { FastifyInstance, FastifyRequest } from "fastify";
import { optionalAuthUserId } from "../middleware/authenticate.js";
import { HttpError } from "../utils/http-error.js";

/**
 * Limite de requisições (D-036, Fase 0 do plano de gamificação). Janela fixa em memória,
 * suficiente para uma instância só (Railway); com várias instâncias, trocar por Redis.
 *
 * - Limite geral por IP em todas as rotas.
 * - Limite por rota, declarado em `config: { rateLimit: { max, timeWindow } }`, contado por
 *   usuário (token válido) ou, sem login, por IP.
 */

export type RouteRateLimit = { max: number; timeWindow: string };

declare module "fastify" {
  interface FastifyContextConfig {
    rateLimit?: RouteRateLimit;
  }
}

const UNITS: Record<string, number> = {
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
};

/** "1 hour", "15 minutes", "1 day" → milissegundos. */
export function parseWindow(window: string) {
  const match = /^(\d+)\s*(second|minute|hour|day)s?$/.exec(window.trim());
  if (!match) throw new Error(`Janela de rate limit inválida: ${window}`);
  return Number(match[1]) * UNITS[match[2]!]!;
}

type Bucket = { count: number; resetAt: number };

export function createLimiter() {
  const buckets = new Map<string, Bucket>();
  let lastSweep = Date.now();

  return {
    /** Conta um acesso; devolve os segundos até liberar se passou do limite. */
    hit(key: string, max: number, windowMs: number, now = Date.now()) {
      if (now - lastSweep > 60_000) {
        for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
        lastSweep = now;
      }
      const bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return 0;
      }
      bucket.count += 1;
      return bucket.count > max ? Math.ceil((bucket.resetAt - now) / 1000) : 0;
    },
  };
}

function tooMany(seconds: number) {
  const wait = seconds >= 3600 ? `${Math.ceil(seconds / 3600)} h` : seconds >= 60 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`;
  return new HttpError(429, `Muitas tentativas. Tente de novo em ${wait}.`);
}

export function registerRateLimit(app: FastifyInstance, options: { globalMax: number; globalWindow: string }) {
  const limiter = createLimiter();
  const globalWindowMs = parseWindow(options.globalWindow);

  app.addHook("onRequest", async (request: FastifyRequest, reply) => {
    const ip = request.ip;
    const globalWait = limiter.hit(`global:${ip}`, options.globalMax, globalWindowMs);
    if (globalWait) {
      reply.header("retry-after", String(globalWait));
      throw tooMany(globalWait);
    }

    const rule = request.routeOptions.config?.rateLimit;
    if (!rule) return;
    const who = optionalAuthUserId(request) ?? `ip:${ip}`;
    const route = `${request.method} ${request.routeOptions.url}`;
    const wait = limiter.hit(`${route}:${who}`, rule.max, parseWindow(rule.timeWindow));
    if (wait) {
      reply.header("retry-after", String(wait));
      throw tooMany(wait);
    }
  });
}
