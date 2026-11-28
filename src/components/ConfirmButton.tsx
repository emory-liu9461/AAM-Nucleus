"use client";

/** A submit button that asks "are you sure?" first (keeps its name/value so the form knows which button). */
export function ConfirmButton({ message, children, ...rest }: { message: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} onClick={(e) => { if (!window.confirm(message)) e.preventDefault(); }}>
      {children}
    </button>
  );
}
