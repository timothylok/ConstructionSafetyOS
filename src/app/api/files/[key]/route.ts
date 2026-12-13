import { getDb } from "@/db";
import { canViewFile } from "@/lib/passport";
import { getCurrentUser } from "@/lib/session";
import { readUpload } from "@/lib/storage";
import { canViewTaskPhoto } from "@/lib/tasks";

export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorised", { status: 401 });
  const db = await getDb();
  if (!(await canViewFile(db, user.id, key)) && !(await canViewTaskPhoto(db, user.id, key))) return new Response("Not found", { status: 404 });
  const file = await readUpload(key);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file.data), {
    headers: { "Content-Type": file.contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
