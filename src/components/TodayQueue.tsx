import Link from "next/link";
import type { Business } from "@/db/schema";
import { todayQueue, type TodayItem } from "@/lib/today";

const GROUPS: [TodayItem["group"], string][] = [
  ["reply", "💬 Reply"], ["schedule", "📅 Schedule"], ["approve", "✅ Approve"], ["watch", "🌧 Watch"], ["money", "💵 Money"], ["sell", "📞 Sell"],
];

/** Everything waiting on a person today, from every tab, each with its one action. */
export async function TodayQueue({ list }: { list: Business[] }) {
  const all = (await Promise.all(list.map(async (b) => (await todayQueue(b)).map((i) => ({ ...i, biz: list.length > 1 ? b.name : "" }))))).flat();
  return (
    <section className="card" id="today" data-today={all.length}>
      <div className="flex items-baseline justify-between">
        <h2 className="card-title">Today: what needs you</h2>
        <span className="text-xs text-muted">{all.length ? `${all.length} item${all.length === 1 ? "" : "s"} · done items drop off by themselves` : ""}</span>
      </div>
      {!all.length && <p className="mt-2 text-sm text-muted">Nothing waiting on you. 🎉</p>}
      <div className="mt-2 space-y-3">
        {GROUPS.map(([g, title]) => {
          const items = all.filter((i) => i.group === g).sort((a, z) => Number(Boolean(z.urgent)) - Number(Boolean(a.urgent)));
          if (!items.length) return null;
          return (
            <div key={g}>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted">{title} ({items.length})</div>
              <ul className="mt-1 divide-y divide-line">
                {items.slice(0, 8).map((i) => (
                  <li key={i.key + i.biz} className="flex items-center justify-between gap-3 py-2 text-sm" data-today-item={i.key}>
                    <div className="min-w-0">
                      <div className={`truncate font-medium ${i.urgent ? "text-bad" : ""}`}>{i.biz && <span className="mr-1 text-xs text-muted">{i.biz} ·</span>}{i.title}</div>
                      {i.detail && <div className="truncate text-xs text-muted">{i.detail}</div>}
                    </div>
                    <Link href={i.href} className="btn shrink-0 px-3 py-1 text-xs">{i.action}</Link>
                  </li>
                ))}
                {items.length > 8 && <li className="py-1 text-xs text-muted">+ {items.length - 8} more</li>}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
