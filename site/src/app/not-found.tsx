import Link from "@/components/SiteLink";

export default function NotFound() {
  return (
    <main className="wrap py-24 text-center">
      <h1 className="mt-2 text-3xl font-bold">We couldn&apos;t find that page</h1>
      <p className="mt-2 text-muted">It may have moved. Try the home page instead.</p>
      <Link href="/" className="btn-primary mt-6">Go to the home page</Link>
    </main>
  );
}
