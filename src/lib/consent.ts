import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db";
import { consentNotices, consents } from "@/db/schema";
import { audit, requireCompanyAdmin } from "./access";

export const DEFAULT_NOTICE = [
  "We collect your name, mobile number, employer, trade, emergency contact, certificates and the times you enter and leave this site.",
  "We collect it so the site operator can meet its duties under the Health and Safety at Work Act 2015: knowing who is on site, checking you are inducted and competent, and accounting for everyone in an emergency.",
  "Your site manager and your company's administrators can see this information. Your mobile number is used to text you during an evacuation.",
  "Attendance records are kept for the retention period set by the site operator (7 years by default). You can ask for a copy of your data or to have your account deleted from your profile page. Records the operator must keep by law may be retained in anonymised form.",
  "Data is stored in Australia (Sydney). Placeholder text pending legal review.",
].join("\n\n");

/** The notice that applies to a company: its own latest version, else the shared default (created on demand). */
export async function currentNotice(db: Db, companyId: string) {
  const [own] = await db.select().from(consentNotices).where(eq(consentNotices.companyId, companyId)).orderBy(desc(consentNotices.version)).limit(1);
  if (own) return own;
  const [shared] = await db.select().from(consentNotices).where(isNull(consentNotices.companyId)).orderBy(desc(consentNotices.version)).limit(1);
  if (shared) return shared;
  const [created] = await db.insert(consentNotices).values({ companyId: null, version: 1, body: DEFAULT_NOTICE }).returning();
  return created;
}

export async function publishCompanyNotice(db: Db, userId: string, companyId: string, body: string) {
  await requireCompanyAdmin(db, userId, companyId);
  const [last] = await db.select().from(consentNotices).where(eq(consentNotices.companyId, companyId)).orderBy(desc(consentNotices.version)).limit(1);
  const [row] = await db.insert(consentNotices).values({ companyId, version: (last?.version ?? 0) + 1, body }).returning();
  await audit(db, { companyId, actorUserId: userId, action: "consent.publish", entity: "consent_notice", entityId: row.id });
  return row;
}

export async function hasConsented(db: Db, userId: string, companyId: string) {
  const notice = await currentNotice(db, companyId);
  const [row] = await db.select().from(consents).where(and(eq(consents.userId, userId), eq(consents.companyId, companyId), eq(consents.noticeId, notice.id)));
  return !!row;
}

export async function acceptConsent(db: Db, userId: string, companyId: string) {
  const notice = await currentNotice(db, companyId);
  await db.insert(consents).values({ userId, companyId, noticeId: notice.id }).onConflictDoNothing();
}
