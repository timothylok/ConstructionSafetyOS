"use client";

import { useEffect, useState } from "react";

interface Person {
  attendanceId: string; userId: string; name: string; employer: string | null; trade: string | null;
  mobile: string | null; inAt: string; warnings: string[];
}
interface Payload { now: string; people: Person[]; byEmployer: { employer: string; count: number }[] }

const key = (siteId: string) => `siteos:onsite:${siteId}`;
const nzTime = (iso: string) => new Intl.DateTimeFormat("en-NZ", { timeZone: "Pacific/Auckland", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

/** Live on-site list. Polls every 10 s and keeps the last copy so it still shows when offline. */
export default function LiveList({
  siteId, initial, signOutAction,
}: { siteId: string; initial: Payload; signOutAction: (fd: FormData) => void | Promise<void> }) {
  const [data, setData] = useState<Payload>(initial);
  const [offline, setOffline] = useState(false);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch(`/api/sites/${siteId}/onsite`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as Payload;
        if (!alive) return;
        setData(json);
        setOffline(false);
        localStorage.setItem(key(siteId), JSON.stringify(json));
      } catch {
        if (!alive) return;
        setOffline(true);
        const cached = localStorage.getItem(key(siteId));
        if (cached) setData(JSON.parse(cached));
      }
    };
    localStorage.setItem(key(siteId), JSON.stringify(initial));
    const id = setInterval(tick, 10000);
    return () => { alive = false; clearInterval(id); };
  }, [siteId, initial]);

  const people = data.people.filter((p) => !filter || (p.employer ?? "") === filter);

  return (
    <section className="flex flex-col gap-4" aria-live="polite">
      {offline && <p role="alert" className="badge-warn">Offline. Showing the list as at {nzTime(data.now)}.</p>}
      <div className="flex items-baseline gap-4 flex-wrap">
        <p className="text-5xl font-extrabold" aria-label={`${data.people.length} people on site`}>{data.people.length}</p>
        <p className="text-xl">on site · updated {nzTime(data.now)}</p>
      </div>
      <div className="flex gap-2 flex-wrap">
        <button className={`btn ${filter === "" ? "btn-primary" : ""}`} onClick={() => setFilter("")}>All</button>
        {data.byEmployer.map((e) => (
          <button key={e.employer} className={`btn ${filter === e.employer ? "btn-primary" : ""}`} onClick={() => setFilter(e.employer)}>
            {e.employer} ({e.count})
          </button>
        ))}
      </div>
      <ul className="flex flex-col gap-3">
        {people.map((p) => (
          <li key={p.attendanceId} className="card flex flex-col gap-2">
            <div className="flex justify-between gap-3 flex-wrap">
              <div>
                <div className="font-bold text-xl">{p.name}</div>
                <div className="muted">{p.employer ?? "Unknown"}{p.trade ? ` · ${p.trade}` : ""} · in {nzTime(p.inAt)}</div>
              </div>
              {p.mobile && <a className="btn" href={`tel:${p.mobile}`}>Call {p.mobile}</a>}
            </div>
            {p.warnings.length > 0 && <div className="flex gap-2 flex-wrap">{p.warnings.map((w) => <span key={w} className="badge-warn">{w}</span>)}</div>}
            <form action={signOutAction} className="flex gap-2 flex-wrap">
              <input type="hidden" name="attendanceId" value={p.attendanceId} />
              <input name="reason" required placeholder="Reason for manual sign-out" aria-label={`Reason to sign out ${p.name}`} className="input" style={{ maxWidth: 320 }} />
              <button className="btn" type="submit">Sign out</button>
            </form>
          </li>
        ))}
        {people.length === 0 && <li className="muted">Nobody is signed in.</li>}
      </ul>
    </section>
  );
}
