import { loadEnv } from "./load-env";
loadEnv();
import { closePool } from "../src/server/db";
import { mirrorStatus, syncMirror } from "../src/server/storage/mirror";

/**
 * Bring the second copy of the documents up to date (STORAGE_DRIVER=s3, STORAGE_MIRROR=sharepoint).
 *
 *   npm run storage:mirror -- --status   # how many documents are copied, waiting or failing
 *   npm run storage:mirror               # copy everything not yet copied (e.g. existing documents)
 *
 * The app and the worker keep the copy up to date on their own; run this once after turning the
 * copy on, and whenever --status shows documents waiting. Safe to stop and re-run.
 */
async function main() {
  const before = await mirrorStatus();
  if (!before.active) {
    throw new Error(`No second copy is configured or its settings are incomplete (STORAGE_MIRROR=${before.target}). Run npm run storage:check-sharepoint.`);
  }
  if (!process.argv.includes("--status")) {
    let total = { copied: 0, removed: 0, failed: 0 };
    for (;;) {
      const r = await syncMirror(new Date(), 50);
      total = { copied: total.copied + r.copied, removed: total.removed + r.removed, failed: total.failed + r.failed };
      console.log(`copied ${total.copied} · removed ${total.removed} · failed ${total.failed}`);
      if (r.copied + r.removed + r.failed === 0) break;
    }
  }
  const s = await mirrorStatus();
  console.log(`\n${s.copied} of ${s.total} documents copied to ${s.target}; ${s.waiting} waiting; ${s.failing} failing. Last copy: ${s.lastCopiedAt?.toISOString() ?? "never"}.`);
  for (const e of s.errors) console.log(`  failing (${e.mirror_attempts} attempts): ${e.storage_key}: ${e.mirror_error}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => closePool());
