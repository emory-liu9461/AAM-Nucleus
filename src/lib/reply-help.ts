import type { Business } from "@/db/schema";

/** Saved replies, one tap from the reply box. {first} = the customer's first name, {business} = yours. */
export const DEFAULT_QUICK_REPLIES: { label: string; text: string }[] = [
  { label: "On our way", text: "Hi {first}, we're on our way and should be there in about 20 minutes." },
  { label: "Running late", text: "Hi {first}, sorry, we're running about 30 minutes behind today. We'll be there as soon as we can." },
  { label: "Rain delay", text: "Hi {first}, rain is in the forecast, so we'd like to move the outdoor work to the next dry day. We'll confirm the new date shortly." },
  { label: "Quote sent", text: "Hi {first}, your quote is on its way. You can view it and accept it online from the link. Any questions, just reply here." },
  { label: "Thanks!", text: "Thanks {first}! It was a pleasure working with you. — {business}" },
];

export function quickReplies(b: Pick<Business, "flowSettings">) {
  const own = b.flowSettings?.quickReplies;
  return own?.length ? own : DEFAULT_QUICK_REPLIES;
}
