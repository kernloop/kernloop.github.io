# kernloop.github.io

Source of the [kernloop](https://github.com/kernloop/kernloop) project website,
served via GitHub Pages at <https://kernloop.github.io/>.

It is a dependency-free static site — a single `index.html` plus `style.css`,
no build step, no framework, no external network requests.

## Claims-honest by construction

kernloop's thesis is that *documentation cannot lie about behavior*. This site
holds itself to the same rule: every capability statement on the page carries a
visible `[CLM-xxxx]` chip linking to the claim that backs it, or it is omitted.

The repo's CI does more than spell-check those chips — it **resolves** every
referenced claim against the live kernloop registry
([kernloop/kernloop](https://github.com/kernloop/kernloop)). A dangling,
renamed, or invented claim id fails the build. The Install section's
build-provenance assertion is held to the same standard: CI resolves the live npm
attestation for every published `@kernloop/*` package and fails if any one lacks a
SLSA provenance signature. CI also runs HTML validation and link checking, so a
broken link or malformed markup fails too.

- CI workflow: `.github/workflows/ci.yml`
- Claims resolver: `scripts/check-claims.mjs`
- Provenance resolver: `scripts/check-provenance.mjs`

## Local development

There is no build. Open `index.html` directly in a browser to preview the site.

Run the claims check the same way CI does:

```sh
node scripts/check-claims.mjs
```

## About kernloop

kernloop is an autonomic control plane for AI coding agents — a kernel, frozen
contracts, governed faculties, and one canonical loop. It governs the agents
that write code; it does not write code itself.

The main project lives at <https://github.com/kernloop/kernloop>.

## License

MIT — see [`LICENSE`](./LICENSE).
