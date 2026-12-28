"use client";

import { useActionState, useEffect, useRef } from "react";
import type { FormState } from "@/app/auth-actions";
import { keepValuesOnSubmit } from "./useKeepValues";

/** A form whose server action returns { error } or { ok }, shown under the fields. */
export function ActionForm({
  action,
  submit,
  pendingText = "Saving…",
  className = "",
  children,
  resetOnSuccess = false,
  confirm,
  closeDetails = false,
  buttonClassName = "btn",
  id,
}: {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  submit: string;
  pendingText?: string;
  className?: string;
  children: React.ReactNode;
  resetOnSuccess?: boolean;
  confirm?: string; // ask "are you sure?" before submitting
  closeDetails?: boolean; // once saved, fold the <details> it sits in back to its fixed view
  buttonClassName?: string;
  id?: string; // other fields can join this form with form="<id>" (e.g. ticks in a table's rows)
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (closeDetails && state?.ok) ref.current?.closest("details")?.removeAttribute("open");
  }, [closeDetails, state]);
  return (
    <form ref={ref} id={id} onSubmit={(e) => { if (confirm && !window.confirm(confirm)) { e.preventDefault(); return; } keepValuesOnSubmit(formAction)(e); }} className={className} key={resetOnSuccess && state?.ok ? state.ok : undefined}>
      {children}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-full">
        <button className={buttonClassName} disabled={pending}>
          {pending ? pendingText : submit}
        </button>
        {state?.error && <p className="text-sm text-bad">{state.error}</p>}
        {state?.ok && <p className="whitespace-pre-line text-sm text-good">{state.ok}</p>}
      </div>
    </form>
  );
}
