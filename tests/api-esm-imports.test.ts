import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardrail for Vercel Node ESM: relative imports in the /api graph must carry
 * an explicit .js extension (TypeScript maps them back to .ts sources).
 */
const ROOT = path.resolve(import.meta.dirname, "..");

const GRAPH_FILES = [
  "api/action.ts",
  "api/notify.ts",
  "api/register.ts",
  "api/registerLogic.ts",
  "api/admin/invite.ts",
  "api/admin/inviteLogic.ts",
  "api/admin/registrations.ts",
  "api/admin/registrationLogic.ts",
  "api/admin/remove-user.ts",
  "api/admin/removeUserLogic.ts",
  "api/admin/update-user.ts",
  "api/admin/updateUserLogic.ts",
  "api/cron/reminders.ts",
  "api/cron/remindersLogic.ts",
  "api/notifyLogic.ts",
  "api/_adminAuth.ts",
  "api/_env.ts",
  "api/_sendgrid.ts",
  "api/_supabaseAdmin.ts",
  "src/lib/auditOrder.ts",
  "src/lib/emailActions.ts",
  "src/lib/emailTemplates.ts",
  "src/lib/types.ts",
  "src/lib/uploadLimits.ts",
  "src/lib/reminders.ts",
  "src/lib/actionLinkStatus.ts",
  "src/lib/notifyClient.ts",
  "src/lib/notifyRecipients.ts",
];

const RELATIVE_IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[^"'()]+from\s+)?['"](\.\.?\/[^'"]+)['"]/g;

async function listApiTsFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listApiTsFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(full);
    }
  }
  return files;
}

describe("api ESM relative imports", () => {
  it("lists every api/*.ts file in the checked graph", async () => {
    const onDisk = (await listApiTsFiles(path.join(ROOT, "api"))).map((f) =>
      path.relative(ROOT, f).split(path.sep).join("/"),
    );
    for (const file of onDisk) {
      expect(GRAPH_FILES, `add ${file} to GRAPH_FILES / smoke script`).toContain(file);
    }
  });

  it("requires explicit .js extensions on relative imports", async () => {
    const offenders: string[] = [];
    for (const rel of GRAPH_FILES) {
      const source = await readFile(path.join(ROOT, rel), "utf8");
      for (const match of source.matchAll(RELATIVE_IMPORT_RE)) {
        const spec = match[1];
        if (!/\.[cm]?[jt]sx?$/.test(spec)) {
          offenders.push(`${rel}: ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
