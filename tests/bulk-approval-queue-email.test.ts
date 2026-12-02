import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { NAIRA } from "@/server/money";
import { caseLink } from "@/server/notify/templates";
import { BULK_APPROVAL_REASON, bulkApprovalCandidates, bulkApprove } from "@/server/domain/bulk-approval";
import { revokeRole } from "@/server/domain/admin";
import { act, appRow, approveFirstReview, createSubmittedCase, ctxFor, driveToClosed, driveToOffer, openTaskOf } from "@/server/demo/scenario";
import { audits, outbox, resetDb, staffId } from "./helpers";

beforeEach(async () => {
  await resetDb();
});

async function toUnitHead(amount = 1_000_000) {
  const id = await createSubmittedCase({ initiator: "RM", amountKobo: NAIRA(amount) });
  await act(id, "ENDORSE");
  await approveFirstReview(id);
  await act(id, (await appRow(id)).route === 1 ? "APPROVE" : "PROCEED");
  return id;
}
const lock = async (id: string) => (await appRow(id)).lock_version as number;

describe("queue emails", () => {
  it("everyone who receives an item in their queue is emailed a link to it, for every step of a request", async () => {
    const id = await createSubmittedCase({ initiator: "RM", amountKobo: NAIRA(1_000_000) });
    await driveToOffer(id);
    await driveToClosed(id);
    const tasks = (
      await db.query("SELECT t.id, t.stage, s.email FROM tasks t JOIN staff s ON s.id = t.assignee_id WHERE t.application_id = $1", [id])
    ).rows;
    expect(tasks.length).toBeGreaterThan(8);
    const mails = await outbox("ASSIGNMENT");
    for (const t of tasks) {
      const m = mails.find((x) => x.to_addresses.includes(t.email) && x.body_text.includes(caseLink(id, t.id)));
      expect(m, `no queue email with a link for ${t.stage} to ${t.email}`).toBeTruthy();
    }
  });
});

describe("bulk approval (Unit Head and Divisional Head)", () => {
  it("approves every selected request in the queue and moves each to the next approver, who is emailed", async () => {
    const ids = [await toUnitHead(), await toUnitHead(2_000_000), await toUnitHead(3_000_000)];
    const uh = await ctxFor("omoseni.ademowo@altbank.ng");
    const cands = await bulkApprovalCandidates(db, uh.actor!.staffId);
    expect(cands.map((c) => c.application_id).sort()).toEqual([...ids].sort());
    const r = await bulkApprove(uh, await Promise.all(cands.map(async (c) => ({ taskId: c.task_id, lockVersion: await lock(c.application_id) }))), { attested: true });
    expect(r.approved).toHaveLength(3);
    expect(r.skipped).toHaveLength(0);
    for (const id of ids) {
      expect((await appRow(id)).stage).toBe("DIVISIONAL_HEAD_REVIEW");
      const d = (await db.query("SELECT reason FROM decisions WHERE application_id = $1 AND stage = 'UNIT_HEAD_REVIEW' AND action = 'APPROVE'", [id])).rows[0];
      expect(d.reason).toBe(BULK_APPROVAL_REASON);
    }
    expect((await outbox("ASSIGNMENT")).filter((m) => m.to_addresses.includes("div.head@altbank.ng"))).toHaveLength(3);
    expect(await audits("BULK_APPROVAL")).toHaveLength(1);

    // The Divisional Head approves the lot: each goes to the initiator for the offer pack
    const dh = await ctxFor("div.head@altbank.ng");
    const dc = await bulkApprovalCandidates(db, dh.actor!.staffId);
    const r2 = await bulkApprove(dh, await Promise.all(dc.map(async (c) => ({ taskId: c.task_id, lockVersion: await lock(c.application_id) }))), { attested: true });
    expect(r2.approved).toHaveLength(3);
    for (const id of ids) expect((await appRow(id)).stage).toBe("OFFER_PREPARATION");
  });

  it("only selected items are approved; changed or foreign items are skipped, not approved", async () => {
    const [a, b, c] = [await toUnitHead(), await toUnitHead(), await toUnitHead()];
    const uh = await ctxFor("omoseni.ademowo@altbank.ng");
    const t = async (id: string) => (await openTaskOf(id)).id as string;
    const stale = (await lock(b)) - 1; // the request changed after the queue was shown
    const r = await bulkApprove(uh, [{ taskId: await t(a), lockVersion: await lock(a) }, { taskId: await t(b), lockVersion: stale }], { attested: true });
    expect(r.approved.map((x) => x.ref)).toEqual([(await appRow(a)).ref]);
    expect(r.skipped[0].reason).toMatch(/changed since you opened it/);
    expect((await appRow(b)).stage).toBe("UNIT_HEAD_REVIEW");
    expect((await appRow(c)).stage).toBe("UNIT_HEAD_REVIEW"); // not selected

    // Someone else's task (now at the Divisional Head) cannot be approved by the Unit Head
    const r2 = await bulkApprove(uh, [{ taskId: await t(a), lockVersion: await lock(a) }], { attested: true });
    expect(r2.approved).toHaveLength(0);
    expect(r2.skipped[0].reason).toMatch(/No longer awaiting your approval/);
  });

  it("is limited to Unit and Divisional Heads, needs the review confirmation, and stops when the role is removed", async () => {
    const id = await toUnitHead();
    const item = [{ taskId: (await openTaskOf(id)).id, lockVersion: await lock(id) }];
    await expect(bulkApprove(await ctxFor("co1@altbank.ng"), item, { attested: true })).rejects.toThrow(/Unit Head and the Divisional Head only/);
    const uh = await ctxFor("omoseni.ademowo@altbank.ng");
    await expect(bulkApprove(uh, item, { attested: false })).rejects.toThrow(/Confirm that you have reviewed/);
    await expect(bulkApprove(uh, [], { attested: true })).rejects.toThrow(/at least one/);
    await revokeRole(await ctxFor("superadmin@altbank.ng"), { staffId: await staffId("omoseni.ademowo@altbank.ng"), role: "UNIT_HEAD" });
    await expect(bulkApprove(await ctxFor("omoseni.ademowo@altbank.ng"), item, { attested: true })).rejects.toThrow(/only/);
    expect((await appRow(id)).stage).toBe("UNIT_HEAD_REVIEW");
  });
});
