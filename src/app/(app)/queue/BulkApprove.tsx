"use client";
import { useMemo, useState } from "react";
import { CheckCheck } from "lucide-react";
import { ActionForm, FormMessages, SubmitButton } from "@/components/forms";
import { bulkApproveAction } from "./actions";

export interface BulkRow {
  taskId: string;
  applicationId: string;
  lockVersion: number;
  ref: string;
  customer: string;
  amountKobo: number;
  amountLabel: string;
  stageLabel: string;
  waiting: string;
}
interface Result {
  approved: { taskId: string; ref: string }[];
  skipped: { taskId: string; ref: string | null; reason: string }[];
}

const naira = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function BulkApprove({
  rows,
  roleLabel,
}: {
  rows: BulkRow[];
  roleLabel: string;
}) {
  // Everything is selected unless unticked; rows that arrive after a refresh start selected.
  const [unticked, setUnticked] = useState<Set<string>>(() => new Set());
  const selected = useMemo(
    () =>
      new Set(rows.filter((r) => !unticked.has(r.taskId)).map((r) => r.taskId)),
    [rows, unticked],
  );
  const total = useMemo(
    () =>
      rows
        .filter((r) => selected.has(r.taskId))
        .reduce((s, r) => s + r.amountKobo, 0),
    [rows, selected],
  );
  const all = selected.size === rows.length;
  const toggle = (id: string) =>
    setUnticked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <section className="card" aria-labelledby="bulk-h">
      <div className="card-head">
        <h2 id="bulk-h">
          <CheckCheck className="icon" aria-hidden="true" /> Bulk approval ·{" "}
          {rows.length} awaiting your approval as {roleLabel}
        </h2>
      </div>
      <ActionForm action={bulkApproveAction} showMessages={false}>
        {(state) => {
          const r = state.data as Result | undefined;
          return (
            <>
              <FormMessages state={state} />
              {r && r.skipped.length > 0 && (
                <ul className="small" aria-label="Not approved">
                  {r.skipped.map((s) => (
                    <li key={s.taskId}>
                      <span className="mono">{s.ref ?? "Request"}</span>:{" "}
                      {s.reason}
                    </li>
                  ))}
                </ul>
              )}
              {rows.length === 0 ? (
                <p className="small muted">
                  Nothing is waiting for your approval. New approvals appear
                  here, and you are emailed a link to each.
                </p>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="data responsive">
                      <caption className="sr-only">
                        Requests you can approve in bulk
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col" style={{ width: 44 }}>
                            <input
                              type="checkbox"
                              aria-label="Select all"
                              checked={all}
                              onChange={() =>
                                setUnticked(
                                  all
                                    ? new Set(rows.map((x) => x.taskId))
                                    : new Set(),
                                )
                              }
                            />
                          </th>
                          <th scope="col">Request ID</th>
                          <th scope="col">Customer</th>
                          <th scope="col">Requested amount</th>
                          <th scope="col">Stage</th>
                          <th scope="col">Waiting</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((x) => (
                          <tr key={x.taskId}>
                            <td>
                              <input
                                type="checkbox"
                                name="item"
                                value={`${x.taskId}:${x.lockVersion}`}
                                checked={selected.has(x.taskId)}
                                onChange={() => toggle(x.taskId)}
                                aria-label={`Approve ${x.ref}`}
                              />
                            </td>
                            <td className="nowrap" data-label="Request ID">
                              <a
                                className="mono"
                                href={`/requests/${x.applicationId}?task=${x.taskId}`}
                              >
                                {x.ref}
                              </a>
                            </td>
                            <td data-label="Customer">{x.customer}</td>
                            <td className="num" data-label="Requested amount">
                              {x.amountLabel}
                            </td>
                            <td data-label="Stage">{x.stageLabel}</td>
                            <td className="small nowrap" data-label="Waiting">
                              {x.waiting}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <label className="check">
                    <input type="checkbox" name="attested" required />
                    <span>
                      I have reviewed the {selected.size} selected request
                      {selected.size === 1 ? "" : "s"} (total {naira(total)})
                      and approve each of them. Each approval is recorded
                      against my name as a bulk approval.
                    </span>
                  </label>
                  <div className="row">
                    <SubmitButton disabled={selected.size === 0}>
                      <CheckCheck className="icon" aria-hidden="true" /> Approve{" "}
                      {selected.size} selected
                    </SubmitButton>
                    <span className="small muted">
                      Requests that changed since this page loaded are skipped,
                      not approved. To return or reject one, open it.
                    </span>
                  </div>
                </>
              )}
            </>
          );
        }}
      </ActionForm>
    </section>
  );
}
