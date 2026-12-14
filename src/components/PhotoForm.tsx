"use client";

import { useState } from "react";

const MAX_BYTES = 4_400_000; // same limit the server enforces (under Vercel's 4.5 MB request cap)

export default function PhotoForm({
  action, taskId, label, submitText,
}: { action: (formData: FormData) => Promise<void>; taskId: string; label: string; submitText: string }) {
  const [state, setState] = useState<{ ready: boolean; message: string }>({ ready: false, message: "" });

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return setState({ ready: false, message: "" });
    if (file.size > MAX_BYTES) {
      e.target.value = "";
      return setState({ ready: false, message: `That photo is ${(file.size / 1_000_000).toFixed(1)} MB. The limit is 4.4 MB, so choose a smaller photo.` });
    }
    setState({ ready: true, message: `Photo ready (${Math.round(file.size / 1024)} KB)` });
  }

  return (
    <form action={action} className="card flex flex-col gap-3">
      <input type="hidden" name="taskId" value={taskId} />
      <label className="label" htmlFor={`photo-${submitText}`}>{label}</label>
      <input id={`photo-${submitText}`} name="photo" type="file" accept="image/*" capture="environment" required onChange={onChange} className="input" />
      {state.message && <p className={state.ready ? "muted" : "badge-bad"} role="status">{state.message}</p>}
      <button className="btn btn-primary" type="submit" disabled={!state.ready}>{submitText}</button>
    </form>
  );
}
