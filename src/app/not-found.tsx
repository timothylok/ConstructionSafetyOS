import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-md p-6 flex flex-col gap-4">
      <h1 className="text-3xl font-extrabold">Not found</h1>
      <p className="muted">This page does not exist, or the QR code has been replaced. Ask your site manager for the current QR code.</p>
      <Link className="btn w-fit" href="/">Home</Link>
    </main>
  );
}
