import { db, type Db } from "../db";
import { config } from "../config";
import { sha256Hex } from "../crypto";
import { runAfterResponse } from "../background";
import { createStore, objectStore, type ObjectStore } from "./index";

/**
 * Second copy of every clean document (bank decision, Dec 2026: documents in the S3 bucket and in
 * SharePoint). The main store (STORAGE_DRIVER) stays the one the app reads and writes; this copies
 * each clean document to the mirror (STORAGE_MIRROR) under the same readable path, e.g.
 *   WakeelBoost/documents/WB-2026-001035/SIGNED_OFFER/Signed-Murabaha-offer-letter-v1-3f2a9c1e.pdf
 * and removes the copy when the document is purged or rejected. A failure never blocks the app:
 * the document is retried with backoff and the error is kept on the row.
 */

let override: ObjectStore | null | undefined;
export function setMirrorStoreForTests(s: ObjectStore | null | undefined) {
  override = s;
}

/** The mirror store, or null when no second copy is configured (or its settings are incomplete). */
export function mirrorStore(): ObjectStore | null {
  if (override !== undefined) return override;
  const m = config.storageMirror;
  if (m === "none" || m === config.storageDriver) return null;
  if (m === "sharepoint" && config.sharepointMissing.length) return null;
  return createStore(m);
}

/** Minutes to wait after a failed copy: 1, 2, 4 ... capped at 6 hours. */
export function mirrorBackoffMs(attempts: number) {
  return Math.min(2 ** Math.max(0, attempts - 1), 360) * 60_000;
}

export interface MirrorReport {
  copied: number;
  removed: number;
  failed: number;
}

/**
 * Bring the mirror up to date: copy clean documents whose copy is missing or out of date (moved out
 * of quarantine, re-keyed), and remove copies of purged or rejected documents. Rows are claimed with
 * SKIP LOCKED, so the worker and request hooks can run at the same time. Safe to re-run.
 */
export async function syncMirror(now = new Date(), limit = 25, q: Db = db): Promise<MirrorReport> {
  const out: MirrorReport = { copied: 0, removed: 0, failed: 0 };
  const mirror = mirrorStore();
  if (!mirror) return out;
  const main = objectStore();

  // Claim due rows for 15 minutes so a second runner skips them.
  const due = (
    await q.query<{ id: string; storage_key: string; mime_type: string; sha256: string; mirror_key: string | null; mirror_attempts: number }>(
      `UPDATE documents SET mirror_next_at = $1::timestamptz + interval '15 minutes'
        WHERE id IN (SELECT id FROM documents
                      WHERE scan_status = 'CLEAN' AND purged_at IS NULL
                        AND mirror_key IS DISTINCT FROM storage_key
                        AND (mirror_next_at IS NULL OR mirror_next_at <= $1)
                      ORDER BY uploaded_at LIMIT $2 FOR UPDATE SKIP LOCKED)
        RETURNING id, storage_key, mime_type, sha256, mirror_key, mirror_attempts`,
      [now, limit],
    )
  ).rows;
  for (const d of due) {
    try {
      const data = await main.get(d.storage_key);
      if (sha256Hex(data) !== d.sha256) throw new Error("checksum mismatch in the main store; not copied");
      await mirror.put(d.storage_key, data, d.mime_type);
      if (d.mirror_key && d.mirror_key !== d.storage_key) await mirror.delete(d.mirror_key).catch(() => undefined);
      await q.query("UPDATE documents SET mirror_key = $2, mirrored_at = $3, mirror_attempts = 0, mirror_next_at = NULL, mirror_error = NULL WHERE id = $1", [d.id, d.storage_key, now]);
      out.copied++;
    } catch (e) {
      const attempts = d.mirror_attempts + 1;
      const reason = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      await q.query("UPDATE documents SET mirror_attempts = $2, mirror_next_at = $3, mirror_error = $4 WHERE id = $1", [d.id, attempts, new Date(now.getTime() + mirrorBackoffMs(attempts)), reason]);
      console.error("[mirror] copy failed; will retry", d.id, reason);
      out.failed++;
    }
  }

  // Remove copies of documents that are gone from the main store.
  const gone = (
    await q.query<{ id: string; mirror_key: string }>(
      `SELECT id, mirror_key FROM documents WHERE mirror_key IS NOT NULL AND (purged_at IS NOT NULL OR scan_status = 'REJECTED') LIMIT $1`,
      [limit],
    )
  ).rows;
  for (const d of gone) {
    try {
      await mirror.delete(d.mirror_key);
      await q.query("UPDATE documents SET mirror_key = NULL, mirrored_at = NULL, mirror_error = NULL WHERE id = $1", [d.id]);
      out.removed++;
    } catch (e) {
      await q.query("UPDATE documents SET mirror_error = $2 WHERE id = $1", [d.id, `remove failed: ${(e instanceof Error ? e.message : String(e)).slice(0, 480)}`]);
      out.failed++;
    }
  }
  return out;
}

/** Copy status for the admin page and the sync script. */
export async function mirrorStatus(q: Db = db) {
  const r = (
    await q.query<{ total: string; copied: string; waiting: string; failing: string; last: Date | null }>(
      `SELECT count(*) FILTER (WHERE scan_status = 'CLEAN' AND purged_at IS NULL) AS total,
              count(*) FILTER (WHERE scan_status = 'CLEAN' AND purged_at IS NULL AND mirror_key = storage_key) AS copied,
              count(*) FILTER (WHERE scan_status = 'CLEAN' AND purged_at IS NULL AND mirror_key IS DISTINCT FROM storage_key AND mirror_error IS NULL) AS waiting,
              count(*) FILTER (WHERE mirror_error IS NOT NULL) AS failing,
              max(mirrored_at) AS last
         FROM documents`,
    )
  ).rows[0];
  const errors = (
    await q.query<{ id: string; storage_key: string; mirror_error: string; mirror_attempts: number }>(
      "SELECT id, storage_key, mirror_error, mirror_attempts FROM documents WHERE mirror_error IS NOT NULL ORDER BY mirror_next_at NULLS LAST LIMIT 10",
    )
  ).rows;
  return {
    target: config.storageMirror,
    active: !!mirrorStore(),
    total: Number(r.total),
    copied: Number(r.copied),
    waiting: Number(r.waiting),
    failing: Number(r.failing),
    lastCopiedAt: r.last,
    errors,
  };
}

/** After a document change: copy it straight away (within the request, after the response). */
export function kickMirror() {
  if (!mirrorStore()) return;
  runAfterResponse("mirror", () => syncMirror(), { requestOnly: true });
}
