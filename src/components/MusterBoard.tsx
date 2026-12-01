"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Status = "unknown" | "accounted" | "missing" | "off_site";
type EvacType = "fire" | "earthquake" | "gas" | "other";
interface Person { userId: string; name: string; employer: string | null; mobile: string | null; status: Status; markedAt: string | null }
interface Evac { id: string; type: EvacType; isDrill: boolean; startedAt: string; assemblyPoint: string | null }
interface State { evacuation: Evac; people: Person[] }
type Op =
  | { kind: "start"; type: EvacType; isDrill: boolean; at: string }
  | { kind: "mark"; userId: string; status: Status; at: string }
  | { kind: "end"; at: string };
interface OnSite { userId: string; name: string; employer: string | null; mobile: string | null }
interface Stored { state: State | null; queue: Op[]; onSite: OnSite[]; syncedAt: string | null }

const storeKey = (siteId: string) => `siteos:muster:${siteId}`;
const nz = (iso: string) => new Intl.DateTimeFormat("en-NZ", { timeZone: "Pacific/Auckland", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(iso));

/** Apply one op to local state. The same function replays pending ops on top of fresh server state. */
function applyOp(state: State | null, op: Op, onSite: OnSite[], assemblyPoint: string | null): State | null {
  if (op.kind === "start") {
    if (state) return state;
    return {
      evacuation: { id: "local", type: op.type, isDrill: op.isDrill, startedAt: op.at, assemblyPoint },
      people: onSite.map((p) => ({ ...p, status: "unknown" as Status, markedAt: null })),
    };
  }
  if (!state) return state;
  if (op.kind === "end") return null;
  return {
    ...state,
    people: state.people.map((p) =>
      p.userId === op.userId && (!p.markedAt || p.markedAt <= op.at) ? { ...p, status: op.status, markedAt: op.at } : p),
  };
}

export default function MusterBoard({
  siteId, siteName, assemblyPoint, initialState, initialOnSite, historyHref,
}: {
  siteId: string; siteName: string; assemblyPoint: string | null; initialState: State | null; initialOnSite: OnSite[]; historyHref: string;
}) {
  const [stored, setStored] = useState<Stored>(() => ({ state: initialState, queue: [], onSite: initialOnSite, syncedAt: null }));
  const [online, setOnline] = useState(true);
  const [ending, setEnding] = useState(false);
  const [starting, setStarting] = useState(false);
  const [type, setType] = useState<EvacType>("fire");
  const [drill, setDrill] = useState(false);
  const busy = useRef(false);
  const ref = useRef(stored);

  const persist = useCallback((next: Stored) => {
    ref.current = next;
    setStored(next);
    localStorage.setItem(storeKey(siteId), JSON.stringify(next));
  }, [siteId]);

  // restore anything queued before a reload or a dropped connection
  useEffect(() => {
    const raw = localStorage.getItem(storeKey(siteId));
    if (raw) {
      const saved = JSON.parse(raw) as Stored;
      // deferred: restoring queued ops from before a reload happens after hydration, outside the render pass
      if (saved.queue.length) queueMicrotask(() => persist({ ...saved, onSite: saved.onSite.length ? saved.onSite : initialOnSite }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId]);

  const sync = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const sending = ref.current.queue;
    try {
      const res = await fetch(`/api/sites/${siteId}/evacuation`, {
        method: sending.length ? "POST" : "GET",
        headers: { "Content-Type": "application/json" },
        body: sending.length ? JSON.stringify({ ops: sending }) : undefined,
        cache: "no-store",
      });
      if (!res.ok) throw new Error(String(res.status));
      const { state } = (await res.json()) as { state: State | null };
      const cur = ref.current;
      const pending = cur.queue.slice(sending.length); // ops added while the request was in flight
      let next = state;
      for (const op of pending) next = applyOp(next, op, cur.onSite, assemblyPoint);
      persist({ ...cur, state: next, queue: pending, syncedAt: new Date().toISOString() });
      setOnline(true);
    } catch {
      setOnline(false);
    } finally {
      busy.current = false;
    }
  }, [siteId, assemblyPoint, persist]);

  useEffect(() => {
    sync();
    const id = setInterval(sync, 5000);
    const on = () => sync();
    window.addEventListener("online", on);
    return () => { clearInterval(id); window.removeEventListener("online", on); };
  }, [sync]);

  const run = (op: Op) => {
    const cur = ref.current;
    persist({ ...cur, state: applyOp(cur.state, op, cur.onSite, assemblyPoint), queue: [...cur.queue, op] });
    sync();
  };

  const state = stored.state;
  const counts = { accounted: 0, missing: 0, off_site: 0, unknown: 0 };
  state?.people.forEach((p) => counts[p.status]++);
  const order: Record<Status, number> = { unknown: 0, missing: 1, off_site: 2, accounted: 3 };
  const people = [...(state?.people ?? [])].sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));

  return (
    <section className="flex flex-col gap-4">
      <p role="status" className={online ? "badge-warn w-fit" : "badge-bad w-fit"}>
        {online
          ? `Online. Last sync ${stored.syncedAt ? nz(stored.syncedAt) : "just now"}`
          : `OFFLINE. Last sync ${stored.syncedAt ? nz(stored.syncedAt) : "never"}. ${stored.queue.length} change(s) will send when the signal returns.`}
      </p>

      {!state ? (
        <div className="card flex flex-col gap-4">
          <h2 className="text-2xl font-bold">Start an evacuation at {siteName}</h2>
          <p>{stored.onSite.length} people are on site{online ? "" : " (offline list)"}. Everyone will be texted and put on the roll call.</p>
          {!starting ? (
            <button className="btn btn-danger" style={{ minHeight: 72, fontSize: 22 }} onClick={() => setStarting(true)}>Start evacuation</button>
          ) : (
            <div className="flex flex-col gap-3">
              <label className="label" htmlFor="etype">Type</label>
              <select id="etype" className="input" value={type} onChange={(e) => setType(e.target.value as EvacType)}>
                <option value="fire">Fire</option><option value="earthquake">Earthquake</option><option value="gas">Gas</option><option value="other">Other</option>
              </select>
              <label className="flex items-center gap-3"><input type="checkbox" className="h-6 w-6" checked={drill} onChange={(e) => setDrill(e.target.checked)} /> This is a drill</label>
              <div className="flex gap-3 flex-wrap">
                <button className="btn btn-danger" style={{ minHeight: 72 }} onClick={() => { run({ kind: "start", type, isDrill: drill, at: new Date().toISOString() }); setStarting(false); }}>
                  Confirm: {drill ? "start DRILL" : "EVACUATE NOW"}
                </button>
                <button className="btn" onClick={() => setStarting(false)}>Cancel</button>
              </div>
            </div>
          )}
          <a className="underline" href={historyHref}>Past evacuation records</a>
        </div>
      ) : (
        <>
          <div className="card" style={{ borderColor: "#b91c1c" }}>
            <h2 className="text-2xl font-extrabold">{state.evacuation.isDrill ? "DRILL: " : ""}Evacuation: {state.evacuation.type}</h2>
            <p>Started {nz(state.evacuation.startedAt)}. Assembly point: {state.evacuation.assemblyPoint ?? assemblyPoint ?? "not set"}</p>
            <div className="mt-3 grid grid-cols-4 gap-2 text-center">
              <Count label="Unknown" n={counts.unknown} tone="bg-red-100" />
              <Count label="Missing" n={counts.missing} tone="bg-red-200" />
              <Count label="Off site" n={counts.off_site} tone="bg-gray-100" />
              <Count label="Safe" n={counts.accounted} tone="bg-green-100" />
            </div>
          </div>
          <ul className="flex flex-col gap-2">
            {people.map((p) => (
              <li key={p.userId} className="card flex flex-col gap-2" style={p.status === "accounted" ? { opacity: 0.7 } : undefined}>
                <div className="flex justify-between gap-2 flex-wrap">
                  <div><span className="font-bold text-xl">{p.name}</span> <span className="muted">{p.employer}</span></div>
                  <span className={p.status === "accounted" ? "badge-warn" : "badge-bad"}>{p.status.replace("_", " ")}</span>
                </div>
                <div className="flex gap-2 flex-wrap">
                  <button className="btn btn-ok" onClick={() => run({ kind: "mark", userId: p.userId, status: "accounted", at: new Date().toISOString() })}>Safe</button>
                  <button className="btn btn-danger" onClick={() => run({ kind: "mark", userId: p.userId, status: "missing", at: new Date().toISOString() })}>Missing</button>
                  <button className="btn" onClick={() => run({ kind: "mark", userId: p.userId, status: "off_site", at: new Date().toISOString() })}>Off site</button>
                  {p.mobile && <a className="btn" href={`tel:${p.mobile}`}>Call</a>}
                </div>
              </li>
            ))}
          </ul>
          {!ending ? (
            <button className="btn" onClick={() => setEnding(true)}>End evacuation</button>
          ) : (
            <div className="card flex flex-col gap-3">
              <p className="font-bold">{counts.unknown + counts.missing > 0 ? `${counts.unknown + counts.missing} people are still not accounted for. ` : ""}End the evacuation and lock the record?</p>
              <div className="flex gap-3">
                <button className="btn btn-danger" onClick={() => { run({ kind: "end", at: new Date().toISOString() }); setEnding(false); }}>Yes, end it</button>
                <button className="btn" onClick={() => setEnding(false)}>Keep going</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Count({ label, n, tone }: { label: string; n: number; tone: string }) {
  return <div className={`rounded-lg p-2 ${tone}`}><div className="text-3xl font-extrabold">{n}</div><div className="text-sm font-bold">{label}</div></div>;
}
