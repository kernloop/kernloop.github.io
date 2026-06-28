#!/usr/bin/env node
// check-claims.mjs — the load-bearing claims-honesty gate for kernloop.github.io.
//
// A site about "documentation cannot lie about behavior" must not lie about its
// own claims. This script scans every *.html file for [CLM-xxxx] references and
// claims-registry links, then proves each referenced claim RESOLVES in the LIVE
// kernloop registry. A dangling claim fails CI (exit 1).
//
// Zero npm dependencies — Node stdlib only (requires Node 20+ for global fetch).
//
// By default this is TOKENLESS: it reads the public registry over anonymous raw
// URLs (raw.githubusercontent.com), which has ample headroom for the site's
// handful of claims and needs no credentials — this is what CI runs. Setting
// GITHUB_TOKEN is an OPTIONAL local override that switches to the authenticated
// contents API (higher API rate limit), useful only if you run this in a tight
// loop locally. CI passes no token.
//
// Usage:
//   node scripts/check-claims.mjs                    # default: anonymous raw URLs
//   GITHUB_TOKEN=... node scripts/check-claims.mjs   # optional local override: authed API
//
// Exit 0 = every referenced claim resolves; exit 1 = a dangling claim (or a
// network/rate-limit error — we fail LOUDLY, never pass silently).

import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const REPO = "kernloop/kernloop";
const ROOT = process.cwd();
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";

// [CLM-1234] chips AND claims/registry/CLM-1234.yaml links. Zero-padded 4 digits.
// Negative lookahead (?!\d) so a longer id (CLM-00015) is NOT silently truncated to its
// 4-digit prefix and passed against the wrong claim — the gate must check the real id.
const CLM_RE = /CLM-\d{4}(?!\d)/g;

/** Recursively collect every *.html file under dir, skipping VCS/dep dirs. */
async function findHtml(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await findHtml(full)));
    else if (entry.isFile() && entry.name.endsWith(".html")) out.push(full);
  }
  return out;
}

/** Extract distinct CLM ids referenced across all HTML files. */
async function collectClaimIds(files) {
  const ids = new Set();
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const m of text.matchAll(CLM_RE)) ids.add(m[0]);
  }
  return [...ids].sort();
}

/**
 * Resolve a single CLM id against the live registry. Returns true on HTTP 200.
 * Default path is the anonymous raw URL; an optional GITHUB_TOKEN switches to
 * the authenticated contents API for a higher API rate limit.
 * Throws on rate-limit / network failure so the caller can fail loudly.
 */
async function resolveClaim(id) {
  const url = TOKEN
    ? `https://api.github.com/repos/${REPO}/contents/claims/registry/${id}.yaml`
    : `https://raw.githubusercontent.com/${REPO}/main/claims/registry/${id}.yaml`;
  const headers = { "user-agent": "kernloop-site-claims-check" };
  if (TOKEN) {
    headers.authorization = `Bearer ${TOKEN}`;
    headers.accept = "application/vnd.github+json";
    headers["x-github-api-version"] = "2022-11-28";
  }

  let res;
  try {
    res = await fetch(url, { headers });
  } catch (err) {
    throw new Error(`network error checking ${id}: ${err.message}`);
  }

  if (res.status === 200) return true;
  if (res.status === 404) return false;
  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers.get("x-ratelimit-remaining");
    // Coherent in both modes: a token is already in use when TOKEN is set, so
    // only suggest setting one when running the default (tokenless) path.
    const hint = TOKEN
      ? "Authenticated request was throttled; retry shortly."
      : "Set GITHUB_TOKEN to use the authenticated API and raise the limit.";
    throw new Error(
      `rate-limited checking ${id} (HTTP ${res.status}, remaining=${remaining}). ${hint}`,
    );
  }
  throw new Error(`unexpected HTTP ${res.status} checking ${id} at ${url}`);
}

async function main() {
  const files = await findHtml(ROOT);
  if (files.length === 0) {
    console.error("ERROR: no *.html files found — nothing to verify.");
    process.exit(1);
  }
  console.log(`Scanned ${files.length} HTML file(s):`);
  for (const f of files) console.log(`  - ${relative(ROOT, f)}`);

  const ids = await collectClaimIds(files);
  if (ids.length === 0) {
    console.error("ERROR: no [CLM-xxxx] references found in any HTML file.");
    process.exit(1);
  }
  console.log(`\nVerifying ${ids.length} distinct claim id(s) against ${REPO}` +
    (TOKEN ? " (authenticated)" : " (anonymous raw URLs)") + ":\n");

  const missing = [];
  for (const id of ids) {
    // resolveClaim throws on network/rate-limit — let it propagate to fail loudly.
    const ok = await resolveClaim(id);
    console.log(`  ${id}  ${ok ? "OK" : "MISSING"}`);
    if (!ok) missing.push(id);
  }

  if (missing.length > 0) {
    console.error(
      `\nFAIL: ${missing.length} claim(s) do not resolve in the live registry: ` +
        missing.join(", ") +
        "\nThe site references a claim that does not exist — documentation must not lie.",
    );
    process.exit(1);
  }

  console.log(`\nPASS: all ${ids.length} referenced claims resolve in the live registry.`);
}

main().catch((err) => {
  console.error(`\nFAIL (fatal): ${err.message}`);
  process.exit(1);
});
