"use server";

import { revalidatePath } from "next/cache";
import { answerByToken } from "@/lib/contact-check";
import { allow } from "@/lib/rate-limit";

/** The customer's answer on the email confirm page. */
export async function answerConfirm(token: string, yes: boolean) {
  if (!(await allow(`confirm:${token}`, 10, 60))) return;
  await answerByToken(token, yes);
  revalidatePath(`/confirm/${token}`);
}
