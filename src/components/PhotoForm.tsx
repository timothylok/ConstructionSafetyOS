"use client";

import { useRef, useState } from "react";

const TARGET_BYTES = 900 * 1024; // comfortably under the 1 MB server limit

/** Resizes and re-encodes a photo as JPEG until it fits under the target size. */
async function shrink(file: File): Promise<File> {
  if (file.size <= TARGET_BYTES && ["image/jpeg", "image/png", "image/webp"].includes(file.type)) return file;
  const bitmap = await createImageBitmap(file);
  let scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.65, 0.5]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= TARGET_BYTES) return new File([blob], "photo.jpg", { type: "image/jpeg" });
    }
    scale *= 0.75;
  }
  throw new Error("Could not make this photo small enough. Try another photo.");
}

export default function PhotoForm({
  action, taskId, label, submitText,
}: { action: (formData: FormData) => Promise<void>; taskId: string; label: string; submitText: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ ready: boolean; busy: boolean; message: string }>({ ready: false, busy: false, message: "" });

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return setState({ ready: false, busy: false, message: "" });
    setState({ ready: false, busy: true, message: "Preparing photo…" });
    try {
      const small = await shrink(file);
      const dt = new DataTransfer();
      dt.items.add(small);
      if (input.current) input.current.files = dt.files;
      setState({ ready: true, busy: false, message: `Photo ready (${Math.round(small.size / 1024)} KB)` });
    } catch (err) {
      if (input.current) input.current.value = "";
      setState({ ready: false, busy: false, message: err instanceof Error ? err.message : "Could not read this photo" });
    }
  }

  return (
    <form action={action} className="card flex flex-col gap-3">
      <input type="hidden" name="taskId" value={taskId} />
      <label className="label" htmlFor={`photo-${submitText}`}>{label}</label>
      <input ref={input} id={`photo-${submitText}`} name="photo" type="file" accept="image/*" capture="environment" required onChange={onChange} className="input" />
      {state.message && <p className="muted" role="status">{state.message}</p>}
      <button className="btn btn-primary" type="submit" disabled={!state.ready}>{submitText}</button>
    </form>
  );
}
