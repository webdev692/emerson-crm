# CRM dependency security review — Phase II

Review date: December 12, 2026. No direct dependency or paid package was added. Existing Drizzle/Netlify integration versions were preserved.

## Compatible remediation completed

| Transitive package | Before | After  | Existing parent compatibility             |
| ------------------ | ------ | ------ | ----------------------------------------- |
| ws                 | 8.22.0 | 8.23.2 | @netlify/database declares ^8.18.0        |
| fast-uri           | 3.1.8  | 3.1.9  | ajv declares ^3.0.1                       |
| cross-spawn        | 7.0.6  | 7.1.2  | Existing ESLint/Execa 7.x ranges          |
| node-forge         | 1.4.0  | 1.4.4  | listhen declares ^1.4.0                   |
| tar                | 7.5.22 | 7.5.24 | Edge bundler ^7.5.12; node-pre-gyp ^7.4.0 |

Only package keys, registry integrity values and matching dependency snapshots changed: 22 added/22 removed lockfile lines; package.json is unchanged. Registry integrity/engine/dependency metadata was checked. `pnpm install --frozen-lockfile --ignore-scripts` passed supply-chain validation; no install scripts ran. Broad unrelated peer-resolution rewrites from the updater were excluded.

Production-only audit: five findings before remediation (one high, two moderate, two low), zero after. Full audit including development tools: 63 findings before compatible development fixes, 37 after (zero critical, 28 high, nine moderate, zero low). These counts are advisory findings, not counts of independently exploitable application paths.

Relevant primary sources: the [ws advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) identifies the patched 8.23 line; the [fast-uri advisory](https://github.com/advisories/GHSA-w74x-v6f9-j3xg) identifies the patched 3.1.9 line. Machine-readable before/after reports are retained in the private Phase II export.

## Remaining development-toolchain release gate

| Package   | Current version | Required patched line        | Affected parent/path and blocker                                                                                                     |
| --------- | --------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| sharp     | 0.34.5          | >=0.35.5                     | Netlify local development image tooling → ipx ^0.34.4 constraint; requires reviewed parent upgrade.                                  |
| toml      | 4.3.0           | >=5.0.1                      | Netlify function bundler zip-it-and-ship-it declares ^4.2.0; major parser upgrade required.                                          |
| minimatch | 10.2.6          | >=11.0.8                     | ESLint ^10.2.5 and Netlify bundler ^10.2.4; parent compatibility upgrade required.                                                   |
| glob      | 13.0.6          | >=14.0.6                     | Netlify bundler → @vercel/nft declares ^13.0.0; major parent/adapter review required.                                                |
| tar       | 7.5.24          | >=8 for remaining advisories | Netlify edge bundler/node-pre-gyp declare 7.x; compatible patch applied, remaining extraction changes require reviewed major update. |
| css-what  | 7.0.0           | >=8.1.0                      | Netlify image tooling → svgo/css-select both declare ^7.0.0; parent upgrade required.                                                |

These paths are development/build tooling. This review does not claim these findings are browser bundle or deployed runtime vulnerabilities. Production dependency audit remains separately reported. Until upstream-compatible upgrades are reviewed, keep local development bound to loopback, use trusted repository/configuration/assets, do not expose development servers or process untrusted archives/images, and review build/function-bundling behavior before release.

Do not force incompatible transitive major overrides merely to obtain a zero audit count. Upgrade the affected parent toolchain in a dedicated reviewed change, rerun browser/build/function packaging and all relevant tests, then repeat the full audit. This is an explicit remaining release gate, not a waived security finding.

Compatible minor parent updates remain an option for lint-only paths: registry metadata confirms ESLint 10.15.0 uses minimatch ^11.0.5 and TypeScript-ESLint's typescript-estree 8.75.0 uses ^11.0.1. Those can remove lint-chain exposure without a direct major-version upgrade. Netlify's packaging paths still constrain minimatch 10.x, so the same advisory family remains until those parent dependencies are reviewed. Not every parent update requires a major version. This final tested change keeps the existing direct-tool versions; the follow-on toolchain gate must distinguish the compatible lint-parent update from the Netlify parent compatibility work.
