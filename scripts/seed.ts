import { eq } from "drizzle-orm";
import { getDb } from "../src/db";
import { users } from "../src/db/schema";
import { assignSiteManager, createCompany, createSite } from "../src/lib/access";
import { ensureSystemCertTypes } from "../src/lib/certs";

async function user(db: Awaited<ReturnType<typeof getDb>>, email: string) {
  await db.insert(users).values({ email }).onConflictDoNothing();
  const [u] = await db.select().from(users).where(eq(users.email, email));
  return u;
}

async function main() {
  const db = await getDb();
  await ensureSystemCertTypes(db);
  const admin = await user(db, "admin@demo.test");
  const mgr1 = await user(db, "manager1@demo.test");
  const mgr2 = await user(db, "manager2@demo.test");
  const company = await createCompany(db, admin.id, "Demo Builders Ltd");
  const s1 = await createSite(db, admin.id, company.id, { name: "12 Queen St Apartments", address: "12 Queen St, Auckland", assemblyPoint: "Car park, Queen St corner" });
  const s2 = await createSite(db, admin.id, company.id, { name: "Albany Retail Fitout", address: "Albany, Auckland" });
  await assignSiteManager(db, admin.id, s1.id, mgr1.id);
  await assignSiteManager(db, admin.id, s2.id, mgr2.id);
  console.log("Seeded. Sign in with admin@demo.test (magic link prints to this server's console in dev).");
  process.exit(0);
}

main();
