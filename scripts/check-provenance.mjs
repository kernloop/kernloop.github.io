#!/usr/bin/env node
// check-provenance.mjs — the build-provenance self-enforcement gate for kernloop.github.io.
//
// The Install section asserts that the @kernloop/* npm packages are published
// WITH BUILD PROVENANCE (npm OIDC trusted publishing / SLSA, signed on GitHub
// Actions). A site about "documentation cannot lie about behavior" must not lie
// about that either. This script discovers the published @kernloop/* set from the
// CLI's own dependency closure (no hardcoded count), resolves each package's
// LATEST version, and proves the npm registry serves a real SLSA *provenance*
// attestation for every one. Drop the attestation (or un-sign a release) and this
// fails CI (exit 1) — the claim stands only while it is verifiably true for ALL
// the packages the site says carry it.
//
// Zero npm dependencies — Node stdlib only (requires Node 20+ for global fetch).
//
// TOKENLESS by default: the npm public registry and its attestation endpoint are
// anonymous, so no NPM_TOKEN / GITHUB_TOKEN is needed — this is what CI runs.
//
// Usage:
//   node scripts/check-provenance.mjs
//
// Exit 0 = every published @kernloop/* package's latest has a resolvable SLSA
// provenance attestation; exit 1 = any one is missing/empty, OR any
// network/rate-limit/non-200 error — we fail LOUDLY, never pass silently (a
// throttled registry must not be mistaken for "provenance present").

const REGISTRY = "https://registry.npmjs.org";
const ROOT_PKG = "@kernloop/cli"; // the umbrella: depends on every sibling, so it discovers the set
const UA = "kernloop-site-provenance-check";

// A *build provenance* attestation is the SLSA provenance predicate. npm also
// serves its own publish-attestation predicate (.../publish/vN), which is a
// signature but NOT the build-provenance statement the site asserts — so the
// load-bearing assertion requires the SLSA provenance predicate specifically.
const PROVENANCE_RE = /slsa|provenance/i;

/** Fetch a URL as JSON, failing loudly on network / rate-limit / non-200. */
async function fetchJson(url, what) {
  let res;
  try {
    res = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" } });
  } catch (err) {
    throw new Error(`network error fetching ${what}: ${err.message}`);
  }
  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers.get("x-ratelimit-remaining");
    throw new Error(
      `rate-limited fetching ${what} (HTTP ${res.status}, remaining=${remaining}). ` +
        "Retry shortly — a throttled registry must NOT be read as 'provenance present'.",
    );
  }
  if (res.status !== 200) {
    throw new Error(`unexpected HTTP ${res.status} fetching ${what} at ${url}`);
  }
  try {
    return await res.json();
  } catch (err) {
    throw new Error(`invalid JSON for ${what}: ${err.message}`);
  }
}

/** Resolve a package's dist-tags.latest, failing loudly if absent. */
async function resolveLatest(pkg) {
  const meta = await fetchJson(`${REGISTRY}/${encodeURIComponent(pkg)}`, `${pkg} packument`);
  const latest = meta?.["dist-tags"]?.latest;
  if (!latest || typeof latest !== "string") {
    throw new Error(`${pkg} has no dist-tags.latest — cannot resolve a version to check.`);
  }
  return { latest, meta };
}

/** Prove `pkg@version` carries a SLSA provenance attestation, or throw. */
async function assertProvenance(pkg, version) {
  const attUrl = `${REGISTRY}/-/npm/v1/attestations/${encodeURIComponent(`${pkg}@${version}`)}`;
  const body = await fetchJson(attUrl, `attestations for ${pkg}@${version}`);
  const attestations = Array.isArray(body?.attestations) ? body.attestations : [];
  if (attestations.length === 0) {
    throw new Error(
      `no attestations for ${pkg}@${version} — the Install section claims build provenance, ` +
        "but the registry serves none. Documentation must not lie.",
    );
  }
  const provenance = attestations.find(
    (a) => typeof a?.predicateType === "string" && PROVENANCE_RE.test(a.predicateType),
  );
  if (!provenance) {
    const seen = attestations.map((a) => a?.predicateType ?? "(no predicateType)").join(", ");
    throw new Error(
      `${pkg}@${version} has attestations but NO SLSA provenance predicate. ` +
        `Saw: [${seen}]. The build-provenance assertion is unverified.`,
    );
  }
  return provenance.predicateType;
}

async function main() {
  // 1. Discover the published @kernloop/* set from the CLI's dependency closure —
  //    no hardcoded count, so a 16th package (a cli dependency) is checked too.
  const { latest: cliLatest, meta } = await resolveLatest(ROOT_PKG);
  const deps = meta?.versions?.[cliLatest]?.dependencies ?? {};
  const packages = [
    ROOT_PKG,
    ...Object.keys(deps).filter((d) => d.startsWith("@kernloop/")),
  ].sort();
  console.log(
    `Discovered ${packages.length} published @kernloop/* package(s) via ${ROOT_PKG}@${cliLatest}:`,
  );

  // 2. Every one must carry a SLSA provenance attestation at its latest version.
  const missing = [];
  for (const pkg of packages) {
    try {
      const { latest } = await resolveLatest(pkg);
      const predicate = await assertProvenance(pkg, latest);
      console.log(`  ${pkg}@${latest}  OK  (${predicate})`);
    } catch (err) {
      console.log(`  ${pkg}  FAIL  (${err.message})`);
      missing.push(pkg);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `${missing.length}/${packages.length} package(s) lack a verifiable SLSA provenance ` +
        `attestation: ${missing.join(", ")}. The Install section's provenance claim does not hold.`,
    );
  }

  console.log(
    `\nPASS: all ${packages.length} published @kernloop/* packages carry a resolvable SLSA ` +
      "build-provenance attestation — the site's Install claim holds.",
  );
}

main().catch((err) => {
  console.error(`\nFAIL (fatal): ${err.message}`);
  process.exit(1);
});
