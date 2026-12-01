"use client";

import { useRef, useState } from "react";

interface Hit { userId: string; name: string; employer: string | null }
type Result = { ok: true; action: "in" | "out"; name: string } | { ok: false; reason: string };

const MESSAGES: Record<string, string> = {
  bad_pin: "Wrong PIN. Try again.",
  no_pin: "No PIN set. Set one in your passport on your phone, or ask the site manager.",
  locked: "Too many tries. Wait 10 minutes or ask the site manager.",
  unknown_worker: "Not found. Scan the site QR code on your phone to register.",
  profile_incomplete: "Your profile is incomplete. Finish it on your phone.",
};

/** Gate tablet: find your name, enter your PIN, you are signed in or out. */
export default function Kiosk({
  siteId, siteName, punch, exit,
}: {
  siteId: string; siteName: string;
  punch: (workerId: string, pin: string) => Promise<Result>;
  exit: (pin: string) => Promise<boolean>;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [chosen, setChosen] = useState<Hit | null>(null);
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [exiting, setExiting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const reset = () => { setChosen(null); setPin(""); setQ(""); setHits([]); };

  const search = (value: string) => {
    setQ(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      if (value.trim().length < 2) return setHits([]);
      const res = await fetch(`/api/sites/${siteId}/kiosk?q=${encodeURIComponent(value)}`, { cache: "no-store" });
      setHits(res.ok ? ((await res.json()) as { hits: Hit[] }).hits : []);
    }, 250);
  };

  const submit = async () => {
    if (!chosen) return;
    const r = await punch(chosen.userId, pin);
    if (r.ok) {
      setMsg({ ok: true, text: r.action === "in" ? `${r.name}: signed IN` : `${r.name}: signed OUT` });
      reset();
      setTimeout(() => setMsg(null), 4000);
    } else {
      setMsg({ ok: false, text: MESSAGES[r.reason] ?? "Something went wrong." });
      setPin("");
    }
  };

  return (
    <section className="flex flex-col gap-5">
      <h1 className="text-4xl font-extrabold">{siteName}: sign in / out</h1>
      {msg && <p role="status" className={`text-2xl font-bold rounded-lg p-4 ${msg.ok ? "bg-green-100" : "bg-red-100"}`}>{msg.text}</p>}
      {!chosen ? (
        <>
          <label className="label text-xl" htmlFor="kq">Type your name</label>
          <input id="kq" className="input" style={{ minHeight: 64, fontSize: 24 }} value={q} onChange={(e) => search(e.target.value)} autoComplete="off" />
          <ul className="flex flex-col gap-3">
            {hits.map((h) => (
              <li key={h.userId}>
                <button className="btn w-full justify-start" style={{ minHeight: 72, fontSize: 22 }} onClick={() => { setChosen(h); setMsg(null); }}>
                  {h.name} <span className="muted ml-3">{h.employer}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="muted">First time here? Scan the site QR code with your phone to register.</p>
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-2xl font-bold">{chosen.name}: enter your 4-digit PIN</p>
          <input className="input" style={{ minHeight: 72, fontSize: 36, letterSpacing: 12, textAlign: "center" }} type="password" inputMode="numeric"
            maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} aria-label="PIN" autoFocus />
          <div className="flex gap-3">
            <button className="btn btn-ok" style={{ minHeight: 72, fontSize: 22 }} disabled={pin.length !== 4} onClick={submit}>Go</button>
            <button className="btn" style={{ minHeight: 72 }} onClick={reset}>Back</button>
          </div>
        </div>
      )}
      <div className="mt-8 border-t-2 pt-4" style={{ borderColor: "var(--line)" }}>
        {!exiting ? (
          <button className="btn" onClick={() => setExiting(true)}>Manager: exit kiosk</button>
        ) : (
          <form className="flex gap-3 flex-wrap" onSubmit={async (e) => {
            e.preventDefault();
            const pinValue = String(new FormData(e.currentTarget).get("mpin") ?? "");
            if (!(await exit(pinValue))) setMsg({ ok: false, text: "Wrong manager PIN." });
          }}>
            <input name="mpin" type="password" inputMode="numeric" maxLength={4} className="input" style={{ maxWidth: 200 }} aria-label="Manager PIN" />
            <button className="btn" type="submit">Exit</button>
          </form>
        )}
      </div>
    </section>
  );
}
