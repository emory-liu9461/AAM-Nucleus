"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import { savePhotoPolicy } from "@/lib/photo-archive";
import type { FormState } from "@/app/auth-actions";

/** Owner: turn the yearly photo clean-up on or off and pick its day. */
export async function savePhotoCleanup(_: FormState, form: FormData): Promise<FormState> {
  const s = await requireSession();
  if (s.user.role !== "owner" || s.viewer) return { error: "Only the owner can change this." };
  const day = String(form.get("day") ?? "");
  if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day) || day === "02-29" || day === "02-30" || day === "02-31") return { error: "Pick a month and day." };
  await savePhotoPolicy({ erase: form.get("erase") === "on", day });
  revalidatePath("/photos");
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}
