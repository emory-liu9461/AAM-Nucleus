"use client";

import { useState } from "react";
import { ScopeAreas } from "./ScopeAreas";
import type { ScopeArea } from "@/lib/job-scope";
import type { WalkTemplate } from "@/db/schema";

/** The areas builder with the walkthrough it follows (a business can have several, e.g. interior and exterior). */
export function ScopeBuilder({ templates, current, initial, units }: { templates: WalkTemplate[]; current: string; initial: ScopeArea[]; units: string[] }) {
  const [key, setKey] = useState(current);
  const t = templates.find((x) => x.key === key) ?? templates[0];
  return (
    <div className="space-y-2">
      {templates.length > 1 ? (
        <label className="field">Walkthrough
          <select className="input" name="template" value={t.key} onChange={(e) => setKey(e.target.value)} data-scope-template>
            {templates.map((x) => <option key={x.key} value={x.key}>{x.name}{x.standard ? " (standard job)" : ""}</option>)}
          </select>
          <span className="text-xs font-normal text-muted">Pick it before filling in the areas: switching keeps only the answers both walkthroughs share.</span>
        </label>
      ) : <input type="hidden" name="template" value={t.key} />}
      <ScopeAreas key={t.key} initial={initial} fields={t.fields} ideas={t.tasks} units={units} areaHint={t.areaHint} />
    </div>
  );
}
