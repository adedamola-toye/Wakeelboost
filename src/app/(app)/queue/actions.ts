"use server";
import { requireUser } from "../../_lib/auth";
import { toActionError, type ActionState } from "../../_lib/action";
import { bulkApprove } from "@/server/domain/bulk-approval";

/** Unit Head / Divisional Head: approve the selected requests in the queue. */
export async function bulkApproveAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const { ctx } = await requireUser();
  const items = fd
    .getAll("item")
    .map(String)
    .map((v) => {
      const [taskId, lv] = v.split(":");
      return { taskId, lockVersion: Number(lv) };
    })
    .filter((i) => /^[0-9a-f-]{36}$/i.test(i.taskId) && Number.isInteger(i.lockVersion));
  try {
    const r = await bulkApprove(ctx, items, { attested: fd.get("attested") === "on" });
    const n = r.approved.length;
    return {
      ok: n > 0,
      error: n === 0 ? "None of the selected requests could be approved." : null,
      message: `${n} request${n === 1 ? "" : "s"} approved and sent to the next step.${r.skipped.length ? ` ${r.skipped.length} not approved (see below).` : ""}`,
      data: r,
      nonce: Date.now(),
    };
  } catch (e) {
    return toActionError(e);
  }
}
