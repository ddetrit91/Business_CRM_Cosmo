import { assertAdmin } from "@/server/auth/actor";
import { updateEmployee, updateEmployeeInput } from "@/server/employees/service";
import { privateRoute, readBody } from "@/server/http";

export const PATCH = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  return Response.json(await updateEmployee(db, actor, params.id ?? "", await readBody(req, updateEmployeeInput)));
});
