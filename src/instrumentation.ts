/** Выполняется один раз при запуске сервера: с боевым ключом Stripe CRM не запускается. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertTestKey } = await import("./server/payments/provider");
  assertTestKey(process.env.STRIPE_SECRET_KEY?.trim());
}
