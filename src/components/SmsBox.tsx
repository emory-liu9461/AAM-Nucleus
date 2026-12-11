"use client";

import { useEffect, useRef, useState } from "react";
import { smsSafe, smsSegments } from "@/lib/sms-cost";

type Props = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** Show the meter only while the form's radio `radioName` has one of these values (a text, not email). */
  when?: { radioName: string; values: string[] };
};

/**
 * A message box with a live text-cost meter: how many billed text segments the message will use,
 * and which characters (usually emoji) push it into pricier Unicode segments.
 */
export function SmsBox({ when, ...props }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState("");
  const [active, setActive] = useState(!when);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const sync = () => {
      setValue(ref.current?.value ?? "");
      if (when) {
        const picked = form.querySelector<HTMLInputElement>(`input[name="${when.radioName}"]:checked, input[type="hidden"][name="${when.radioName}"]`)?.value;
        setActive(Boolean(picked && when.values.includes(picked)));
      }
    };
    sync();
    form.addEventListener("input", sync);
    form.addEventListener("change", sync);
    form.addEventListener("reset", () => setTimeout(sync));
    return () => {
      form.removeEventListener("input", sync);
      form.removeEventListener("change", sync);
    };
  }, [when]);

  const sent = smsSafe(value);
  const info = smsSegments(sent);
  const plain = smsSegments(sent.replace(/[^\n\r -~£¥èéùìòÇØøÅåÄÖÑÜäöñüàßÉæÆ¡¿§€]/gu, ""));
  return (
    <div className="space-y-1">
      <textarea ref={ref} {...props} />
      {active && value.trim() && (
        <p className={`text-xs ${info.segments > 2 || info.encoding === "Unicode" ? "text-amber-700 dark:text-amber-300" : "text-muted"}`} aria-live="polite">
          {info.segments === 1 ? "1 text" : `${info.segments} texts`} ({info.chars}/{info.segments === 1 ? info.perSegment : info.perSegment * info.segments} characters)
          {info.encoding === "Unicode" && (
            <>
              {" · "}
              <b>{info.culprits.slice(0, 4).join(" ")}</b> {info.culprits.length === 1 ? "is a special character" : "are special characters"}: they cut each text to 70 characters
              {plain.segments < info.segments ? `. Without ${info.culprits.length === 1 ? "it" : "them"} this would be ${plain.segments === 1 ? "1 text" : `${plain.segments} texts`}.` : "."}
            </>
          )}
          {info.encoding === "GSM-7" && info.segments > 2 && " · long messages are billed as several texts"}
        </p>
      )}
    </div>
  );
}
