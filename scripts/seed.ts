/**
 * Demo data: 1 company, 2 sites, admin + 2 managers, 15 workers across 3 subcontractors,
 * some expired certs, a published induction, and a week of attendance history.
 * Run: npm run db:seed  (uses PGLITE_DIR / DATABASE_URL like the app)
 */
import { eq } from "drizzle-orm";
import { getDb, type Db } from "../src/db";
import { attendances, users } from "../src/db/schema";
import { assignSiteManager, createCompany, createSite } from "../src/lib/access";
import { addCert, linkWorkerToCompany, setKioskPin, upsertProfile } from "../src/lib/passport";
import { ensureSystemCertTypes, listCertTypes, setSiteRequiredCerts } from "../src/lib/certs";
import { acceptConsent } from "../src/lib/consent";
import { createInduction, publishVersion, saveDraftContent, submitInduction } from "../src/lib/inductions";

async function user(db: Db, email: string) {
  await db.insert(users).values({ email }).onConflictDoNothing();
  const [u] = await db.select().from(users).where(eq(users.email, email));
  return u;
}

const SUBS = [
  { name: "Sparky Electrical Ltd", trade: "Electrician", people: ["Aroha Ngata", "Ben Taylor", "Chen Wei", "Dave Kumar", "Emma Walker"] },
  { name: "Kiwi Carpentry Ltd", trade: "Carpenter", people: ["Finn Murray", "Grace Tane", "Hemi Walker", "Isla Brown", "Jack Singh"] },
  { name: "Solid Concrete Co", trade: "Concreter", people: ["Kasey Moana", "Liam O'Brien", "Mere Parata", "Noah Chen", "Olivia Hart"] },
];

async function main() {
  const db = await getDb();
  await ensureSystemCertTypes(db);
  const admin = await user(db, "admin@demo.test");
  const mgr1 = await user(db, "manager1@demo.test");
  const mgr2 = await user(db, "manager2@demo.test");
  const company = await createCompany(db, admin.id, "Demo Builders Ltd");
  const s1 = await createSite(db, admin.id, company.id, { name: "12 Queen St Apartments", address: "12 Queen St, Auckland", assemblyPoint: "Car park, Queen St corner" });
  const s2 = await createSite(db, admin.id, company.id, { name: "Albany Retail Fitout", address: "Albany, Auckland", assemblyPoint: "Main entrance lawn" });
  await assignSiteManager(db, admin.id, s1.id, mgr1.id);
  await assignSiteManager(db, admin.id, s2.id, mgr2.id);

  const certs = await listCertTypes(db, company.id);
  const siteSafe = certs.find((c) => c.name === "Site Safe Passport")!;
  const heights = certs.find((c) => c.name === "Working at Heights")!;
  await setSiteRequiredCerts(db, admin.id, s1.id, [siteSafe.id, heights.id]);
  await setSiteRequiredCerts(db, admin.id, s2.id, [siteSafe.id]);

  const { version } = await createInduction(db, admin.id, company.id, { title: "General site induction" });
  await saveDraftContent(db, admin.id, version.id, {
    passMark: 60, expiryMonths: 12, declaration: "I have read and understood this site induction.",
    sections: [
      { title: "Emergency procedures", body: "Raise the alarm and go to the assembly point. Do not use lifts. Sign in so we know you are on site." },
      { title: "PPE", body: "Hard hat, hi-vis and safety boots are required at all times on site." },
    ],
    questions: [
      { prompt: "What do you do when the alarm sounds?", options: ["Finish the job", "Go to the assembly point", "Use the lift"], correctIndex: 1 },
      { prompt: "When is a hard hat required?", options: ["Always on site", "Only near cranes"], correctIndex: 0 },
    ],
  });
  await publishVersion(db, admin.id, version.id, { requiresReinduction: true });

  let n = 0;
  const workers: { id: string; name: string; employer: string; trade: string }[] = [];
  for (const sub of SUBS) {
    for (const name of sub.people) {
      n++;
      const u = await user(db, `worker${n}@demo.test`);
      await upsertProfile(db, u.id, {
        name, mobile: `021 555 ${String(1000 + n)}`, trade: sub.trade, defaultEmployer: sub.name,
        emergencyName: "Emergency Contact", emergencyPhone: "022 555 0000",
      });
      await setKioskPin(db, u.id, String(1000 + n));
      await linkWorkerToCompany(db, company.id, u.id);
      await acceptConsent(db, u.id, company.id);
      await submitInduction(db, u.id, version.id, { answers: [1, 0], signedName: name });
      // every 4th worker has an expired Working at Heights, every 5th has no Site Safe
      if (n % 5 !== 0) await addCert(db, u.id, { certTypeId: siteSafe.id, expiresOn: "2028-06-30", number: `SS${n}` });
      await addCert(db, u.id, { certTypeId: heights.id, expiresOn: n % 4 === 0 ? "2025-01-31" : "2027-03-31" });
      workers.push({ id: u.id, name, employer: sub.name, trade: sub.trade });
    }
  }

  // a week of history: most workers on most days, 07:00-16:00 NZ
  const day = 86400000;
  const today = new Date();
  for (let d = 7; d >= 1; d--) {
    const base = new Date(today.getTime() - d * day);
    base.setUTCHours(19, 0, 0, 0); // ~07:00 NZ
    for (const [i, w] of workers.entries()) {
      if ((i + d) % 5 === 0) continue; // absent
      const site = i % 2 === 0 ? s1 : s2;
      const inAt = new Date(base.getTime() + (i % 4) * 15 * 60000);
      const outAt = new Date(inAt.getTime() + (8 + (i % 3) * 0.5) * 3600000);
      await db.insert(attendances).values({
        userId: w.id, siteId: site.id, companyId: company.id, nameSnapshot: w.name, employerSnapshot: w.employer,
        tradeSnapshot: w.trade, inAt, outAt, methodIn: "qr", methodOut: i % 7 === 0 ? "auto" : "qr", flags: i % 7 === 0 ? ["auto_signed_out"] : [],
      });
    }
  }
  console.log("Seeded. Admin: admin@demo.test, managers: manager1@demo.test / manager2@demo.test, workers: worker1..15@demo.test");
  console.log("In dev the magic link is printed to this server's console; PINs are 1001..1015 for worker1..15.");
  console.log(`Site scan links: /s/${s1.qrToken}  and  /s/${s2.qrToken}`);
  process.exit(0);
}

main();
