import type { FastifyInstance } from "fastify";
import { authenticate, optionalAuthUser } from "../../middleware/authenticate.js";
import { createComment, deleteComment, editComment } from "../community/comments.service.js";
import { createReport } from "../moderation/moderation.service.js";
import {
  castSituationVote,
  findSimilar,
  getTimeline,
  setSupport,
} from "../community/community.service.js";
import { authorize } from "../../middleware/authorize.js";
import {
  checkGeofence,
  createOccurrence,
  evaluateOccurrence,
  getAdminOccurrence,
  getPublicOccurrence,
  listPublicOccurrences,
  removeOwnOccurrence,
  updateOccurrenceStatus,
  updateOwnOccurrence,
} from "./occurrence.service.js";
import {
  createOccurrenceBodySchema,
  evaluationBodySchema,
  commentBodySchema,
  geofenceBodySchema,
  reportBodySchema,
  similarQuerySchema,
  situationBodySchema,
  updateOccurrenceBodySchema,
  updateStatusBodySchema,
} from "./occurrence.schemas.js";

/** Limites por usuário (D-036, Fase 0); a chave é o usuário do token ou o IP. */
const voteLimit = { rateLimit: { max: 30, timeWindow: "1 hour" } };

export async function occurrenceRoutes(app: FastifyInstance) {
  app.get("/occurrences", async () => listPublicOccurrences());

  // Aviso de duplicata antes de criar (D-036). Fica antes de "/occurrences/:id".
  app.get("/occurrences/similar", async (request) => {
    const query = similarQuerySchema.parse(request.query);
    return findSimilar(query);
  });

  // Com login: marca os próprios comentários e mostra ocultas ao autor/moderação (D-037).
  app.get("/occurrences/:id/timeline", async (request) => {
    const { id } = request.params as { id: string };
    return getTimeline(id, optionalAuthUser(request));
  });

  // Comentários (D-037): lista plana na linha do tempo, 10 por hora.
  app.post(
    "/occurrences/:id/comments",
    { preHandler: [authenticate], config: { rateLimit: { max: 10, timeWindow: "1 hour" } } },
    async (request) => {
      const { id } = request.params as { id: string };
      const { body } = commentBodySchema.parse(request.body);
      return createComment(request.authUser!.id, id, body);
    },
  );

  app.patch("/comments/:id", { preHandler: [authenticate] }, async (request) => {
    const { id } = request.params as { id: string };
    const { body } = commentBodySchema.parse(request.body);
    return editComment(request.authUser!.id, id, body);
  });

  app.delete("/comments/:id", { preHandler: [authenticate] }, async (request) => {
    const { id } = request.params as { id: string };
    return deleteComment(request.authUser!.id, id);
  });

  // Denúncia de ocorrência ou comentário (D-037): 3 pessoas ocultam até a revisão.
  app.post(
    "/reports",
    { preHandler: [authenticate], config: { rateLimit: { max: 20, timeWindow: "1 hour" } } },
    async (request) => {
      const body = reportBodySchema.parse(request.body);
      return createReport(request.authUser!.id, body);
    },
  );

  // Validação comunitária (D-036): voto de situação e "também me afeta".
  app.put(
    "/occurrences/:id/situation",
    { preHandler: [authenticate], config: voteLimit },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = situationBodySchema.parse(request.body);
      await castSituationVote(request.authUser!.id, id, body);
      return getPublicOccurrence(id, request.authUser!.id);
    },
  );

  app.put(
    "/occurrences/:id/support",
    { preHandler: [authenticate], config: voteLimit },
    async (request) => {
      const { id } = request.params as { id: string };
      await setSupport(request.authUser!.id, id, true);
      return getPublicOccurrence(id, request.authUser!.id);
    },
  );

  app.delete(
    "/occurrences/:id/support",
    { preHandler: [authenticate], config: voteLimit },
    async (request) => {
      const { id } = request.params as { id: string };
      await setSupport(request.authUser!.id, id, false);
      return getPublicOccurrence(id, request.authUser!.id);
    },
  );

  app.get("/occurrences/:id", async (request) => {
    const { id } = request.params as { id: string };
    // Público; com token válido inclui `viewer` (autor? pode editar?) — D-032.
    const viewer = optionalAuthUser(request);
    return getPublicOccurrence(id, viewer?.id, viewer?.role);
  });

  // Edição e remoção pelo autor, só enquanto "em análise" (D-032).
  app.patch(
    "/occurrences/:id",
    { preHandler: [authenticate] },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = updateOccurrenceBodySchema.parse(request.body);
      return updateOwnOccurrence(request.authUser!.id, id, body);
    },
  );

  app.delete(
    "/occurrences/:id",
    { preHandler: [authenticate] },
    async (request) => {
      const { id } = request.params as { id: string };
      return removeOwnOccurrence(request.authUser!.id, id);
    },
  );

  app.post(
    "/occurrences/geofence-check",
    { preHandler: [authenticate] },
    async (request) => {
      const body = geofenceBodySchema.parse(request.body);
      return checkGeofence(request.authUser!.id, body.latitude, body.longitude);
    },
  );

  app.post(
    "/occurrences",
    { preHandler: [authenticate], config: { rateLimit: { max: 10, timeWindow: "1 day" } } },
    async (request) => {
      const body = createOccurrenceBodySchema.parse(request.body);
      return createOccurrence(request.authUser!.id, body);
    },
  );

  app.post(
    "/occurrences/:id/evaluations",
    { preHandler: [authenticate], config: voteLimit },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = evaluationBodySchema.parse(request.body);
      return evaluateOccurrence(request.authUser!.id, id, body);
    },
  );

  app.get(
    "/admin/occurrences/:id",
    { preHandler: [authenticate, authorize("MANAGER", "ADMIN")] },
    async (request) => {
      const { id } = request.params as { id: string };
      return getAdminOccurrence(id);
    },
  );

  app.patch(
    "/admin/occurrences/:id/status",
    { preHandler: [authenticate, authorize("MANAGER", "ADMIN")] },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = updateStatusBodySchema.parse(request.body);
      return updateOccurrenceStatus(request.authUser!.id, id, body);
    },
  );
}
