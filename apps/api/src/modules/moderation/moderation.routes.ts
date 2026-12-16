import type { FastifyInstance } from "fastify";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { decisionBodySchema } from "../occurrences/occurrence.schemas.js";
import { decideReports, moderationQueue, setBlocked } from "./moderation.service.js";

/** Moderação dentro do app (D-037): fila e decisões para MANAGER/ADMIN; bloqueio só ADMIN. */
export async function moderationRoutes(app: FastifyInstance) {
  const staff = { preHandler: [authenticate, authorize("MANAGER", "ADMIN")] };

  app.get("/moderation/queue", staff, async () => moderationQueue());

  app.post("/moderation/decide", staff, async (request) => {
    const body = decisionBodySchema.parse(request.body);
    return decideReports(request.authUser!.id, body);
  });

  const admin = { preHandler: [authenticate, authorize("ADMIN")] };

  app.post("/moderation/users/:id/block", admin, async (request) => {
    const { id } = request.params as { id: string };
    return setBlocked(request.authUser!.id, id, true);
  });

  app.post("/moderation/users/:id/unblock", admin, async (request) => {
    const { id } = request.params as { id: string };
    return setBlocked(request.authUser!.id, id, false);
  });
}
