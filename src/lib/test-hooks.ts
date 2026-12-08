/*
 * Tests point Nucleus at local stand-ins for Twilio, Postmark, Stripe and Meta with *_API_BASE variables.
 * Those overrides only work when NUCLEUS_TEST_APIS=1, so a stray variable on the live site can never
 * send credentials or customer data anywhere but the real services.
 */
export function apiBase(envName: string, real: string) {
  const v = process.env[envName];
  return (process.env.NUCLEUS_TEST_APIS === "1" && v ? v : real).replace(/\/$/, "");
}
