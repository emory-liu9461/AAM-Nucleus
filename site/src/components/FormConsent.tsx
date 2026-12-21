import Link from "@/components/SiteLink";
/* What someone agrees to by sending a quote form (TCPA/CASL-friendly wording), with links to the policies. */
export function ConsentNote({ businessName }: { businessName: string }) {
  const name = businessName.replace(/\.+$/, "");
  return (
    <>
      By sending this, you agree that {name} may contact you about your request by phone, text or email, including automated texts. Message and data rates may apply; reply STOP to opt out.
      See our <Link href="/privacy" className="underline hover:text-ink">Privacy policy</Link> and <Link href="/terms" className="underline hover:text-ink">Terms</Link>.
    </>
  );
}

export function MarketingCheckbox({ businessName }: { businessName: string }) {
  return (
    <label className="flex items-start gap-2 text-sm font-normal text-muted sm:col-span-2">
      <input type="checkbox" name="marketing_consent" value="yes" className="mt-1" />
      <span>Optional: also send me occasional offers and tips from {businessName.replace(/\.+$/, "")} by email or text. Not required to get a quote; unsubscribe anytime.</span>
    </label>
  );
}
