import { randomUUID } from "node:crypto";
import type { Db } from "../db";
import { db } from "../db";
import type { Ctx } from "../context";
import { auditOutsideTx } from "../audit";
import { DomainError, forbidden, invalid } from "../errors";
import { holdsRole } from "./access";
import { performTaskAction } from "./workflow";
import type { Stage } from "./stages";

/** Approval stages a Unit Head or Divisional Head may approve in bulk, by the role that holds them. */
export const BULK_APPROVAL_STAGES: Record<string, Stage> = {
  UNIT_HEAD: "UNIT_HEAD_REVIEW",
  DIVISIONAL_HEAD: "DIVISIONAL_HEAD_REVIEW",
};
export const BULK_APPROVAL_LIMIT = 100;
export const BULK_APPROVAL_REASON = "Bulk approval from the action queue";

export interface BulkCandidate {
  task_id: string;
  application_id: string;
  ref: string;
  customer_name: string | null;
  requested_amount_kobo: string | null;
  stage: Stage;
  assignee_role: string;
  assigned_at: Date;
  lock_version: number;
}

/** Open Unit Head / Divisional Head approvals in the officer's queue, while they still hold that role. */
export async function bulkApprovalCandidates(q: Db, staffId: string): Promise<BulkCandidate[]> {
  return (
    await q.query<BulkCandidate>(
      `SELECT t.id AS task_id, t.application_id, a.ref, a.customer_name, a.requested_amount_kobo, t.stage, t.assignee_role, t.assigned_at, a.lock_version
         FROM tasks t
         JOIN applications a ON a.id = t.application_id
         JOIN role_assignments ra ON ra.staff_id = t.assignee_id AND ra.role = t.assignee_role AND ra.active
        WHERE t.status = 'OPEN' AND t.assignee_id = $1
          AND ((t.assignee_role = 'UNIT_HEAD' AND t.stage = 'UNIT_HEAD_REVIEW') OR (t.assignee_role = 'DIVISIONAL_HEAD' AND t.stage = 'DIVISIONAL_HEAD_REVIEW'))
        ORDER BY t.assigned_at ASC, t.id ASC
        LIMIT ${BULK_APPROVAL_LIMIT}`,
      [staffId],
    )
  ).rows;
}

export interface BulkItem {
  taskId: string;
  /** The request's lock version when the queue was shown: anything changed since is skipped, not approved. */
  lockVersion: number;
}
export interface BulkResult {
  approved: { taskId: string; ref: string }[];
  skipped: { taskId: string; ref: string | null; reason: string }[];
}

/**
 * Approve several Unit Head / Divisional Head tasks at once. Each one goes through the normal
 * approval (same checks, decision record, audit, next assignment and email) with the reason
 * "Bulk approval from the action queue"; one that fails is reported and the rest carry on.
 */
export async function bulkApprove(ctx: Ctx, items: BulkItem[], opts: { attested: boolean }): Promise<BulkResult> {
  const actor = ctx.actor;
  if (!actor) throw forbidden();
  const roles = [];
  for (const r of Object.keys(BULK_APPROVAL_STAGES)) if (await holdsRole(db, actor.staffId, r)) roles.push(r);
  if (!roles.length) throw forbidden("Bulk approval is available to the Unit Head and the Divisional Head only.");
  if (!opts.attested) throw invalid("Confirm that you have reviewed the requests you are approving.", { attested: "Tick to confirm." });
  const unique = [...new Map(items.map((i) => [i.taskId, i])).values()];
  if (!unique.length) throw invalid("Select at least one request to approve.");
  if (unique.length > BULK_APPROVAL_LIMIT) throw invalid(`Approve at most ${BULK_APPROVAL_LIMIT} requests at a time.`);

  const eligible = new Map((await bulkApprovalCandidates(db, actor.staffId)).map((c) => [c.task_id, c]));
  const result: BulkResult = { approved: [], skipped: [] };
  for (const item of unique) {
    const c = eligible.get(item.taskId);
    if (!c) {
      result.skipped.push({ taskId: item.taskId, ref: null, reason: "No longer awaiting your approval." });
      continue;
    }
    try {
      await performTaskAction(
        { ...ctx, actor: { ...actor } },
        { taskId: c.task_id, action: "APPROVE", reason: BULK_APPROVAL_REASON, idempotencyKey: randomUUID(), expectedLockVersion: item.lockVersion },
      );
      result.approved.push({ taskId: c.task_id, ref: c.ref });
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      result.skipped.push({ taskId: c.task_id, ref: c.ref, reason: e.message });
    }
  }
  await auditOutsideTx(ctx, {
    action: "BULK_APPROVAL",
    outcome: result.approved.length || !result.skipped.length ? "SUCCESS" : "FAILURE",
    details: { roles, approvedCount: result.approved.length, skippedCount: result.skipped.length, approved: result.approved.map((a) => a.ref), skipped: result.skipped.map((s) => ({ ref: s.ref, reason: s.reason })) },
  });
  return result;
}
