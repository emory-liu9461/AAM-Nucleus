import { needsName } from "@/lib/names";

/**
 * In a form that sends something to the customer: when we don't have their name (they texted
 * or called in, so only their number is on file), ask for it here. It's saved on the contact,
 * so this and every later text says "Hi Sarah" instead of their phone number.
 */
export function AskName({ contact, compact }: { contact: { firstName?: string | null }; compact?: boolean }) {
  if (!needsName(contact)) return null;
  if (compact)
    return <input name="firstName" required maxLength={80} className="input h-7 w-28 py-0 text-xs" placeholder="Their first name" aria-label="Customer's first name" title="We don't have their name yet: texts would say Hi there" />;
  return (
    <span className="flex w-full flex-wrap items-end gap-2 rounded-lg bg-amber-500/10 p-2 text-sm">
      <span className="w-full text-xs text-amber-800 dark:text-amber-200">We don&apos;t have their name yet (only their number). Add it so the message greets them by name:</span>
      <input name="firstName" required maxLength={80} className="input h-9 w-40" placeholder="First name" aria-label="Customer's first name" />
      <input name="lastName" maxLength={80} className="input h-9 w-40" placeholder="Last name (optional)" aria-label="Customer's last name" />
    </span>
  );
}
