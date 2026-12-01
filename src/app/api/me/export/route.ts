import { getDb } from "@/db";
import { withUser } from "@/lib/api";
import { exportWorkerData } from "@/lib/privacy";

export async function GET() {
  return withUser(async (user) =>
    new Response(JSON.stringify(await exportWorkerData(await getDb(), user.id), null, 2), {
      headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="my-siteos-data.json"', "Cache-Control": "no-store" },
    }),
  );
}
