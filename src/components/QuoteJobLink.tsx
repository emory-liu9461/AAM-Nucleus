import Link from "next/link";
import { label } from "@/lib/format";

/** "→ Job J-APC-1001 · Scheduled" beside an accepted quote, linking to the job made from it. */
export function QuoteJobLink({ slug, job, className = "mt-1 inline-block text-xs" }: { slug: string; job: { id: string; number: string | null; status: string }; className?: string }) {
  return <Link className={`${className} font-medium text-accent hover:underline`} href={`/b/${slug}/jobs/${job.id}`} data-quote-job={job.number ?? ""}>→ Job {job.number ?? ""} · {label(job.status)}</Link>;
}
