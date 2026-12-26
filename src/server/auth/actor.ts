import type { Employee } from "../db/schema";
import { forbidden } from "../errors";

/** Кто выполняет действие. Берётся только из сессии, никогда из запроса. */
export type Actor = Omit<Employee, "passwordHash"> & {
  ip?: string | null;
  /** Запись делает система от имени сотрудника, и сам он о ней не знает: уведомление нужно и ему. */
  isSystem?: boolean;
};

/** Каталог, склад и клиенты закрыты для курьера. */
export function assertOffice(actor: Actor) {
  if (actor.role !== "admin" && actor.jobType !== "manager") throw forbidden();
}

export function assertAdmin(actor: Actor) {
  if (actor.role !== "admin") throw forbidden();
}
