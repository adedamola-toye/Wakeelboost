import { requireSuperAdmin } from "../guard";
import { config } from "@/server/config";
import { mirrorStatus } from "@/server/storage/mirror";
import { formatLagos } from "@/server/time";
import { PageHeader } from "@/components/PageHeader";
import { MirrorSyncButton } from "../AdminForms";

export const metadata = { title: "Document copies" };

const LABEL: Record<string, string> = { s3: "S3 bucket", sharepoint: "SharePoint", local: "local files (development)", none: "none" };

export default async function StoragePage() {
  await requireSuperAdmin();
  const s = await mirrorStatus();
  const missing = s.target === "sharepoint" ? config.sharepointMissing : [];
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Document copies"
        intro={`Documents are kept in the ${LABEL[config.storageDriver]}${s.target !== "none" ? ` with a second copy in ${LABEL[s.target]}` : ""}. The app reads the main store; the copy is written after each upload and retried if it fails.`}
      />
      {s.target === "none" ? (
        <div className="card">
          <p>No second copy is configured. Set <span className="mono">STORAGE_MIRROR=sharepoint</span> and the SharePoint settings to keep a copy of every document in SharePoint.</p>
        </div>
      ) : !s.active ? (
        <div className="alert alert-error" role="alert">
          <span>
            <strong>Documents are not being copied. </strong>
            {missing.length ? `Missing settings: ${missing.join(", ")}.` : `STORAGE_MIRROR is the same as the main store (${config.storageDriver}).`}
          </span>
        </div>
      ) : (
        <>
          <div className="metric-grid" aria-label="Copy status">
            <div className="metric"><div className="k">Documents</div><div className="v">{s.total}</div></div>
            <div className="metric"><div className="k">Copied</div><div className="v">{s.copied}</div></div>
            <div className="metric"><div className="k">Waiting</div><div className="v">{s.waiting}</div></div>
            <div className="metric"><div className="k">Failing</div><div className="v">{s.failing}</div></div>
          </div>
          <div className="card">
            <div className="card-head">
              <h2>Status</h2>
              <MirrorSyncButton />
            </div>
            <p className="small muted">
              Last copy: {s.lastCopiedAt ? formatLagos(s.lastCopiedAt) : "never"}. &ldquo;Copy now&rdquo; copies up to 50 waiting or failed documents; run <span className="mono">npm run storage:mirror</span> to copy everything (for example the documents that existed before the copy was turned on).
            </p>
            {s.errors.length > 0 && (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>Document</th><th>Attempts</th><th>Error</th></tr></thead>
                  <tbody>
                    {s.errors.map((e) => (
                      <tr key={e.id}>
                        <td className="small mono">{e.storage_key}</td>
                        <td>{e.mirror_attempts}</td>
                        <td className="small">{e.mirror_error}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
