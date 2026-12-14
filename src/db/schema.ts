import {
  pgTable, pgEnum, uuid, text, integer, boolean, timestamp, date, jsonb,
  primaryKey, uniqueIndex, index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const memberRole = pgEnum("member_role", ["admin", "site_manager"]);
export const attendanceMethod = pgEnum("attendance_method", ["qr", "kiosk", "manual", "auto"]);
export const evacuationType = pgEnum("evacuation_type", ["fire", "earthquake", "gas", "other"]);
export const musterStatus = pgEnum("muster_status", ["unknown", "accounted", "missing", "off_site"]);
export const musterSource = pgEnum("muster_source", ["manager", "sms", "system"]);

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"), // only used when AUTH_MODE=password
  displayName: text("display_name"), // optional name a manager gave a worker they added
  createdAt: createdAt(),
});

export const magicLinks = pgTable("magic_links", {
  id: id(),
  email: text("email").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  redirectTo: text("redirect_to"),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: createdAt(),
});

export const workerProfiles = pgTable("worker_profiles", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  mobile: text("mobile").notNull(),
  trade: text("trade"),
  defaultEmployer: text("default_employer"),
  emergencyName: text("emergency_name"),
  emergencyPhone: text("emergency_phone"),
  photoKey: text("photo_key"),
  kioskPinHash: text("kiosk_pin_hash"),
  anonymisedAt: ts("anonymised_at"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const companies = pgTable("companies", {
  id: id(),
  name: text("name").notNull(),
  logoKey: text("logo_key"),
  retentionYears: integer("retention_years").notNull().default(7),
  trialEndsAt: ts("trial_ends_at"),
  createdAt: createdAt(),
});

export const companyMemberships = pgTable("company_memberships", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  role: memberRole("role").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("membership_user_company").on(t.userId, t.companyId)]);

export const sites = pgTable("sites", {
  id: id(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  address: text("address"),
  qrToken: text("qr_token").notNull().unique(),
  cutoffTime: text("cutoff_time").notNull().default("18:00"),
  assemblyPoint: text("assembly_point"),
  timezone: text("timezone").notNull().default("Pacific/Auckland"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [index("sites_company").on(t.companyId)]);

export const siteManagers = pgTable("site_managers", {
  siteId: uuid("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.siteId, t.userId] })]);

export const certTypes = pgTable("cert_types", {
  id: id(),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const siteRequiredCerts = pgTable("site_required_certs", {
  siteId: uuid("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  certTypeId: uuid("cert_type_id").notNull().references(() => certTypes.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.siteId, t.certTypeId] })]);

export const workerCerts = pgTable("worker_certs", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  certTypeId: uuid("cert_type_id").notNull().references(() => certTypes.id),
  number: text("number"),
  expiresOn: date("expires_on"),
  blobKey: text("blob_key"),
  createdAt: createdAt(),
}, (t) => [index("worker_certs_user").on(t.userId)]);

export const inductions = pgTable("inductions", {
  id: id(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  siteId: uuid("site_id").references(() => sites.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  createdAt: createdAt(),
});

export const inductionVersions = pgTable("induction_versions", {
  id: id(),
  inductionId: uuid("induction_id").notNull().references(() => inductions.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  passMark: integer("pass_mark").notNull().default(80),
  expiryMonths: integer("expiry_months"),
  declaration: text("declaration").notNull(),
  requiresReinduction: boolean("requires_reinduction").notNull().default(true),
  publishedAt: ts("published_at"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("induction_version_unique").on(t.inductionId, t.version)]);

export const inductionSections = pgTable("induction_sections", {
  id: id(),
  versionId: uuid("version_id").notNull().references(() => inductionVersions.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  mediaUrl: text("media_url"),
});

export const quizQuestions = pgTable("quiz_questions", {
  id: id(),
  versionId: uuid("version_id").notNull().references(() => inductionVersions.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  prompt: text("prompt").notNull(),
  options: jsonb("options").$type<string[]>().notNull(),
  correctIndex: integer("correct_index").notNull(),
});

export const inductionCompletions = pgTable("induction_completions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  versionId: uuid("version_id").notNull().references(() => inductionVersions.id),
  score: integer("score").notNull(),
  attempts: integer("attempts").notNull().default(1),
  signatureKey: text("signature_key"),
  signatureData: text("signature_data"),
  signedName: text("signed_name"),
  signedAt: ts("signed_at").notNull().defaultNow(),
  expiresAt: ts("expires_at"),
  ip: text("ip"),
  userAgent: text("user_agent"),
}, (t) => [index("completions_user_company").on(t.userId, t.companyId)]);

export const companyWorkerLinks = pgTable("company_worker_links", {
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.companyId, t.userId] })]);

export const consentNotices = pgTable("consent_notices", {
  id: id(),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  body: text("body").notNull(),
  publishedAt: ts("published_at").notNull().defaultNow(),
});

export const consents = pgTable("consents", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  noticeId: uuid("notice_id").notNull().references(() => consentNotices.id),
  acceptedAt: ts("accepted_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("consent_unique").on(t.userId, t.companyId, t.noticeId)]);

export const attendances = pgTable("attendances", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id),
  siteId: uuid("site_id").notNull().references(() => sites.id),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  nameSnapshot: text("name_snapshot").notNull(),
  employerSnapshot: text("employer_snapshot"),
  mobileSnapshot: text("mobile_snapshot"),
  tradeSnapshot: text("trade_snapshot"),
  inAt: ts("in_at").notNull().defaultNow(),
  outAt: ts("out_at"),
  methodIn: attendanceMethod("method_in").notNull(),
  methodOut: attendanceMethod("method_out"),
  flags: jsonb("flags").$type<string[]>().notNull().default([]),
  warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
}, (t) => [
  // one open attendance per worker across all sites
  uniqueIndex("attendance_one_open_per_user").on(t.userId).where(sql`${t.outAt} is null`),
  index("attendance_site_in").on(t.siteId, t.inAt),
  index("attendance_company_in").on(t.companyId, t.inAt),
]);

export const evacuations = pgTable("evacuations", {
  id: id(),
  siteId: uuid("site_id").notNull().references(() => sites.id),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  type: evacuationType("type").notNull(),
  isDrill: boolean("is_drill").notNull().default(false),
  assemblyPoint: text("assembly_point"),
  startedBy: uuid("started_by").notNull().references(() => users.id),
  startedAt: ts("started_at").notNull().defaultNow(),
  endedAt: ts("ended_at"),
});

export const evacuationPeople = pgTable("evacuation_people", {
  id: id(),
  evacuationId: uuid("evacuation_id").notNull().references(() => evacuations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id),
  nameSnapshot: text("name_snapshot").notNull(),
  employerSnapshot: text("employer_snapshot"),
  mobileSnapshot: text("mobile_snapshot"),
  status: musterStatus("status").notNull().default("unknown"),
  markedBy: uuid("marked_by").references(() => users.id),
  markedAt: ts("marked_at"),
  source: musterSource("source"),
}, (t) => [uniqueIndex("evac_person_unique").on(t.evacuationId, t.userId)]);

export const smsMessages = pgTable("sms_messages", {
  id: id(),
  evacuationId: uuid("evacuation_id").references(() => evacuations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id),
  toNumber: text("to_number").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull().default("queued"),
  providerId: text("provider_id"),
  createdAt: createdAt(),
});

export const subscriptions = pgTable("subscriptions", {
  companyId: uuid("company_id").primaryKey().references(() => companies.id, { onDelete: "cascade" }),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  plan: text("plan").notNull().default("starter"),
  status: text("status").notNull().default("trialing"),
  currentPeriodEnd: ts("current_period_end"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable("audit_logs", {
  id: id(),
  companyId: uuid("company_id"),
  actorUserId: uuid("actor_user_id"),
  action: text("action").notNull(),
  entity: text("entity"),
  entityId: text("entity_id"),
  meta: jsonb("meta").$type<Record<string, unknown>>(),
  createdAt: createdAt(),
}, (t) => [index("audit_company_created").on(t.companyId, t.createdAt)]);

export const scheduledJobRuns = pgTable("scheduled_job_runs", {
  id: id(),
  job: text("job").notNull(),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  status: text("status").notNull().default("running"),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
});

export const inductionAttempts = pgTable("induction_attempts", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  versionId: uuid("version_id").notNull().references(() => inductionVersions.id, { onDelete: "cascade" }),
  score: integer("score").notNull(),
  passed: boolean("passed").notNull(),
  createdAt: createdAt(),
}, (t) => [index("attempts_user_version").on(t.userId, t.versionId)]);

export const tasks = pgTable("tasks", {
  id: id(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  siteId: uuid("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  workerUserId: uuid("worker_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  createdAt: createdAt(),
  beforePhotoKey: text("before_photo_key"),
  startedAt: ts("started_at"),
  afterPhotoKey: text("after_photo_key"),
  finishedAt: ts("finished_at"),
  managerComment: text("manager_comment"),
  commentedBy: uuid("commented_by"),
  commentedAt: ts("commented_at"),
}, (t) => [index("tasks_worker").on(t.workerUserId), index("tasks_site").on(t.siteId)]);
