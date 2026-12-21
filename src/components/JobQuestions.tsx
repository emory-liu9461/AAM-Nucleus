import type { WalkField } from "@/db/schema";

export type JobQuestion = Pick<WalkField, "key" | "label" | "kind" | "unit" | "options" | "hint">;

/**
 * The owner's "ask the customer up front" walkthrough questions, on a quote request form. Fields are named
 * job_<key>; ticked options share a name (the form readers join them with "|"). All optional.
 */
export function JobQuestions({ questions, className = "" }: { questions: JobQuestion[]; className?: string }) {
  if (!questions.length) return null;
  return (
    <fieldset className={`grid gap-3 sm:grid-cols-2 ${className}`} data-job-questions>
      <legend className="mb-1 text-sm font-semibold">About the job <span className="font-normal text-muted">(optional, helps us quote)</span></legend>
      {questions.map((q) => {
        const name = `job_${q.key}`;
        if (q.kind === "multi")
          return (
            <div key={q.key} className="field sm:col-span-2">
              <span>{q.label}</span>
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-normal">
                {(q.options ?? []).map((o) => <label key={o} className="flex items-center gap-1.5"><input type="checkbox" name={name} value={o} />{o}</label>)}
              </div>
            </div>
          );
        if (q.kind === "yes") return <label key={q.key} className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name={name} value="yes" />{q.label}</label>;
        if (q.kind === "choice")
          return (
            <label key={q.key} className="field">{q.label}
              <select className="input" name={name} defaultValue=""><option value="">Choose one</option>{(q.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
            </label>
          );
        return (
          <label key={q.key} className="field">{q.label}{q.kind === "number" && q.unit ? ` (${q.unit}, if you know)` : ""}
            <input className="input" name={name} type={q.kind === "number" ? "number" : "text"} min={0} step="any" maxLength={300} placeholder={q.hint} />
          </label>
        );
      })}
    </fieldset>
  );
}
