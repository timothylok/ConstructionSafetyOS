import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Private file storage for certificate and task photos. Uses a private Vercel Blob store when one is
 * connected (BLOB_READ_WRITE_TOKEN, or BLOB_STORE_ID with OIDC on Vercel), otherwise local disk
 * (`.data/uploads`) for development. Keys are random and files are only served through an authorised route.
 */
const DIR = path.join(process.cwd(), ".data", "uploads");
const blobConfigured = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const blobPath = (key: string) => `uploads/${key}`;

export const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // stay under Vercel's 4.5 MB request limit

export function validateUpload(file: { type: string; size: number }): string | null {
  if (!ALLOWED_TYPES[file.type]) return "Upload a JPG, PNG, WebP or PDF";
  if (file.size > MAX_UPLOAD_BYTES) return "File is too large (max 4 MB)";
  if (file.size === 0) return "File is empty";
  return null;
}

export async function saveUpload(buffer: Buffer, contentType: string): Promise<string> {
  const ext = ALLOWED_TYPES[contentType];
  if (!ext) throw new Error("Unsupported file type");
  const key = `${randomBytes(16).toString("hex")}.${ext}`;
  if (blobConfigured()) {
    const { put } = await import("@vercel/blob");
    await put(blobPath(key), buffer, { access: "private", contentType, addRandomSuffix: false });
    return key;
  }
  await mkdir(DIR, { recursive: true });
  await writeFile(path.join(DIR, key), buffer);
  return key;
}

const KEY = /^[a-f0-9]{32}\.(jpg|png|webp|pdf)$/;

export async function readUpload(key: string): Promise<{ data: Buffer; contentType: string } | null> {
  if (!KEY.test(key)) return null; // blocks path traversal
  const ext = key.split(".")[1];
  const contentType = Object.entries(ALLOWED_TYPES).find(([, e]) => e === ext)![0];
  if (blobConfigured()) {
    const { get } = await import("@vercel/blob");
    const result = await get(blobPath(key), { access: "private" });
    if (!result || result.statusCode !== 200) return null;
    return { data: Buffer.from(await new Response(result.stream).arrayBuffer()), contentType };
  }
  try {
    return { data: await readFile(path.join(DIR, key)), contentType };
  } catch {
    return null;
  }
}
