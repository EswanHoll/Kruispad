#!/usr/bin/env node
/**
 * Static ACL check (CT-19):
 * - Walk migrations in order; apply GRANT/REVOKE EXECUTE for kruispad functions.
 * - Fail if any function ends executable by public or anon.
 * - Fail if authenticated EXECUTE set ≠ supabase/tests/authenticated_functions.txt.
 *
 * Fast, no DB required (GitHub Actions check job).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "supabase/migrations");
const whitelistPath = path.join(root, "supabase/tests/authenticated_functions.txt");

function normalizeSig(raw) {
  return raw
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/kruispad\./g, "")
    .replace(/public\./g, "");
}

function loadWhitelist() {
  const text = fs.readFileSync(whitelistPath, "utf8");
  const set = new Set();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    set.add(normalizeSig(trimmed));
  }
  return set;
}

function applyRoles(targetAuth, targetPublicAnon, sig, roles, mode) {
  const r = roles.toLowerCase();
  const touchAuth = /\bauthenticated\b/.test(r);
  const touchPublicAnon = /\bpublic\b/.test(r) || /\banon\b/.test(r);
  if (mode === "grant") {
    if (touchAuth) targetAuth.add(sig);
    if (touchPublicAnon) targetPublicAnon.add(sig);
  } else {
    if (touchAuth) targetAuth.delete(sig);
    if (touchPublicAnon) targetPublicAnon.delete(sig);
  }
}

function main() {
  const whitelist = loadWhitelist();
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const authenticated = new Set();
  const publicOrAnon = new Set();

  // Statement-ordered patterns (approximate; good enough for our migrations).
  const stmtRe =
    /(?:revoke\s+execute\s+on\s+all\s+functions\s+in\s+schema\s+kruispad\s+from\s+([^;]+);)|(?:grant\s+execute\s+on\s+function\s+(?:kruispad\.)?([a-z0-9_]+)\s*\(([^)]*)\)\s+to\s+([^;]+);)|(?:revoke\s+(?:all|execute)\s+on\s+function\s+(?:kruispad\.)?([a-z0-9_]+)\s*\(([^)]*)\)\s+from\s+([^;]+);)|(?:drop\s+function\s+if\s+exists\s+(?:kruispad\.)?([a-z0-9_]+)\s*\(([^)]*)\))/gi;

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    let m;
    stmtRe.lastIndex = 0;
    while ((m = stmtRe.exec(sql)) !== null) {
      if (m[1] !== undefined) {
        // broad revoke all functions
        const roles = m[1].toLowerCase();
        if (/\bauthenticated\b/.test(roles)) authenticated.clear();
        if (/\bpublic\b/.test(roles) || /\banon\b/.test(roles)) publicOrAnon.clear();
        continue;
      }
      if (m[2] !== undefined) {
        // grant execute on function
        const sig = normalizeSig(`${m[2]}(${m[3]})`);
        applyRoles(authenticated, publicOrAnon, sig, m[4], "grant");
        continue;
      }
      if (m[5] !== undefined) {
        // revoke on function
        const sig = normalizeSig(`${m[5]}(${m[6]})`);
        applyRoles(authenticated, publicOrAnon, sig, m[7], "revoke");
        continue;
      }
      if (m[8] !== undefined) {
        const sig = normalizeSig(`${m[8]}(${m[9]})`);
        authenticated.delete(sig);
        publicOrAnon.delete(sig);
      }
    }
  }

  const errors = [];

  if (publicOrAnon.size > 0) {
    errors.push(
      `kruispad functions still granted to public/anon: ${[...publicOrAnon].sort().join(", ")}`,
    );
  }

  for (const sig of authenticated) {
    if (!whitelist.has(sig)) {
      errors.push(`authenticated EXECUTE not on whitelist: ${sig}`);
    }
  }
  for (const sig of whitelist) {
    if (!authenticated.has(sig)) {
      errors.push(`whitelist entry missing authenticated GRANT in migrations: ${sig}`);
    }
  }

  if (errors.length) {
    console.error("ACL check failed:\n" + errors.map((e) => ` - ${e}`).join("\n"));
    console.error("\nEffective authenticated set:\n " + [...authenticated].sort().join("\n "));
    process.exit(1);
  }

  console.log(
    `ACL check OK: ${authenticated.size} authenticated functions match whitelist; none for public/anon.`,
  );
}

main();
