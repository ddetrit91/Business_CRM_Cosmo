import { createEmployee, createEmployeeInput, listEmployees } from "@/server/employees/service";
import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody } from "@/server/http";

export const GET = privateRoute(async ({ db, actor }) => Response.json({ items: await listEmployees(db, actor) }));

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertAdmin(actor); // до разбора данных, чтобы не раскрывать правила формы
  return Response.json(await createEmployee(db, actor, await readBody(req, createEmployeeInput)), { status: 201 });
});
