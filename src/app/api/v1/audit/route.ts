import { listAudit } from "@/server/audit/service";
import { privateRoute } from "@/server/http";

export const GET = privateRoute(async ({ req, db, actor }) => {
  const page = Math.max(1, Number.parseInt(new URL(req.url).searchParams.get("page") ?? "1", 10) || 1);
  return Response.json(await listAudit(db, actor, { page }));
});
