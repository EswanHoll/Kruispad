#!/usr/bin/env node
/**
 * Reproduce Vercel Node ESM resolution for /api/* handlers.
 *
 * Vercel keeps relative import specifiers as written when compiling TypeScript.
 * With package.json "type":"module", extensionless relative imports throw
 * ERR_MODULE_NOT_FOUND at runtime (FUNCTION_INVOCATION_FAILED).
 *
 * This smoke test:
 * 1) Statically rejects extensionless relative imports in the api graph
 * 2) Transpiles api/ + transitive local modules with esbuild WITHOUT bundling
 * 3) Dynamically imports each handler under native Node ESM
 * 4) Invokes handlers and asserts non-500 auth/validation responses
 */
import * as esbuild from "esbuild";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, ".tmp", "api-esm-smoke");

/** Local modules that Vercel ships under /var/task for the api graph. */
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

/** Clear Supabase env so handler status codes are deterministic in CI and locally. */
const SUPABASE_ENV_KEYS = [
  "SUPABASE_URL__KRUISPAD",
  "SUPABASE_URL__SHARED",
  "SUPABASE_URL",
  "VITE_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY__KRUISPAD",
  "SUPABASE_SERVICE_ROLE_KEY__SHARED",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_ANON_KEY__KRUISPAD",
  "SUPABASE_ANON_KEY__SHARED",
  "SUPABASE_ANON_KEY",
  "VITE_SUPABASE_ANON_KEY",
];

const HANDLER_SMOKES = [
  {
    entry: "api/action.js",
    cases: [
      // createAdminClient() runs first → 503 when env is scrubbed (module still loaded).
      { method: "GET", query: {}, expectStatuses: [503] },
      { method: "PUT", expectStatuses: [503] },
    ],
  },
  {
    entry: "api/notify.js",
    cases: [
      { method: "GET", expectStatuses: [405] },
      { method: "POST", body: {}, expectStatuses: [401] },
    ],
  },
  {
    entry: "api/admin/invite.js",
    cases: [
      { method: "GET", expectStatuses: [405] },
      { method: "POST", body: {}, expectStatuses: [401] },
    ],
  },
  {
    entry: "api/register.js",
    cases: [
      { method: "GET", expectStatuses: [405] },
      // Scrubbed Supabase env → createAdminClient fails after body validation.
      { method: "POST", body: {}, expectStatuses: [400] },
      {
        method: "POST",
        body: { email: "person@example.com", fullName: "Person" },
        expectStatuses: [503],
      },
    ],
  },
  {
    entry: "api/admin/registrations.js",
    cases: [
      { method: "GET", expectStatuses: [405] },
      { method: "POST", body: {}, expectStatuses: [401] },
    ],
  },
  {
    entry: "api/admin/remove-user.js",
    cases: [
      { method: "GET", expectStatuses: [405] },
      { method: "POST", body: {}, expectStatuses: [401] },
    ],
  },
  {
    entry: "api/admin/update-user.js",
    cases: [
      { method: "GET", expectStatuses: [405] },
      { method: "POST", body: {}, expectStatuses: [401] },
    ],
  },
  {
    entry: "api/cron/reminders.js",
    cases: [
      { method: "PUT", expectStatuses: [405] },
      // No CRON_SECRET → 503; with wrong bearer would be 401 (assert before supabase).
      { method: "GET", expectStatuses: [503, 401] },
      { method: "POST", body: {}, expectStatuses: [503, 401] },
    ],
  },
];

const RELATIVE_IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[^"'()]+from\s+)?['"](\.\.?\/[^'"]+)['"]/g;

function fail(message) {
  console.error(`api-esm smoke FAILED: ${message}`);
  process.exitCode = 1;
}

async function assertExplicitRelativeExtensions() {
  const offenders = [];
  for (const rel of GRAPH_FILES) {
    const source = await readFile(path.join(root, rel), "utf8");
    for (const match of source.matchAll(RELATIVE_IMPORT_RE)) {
      const spec = match[1];
      if (!/\.[cm]?[jt]sx?$/.test(spec)) {
        offenders.push(`${rel}: ${spec}`);
      }
    }
  }
  if (offenders.length) {
    fail(
      `extensionless relative imports in api graph (Node ESM needs .js):\n  - ${offenders.join("\n  - ")}`,
    );
    return false;
  }
  return true;
}

function mockReq({ method, query = {}, body, headers = {} }) {
  return { method, query, body, headers };
}

function mockRes() {
  /** @type {{ statusCode: number, body: unknown, status: Function, json: Function }} */
  const res = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

async function transpileGraph() {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  await esbuild.build({
    absWorkingDir: root,
    entryPoints: GRAPH_FILES,
    outdir: outDir,
    outbase: root,
    format: "esm",
    platform: "node",
    target: "node22",
    // Do not bundle — preserve relative import paths exactly as Vercel does.
    bundle: false,
    logLevel: "silent",
  });
}

async function importHandler(relJs) {
  const filePath = path.join(outDir, relJs);
  try {
    return await import(pathToFileURL(filePath).href);
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
    const message = err instanceof Error ? err.message : String(err);
    if (code === "ERR_MODULE_NOT_FOUND" || /Cannot find module/i.test(message)) {
      fail(`ERR_MODULE_NOT_FOUND importing ${relJs}: ${message}`);
      return null;
    }
    fail(`import crashed for ${relJs}: ${message}`);
    return null;
  }
}

function scrubSupabaseEnv() {
  const saved = new Map();
  for (const key of SUPABASE_ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

async function runHandlerCases() {
  const restoreEnv = scrubSupabaseEnv();
  try {
    for (const smoke of HANDLER_SMOKES) {
      const mod = await importHandler(smoke.entry);
      if (!mod) return;
      const handler = mod.default;
      if (typeof handler !== "function") {
        fail(`${smoke.entry} has no default export handler`);
        return;
      }

      for (const testCase of smoke.cases) {
        const req = mockReq(testCase);
        const res = mockRes();
        try {
          await handler(req, res);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (/ERR_MODULE_NOT_FOUND|Cannot find module/i.test(message)) {
            fail(`${smoke.entry} ${testCase.method}: module resolution error: ${message}`);
            return;
          }
          fail(`${smoke.entry} ${testCase.method}: handler threw: ${message}`);
          return;
        }

        const bodyText = JSON.stringify(res.body ?? null);
        if (/ERR_MODULE_NOT_FOUND|Cannot find module/i.test(bodyText)) {
          fail(`${smoke.entry} ${testCase.method}: response body indicates module resolution failure: ${bodyText}`);
          return;
        }
        if (!testCase.expectStatuses.includes(res.statusCode)) {
          fail(
            `${smoke.entry} ${testCase.method}: got ${res.statusCode} (body=${bodyText}), expected one of ${testCase.expectStatuses.join(",")}`,
          );
          return;
        }
        console.log(`ok ${smoke.entry} ${testCase.method} → ${res.statusCode}`);
      }
    }
  } finally {
    restoreEnv();
  }
}

async function main() {
  const staticOk = await assertExplicitRelativeExtensions();
  if (!staticOk) return;

  await transpileGraph();
  await runHandlerCases();

  if (process.exitCode && process.exitCode !== 0) return;
  console.log("api-esm smoke passed");
}

main().catch((err) => {
  fail(err instanceof Error ? err.stack ?? err.message : String(err));
});
