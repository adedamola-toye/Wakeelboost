import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { NAIRA } from "@/server/money";
import { SharePointStore, setSharePointFetchForTests } from "@/server/storage/sharepoint";
import { objectStore, setObjectStoreForTests } from "@/server/storage";
import { mirrorStatus, mirrorStore, setMirrorStoreForTests, syncMirror } from "@/server/storage/mirror";
import { createSubmittedCase } from "@/server/demo/scenario";
import { config } from "@/server/config";
import { resetDb } from "./helpers";
import { FakeGraph, SHAREPOINT_TEST_ENV } from "./fake-graph";

const saved = { ...process.env };
let graph: FakeGraph;
const inLibrary = (key: string) => [...graph.files.keys()].find((k) => k.endsWith(key));

beforeEach(async () => {
  setObjectStoreForTests(null); // main store: the test default
  setMirrorStoreForTests(undefined);
  await resetDb();
  graph = new FakeGraph();
  setSharePointFetchForTests(graph.fetch as typeof fetch);
  setMirrorStoreForTests(new SharePointStore());
});
afterEach(() => {
  setMirrorStoreForTests(undefined);
  for (const k of [...Object.keys(SHAREPOINT_TEST_ENV), "STORAGE_MIRROR"]) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
afterAll(() => {
  setSharePointFetchForTests(null);
});

async function cleanDocs(appId: string) {
  return (await db.query<{ id: string; storage_key: string }>("SELECT id, storage_key FROM documents WHERE application_id = $1 AND scan_status = 'CLEAN'", [appId])).rows;
}

describe("second copy of documents in SharePoint (main store S3)", () => {
  it("copies every clean document to SharePoint under the same readable path, byte for byte, once", async () => {
    Object.assign(process.env, SHAREPOINT_TEST_ENV);
    const id = await createSubmittedCase({ initiator: "RM", amountKobo: NAIRA(1_000_000) });
    const docs = await cleanDocs(id);
    expect(docs.length).toBeGreaterThan(3);
    const r = await syncMirror(new Date(), 100);
    expect(r).toEqual({ copied: docs.length, removed: 0, failed: 0 });
    for (const d of docs) {
      expect(d.storage_key).toMatch(/^documents\/WB-\d{4}-\d{6}\//);
      const k = inLibrary(d.storage_key);
      expect(k, d.storage_key).toBeTruthy();
      expect(graph.files.get(k!)!.equals(await objectStore().get(d.storage_key))).toBe(true);
    }
    expect(await syncMirror(new Date(), 100)).toEqual({ copied: 0, removed: 0, failed: 0 }); // nothing to redo
    const s = await mirrorStatus();
    expect(s).toMatchObject({ copied: s.total, waiting: 0, failing: 0 });
  });

  it("a SharePoint failure never blocks anything: the error is kept and the copy is retried later", async () => {
    const id = await createSubmittedCase({ initiator: "RM", amountKobo: NAIRA(1_000_000) });
    const docs = await cleanDocs(id);
    graph.failPutsMatching = /BANK_STATEMENT/;
    const now = new Date();
    const r = await syncMirror(now, 100);
    expect(r.failed).toBeGreaterThan(0);
    expect(r.copied).toBe(docs.length - r.failed);
    const failing = (await db.query("SELECT mirror_error, mirror_attempts, mirror_next_at FROM documents WHERE mirror_error IS NOT NULL")).rows;
    expect(failing[0].mirror_attempts).toBe(1);
    expect(new Date(failing[0].mirror_next_at).getTime()).toBeGreaterThan(now.getTime());
    expect((await mirrorStatus()).failing).toBe(r.failed);
    // Not retried before its time; retried after
    graph.failPutsMatching = null;
    expect((await syncMirror(now, 100)).copied).toBe(0);
    expect((await syncMirror(new Date(now.getTime() + 5 * 60_000), 100)).copied).toBe(r.failed);
    expect((await mirrorStatus()).failing).toBe(0);
  });

  it("removes the SharePoint copy when a document is purged at the end of retention", async () => {
    const id = await createSubmittedCase({ initiator: "RM", amountKobo: NAIRA(1_000_000) });
    await syncMirror(new Date(), 100);
    const [d] = await cleanDocs(id);
    expect(inLibrary(d.storage_key)).toBeTruthy();
    await db.query("UPDATE documents SET purged_at = now() WHERE id = $1", [d.id]);
    expect((await syncMirror(new Date(), 100)).removed).toBe(1);
    expect(inLibrary(d.storage_key)).toBeUndefined();
    expect((await db.query("SELECT mirror_key FROM documents WHERE id = $1", [d.id])).rows[0].mirror_key).toBeNull();
  });

  it("is off unless STORAGE_MIRROR is set with complete SharePoint settings, and never stops the app", async () => {
    setMirrorStoreForTests(undefined);
    delete process.env.STORAGE_MIRROR;
    expect(mirrorStore()).toBeNull();
    expect(await syncMirror()).toEqual({ copied: 0, removed: 0, failed: 0 });
    process.env.STORAGE_MIRROR = "sharepoint";
    for (const k of Object.keys(SHAREPOINT_TEST_ENV)) delete process.env[k];
    expect(config.sharepointMissing.length).toBeGreaterThan(0);
    expect(mirrorStore()).toBeNull();
    expect((await mirrorStatus()).active).toBe(false);
    Object.assign(process.env, SHAREPOINT_TEST_ENV);
    expect(mirrorStore()).toBeInstanceOf(SharePointStore);
  });
});
