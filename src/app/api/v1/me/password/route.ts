import { changePassword, changePasswordInput } from "@/server/auth/service";
import { privateRoute, readBody } from "@/server/http";

export const POST = privateRoute(
  async ({ req, db, actor, token }) => {
    await changePassword(db, actor, token, await readBody(req, changePasswordInput));
    return new Response(null, { status: 204 });
  },
  { allowPasswordChangePending: true },
);
