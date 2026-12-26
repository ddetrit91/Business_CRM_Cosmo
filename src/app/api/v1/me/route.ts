import { privateRoute } from "@/server/http";

export const GET = privateRoute(
  async ({ actor }) => {
    const { id, fullName, position, login, role, jobType, locale, theme, mustChangePassword } = actor;
    return Response.json({ id, fullName, position, login, role, jobType, locale, theme, mustChangePassword });
  },
  { allowPasswordChangePending: true },
);
