// Добавляет вымышленных сотрудников, товары, клиентов и заказы. Повторный запуск не меняет существующих.
import { existsSync } from "node:fs";
import { eq } from "drizzle-orm";
import { hashPassword, PASSWORD_MIN } from "../src/server/auth/password";
import { getConnection } from "../src/server/db/client";
import { employees } from "../src/server/db/schema";
import { seedDemo } from "./demo-data";
import { seedHistory } from "./demo-history";

if (existsSync(".env")) process.loadEnvFile(".env");

const PEOPLE = [
  { fullName: "Нилуфар Саидова", position: "Руководитель", login: "admin", role: "admin", jobType: null, env: "SEED_ADMIN_PASSWORD" },
  { fullName: "Камола Юнусова", position: "Менеджер по продажам", login: "kamola", role: "employee", jobType: "manager", env: "SEED_MANAGER_PASSWORD" },
  { fullName: "Тимур Алиев", position: "Курьер", login: "timur", role: "employee", jobType: "courier", env: "SEED_COURIER_PASSWORD" },
] as const;

const connection = await getConnection();
try {
  for (const { env, ...person } of PEOPLE) {
    const password = process.env[env] ?? "";
    if (password.length < PASSWORD_MIN) throw new Error(`В .env не заполнен ${env}. Выполните: npm run setup`);
    const [created] = await connection.db
      .insert(employees)
      .values({ ...person, passwordHash: await hashPassword(password), mustChangePassword: false })
      .onConflictDoNothing({ target: employees.login })
      .returning({ login: employees.login });
    console.log(`${person.login}: ${created ? "добавлен, пароль в .env → " + env : "уже есть, не изменён"}`);
  }

  const find = async (login: string) => (await connection.db.select().from(employees).where(eq(employees.login, login)))[0];
  const [admin, manager, courier] = [await find("admin"), await find("kamola"), await find("timur")];
  if (admin?.role === "admin" && manager?.jobType === "manager" && courier?.jobType === "courier") {
    const added = await seedDemo(connection.db, admin, manager.id, courier.id);
    console.log(`Товары: ${added.products ? "добавлены" : "уже есть"}. Клиенты: ${added.clients ? "добавлены" : "уже есть"}. Заказы: ${added.orders ? "добавлены" : "уже есть"}.`);
    // Только вместе с первыми примерами и только в локальной базе: в рабочей истории вымышленных продаж быть не должно.
    if (added.orders && !process.env.DATABASE_URL?.trim() && (await seedHistory(connection.db, admin, courier.id))) console.log("Продажи за прошлые недели: добавлены.");
  }
} finally {
  await connection.close();
}
