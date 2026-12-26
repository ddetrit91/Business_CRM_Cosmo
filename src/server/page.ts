import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { findActor } from "./auth/service";
import { getDb } from "./db/client";
import { isCourier } from "./deliveries/access";
import { SESSION_COOKIE } from "./http";

export const currentActor = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? findActor(await getDb(), token) : null;
});

/** Вызывается в каждой закрытой странице: общий layout при переходах заново не выполняется. */
export async function requireActor() {
  const actor = await currentActor();
  if (!actor) redirect("/login");
  if (actor.mustChangePassword) redirect("/change-password");
  return actor;
}

/** Каталог, склад и клиенты: администратор и менеджер. */
export async function requireOffice() {
  const actor = await requireActor();
  if (actor.role !== "admin" && actor.jobType !== "manager") notFound();
  return actor;
}

/** Рабочий экран курьера. */
export async function requireCourier() {
  const actor = await requireActor();
  if (!isCourier(actor)) notFound();
  return actor;
}

export async function requireAdmin() {
  const actor = await requireActor();
  if (actor.role !== "admin") notFound();
  return actor;
}
