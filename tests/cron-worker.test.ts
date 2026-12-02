import { beforeEach, describe, expect, it } from "vitest";
import { NAIRA } from "@/server/money";
import { cronAuthorized, runScheduledWorker } from "@/server/jobs/cron";
import { createSubmittedCase } from "@/server/demo/scenario";
import { outbox, resetDb } from "./helpers";

beforeEach(async () => {
  await resetDb();
});

describe("scheduled worker run (Vercel Cron)", () => {
  it("is closed until CRON_SECRET is set, and accepts only the exact bearer secret", () => {
    expect(cronAuthorized("Bearer x", "")).toBe("not_configured");
    expect(cronAuthorized("Bearer x", undefined)).toBe("not_configured");
    expect(cronAuthorized(null, "s3cret-value")).toBe("denied");
    expect(cronAuthorized("Bearer wrong-value", "s3cret-value")).toBe("denied");
    expect(cronAuthorized("s3cret-value", "s3cret-value")).toBe("denied");
    expect(cronAuthorized("Bearer s3cret-value", "s3cret-value")).toBe("ok");
  });

  it("sends every queued email, not just one batch", async () => {
    for (let i = 0; i < 3; i++) await createSubmittedCase({ initiator: "RM", amountKobo: NAIRA(1_000_000 + i) });
    const r = await runScheduledWorker(new Date());
    expect(r.outboxDrain.failed).toBe(0);
    expect((await outbox()).filter((m) => m.status === "PENDING")).toHaveLength(0);
  });
});
