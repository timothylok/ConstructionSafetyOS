"use client";

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto w-full max-w-md p-6 flex flex-col gap-4">
      <h1 className="text-3xl font-extrabold">Something went wrong</h1>
      <p className="muted">Nothing has been lost. Try again. If you are at the gate and it keeps failing, ask your site manager to sign you in manually.</p>
      <button className="btn btn-primary" onClick={reset}>Try again</button>
    </main>
  );
}
