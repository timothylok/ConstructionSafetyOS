import { ForbiddenError } from "./access";
import { getCurrentUser } from "./session";

/** Wraps an authenticated JSON API handler: 401 when signed out, 403 on access errors, 400 on bad input. */
export async function withUser(fn: (user: { id: string; email: string }) => Promise<Response>): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Unauthorised" }, { status: 401 });
  try {
    return await fn(user);
  } catch (e) {
    if (e instanceof ForbiddenError) return Response.json({ error: "Forbidden" }, { status: 403 });
    if (e instanceof Error) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
