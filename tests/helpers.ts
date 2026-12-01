import { createMemoryDb, type Db } from "@/db";
import { users } from "@/db/schema";

export async function freshDb(): Promise<Db> {
  return createMemoryDb();
}

export async function makeUser(db: Db, email: string) {
  const [u] = await db.insert(users).values({ email }).returning();
  return u;
}
