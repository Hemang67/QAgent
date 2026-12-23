# Adapting Claude-BugHunter ideas into QAgent

**Decided scope:** safe subset only (Phases 1–3). Keep every "do not weaken" guarantee
in `CLAUDE.md`: read-only by default, own-domain only, GET-only via `SafeClient`,
rate-limited, authorized tiers, no secrets on disk, `unverified` never `passed`.

## Why not "all 88 skills"

Claude-BugHunter is a bundle of **Claude *skills*** (markdown knowledge files) that steer
an AI operator. QAgent has **no LLM** — its engine is a deterministic Playwright driver.
So skills cannot be installed; only the *detection logic* behind the safe web skills can
be re-expressed as new deterministic checks in `src/engine/security/`.

Out of scope (different product + breaks the safety model): all enterprise-platform
attacks (M365/Entra, Okta spray/MFA-fatigue, VPN/vCenter CVE chains, cloud IAM),
APK/iOS/web3/K8s/CI-CD, OSINT against third parties, request smuggling & race-condition
state attacks, any RCE/deserialization/file-upload/LFI *exploitation*, exploit
weaponization, and the HackerOne/Bugcrowd MCP.

## Phase 1 — passive / near-passive detection (`passive.ts`)

- [ ] **CSP quality grading** — flag `unsafe-inline`, `unsafe-eval`, `*` sources even when
  CSP is present (fold into `checkHeaders`). Maps hunt-xss / hunt-dom hardening.
- [ ] **JWT weakness** — decode JWTs already in storage/cookies; flag `alg:none`,
  `HS256` where an asymmetric alg is expected, missing `exp`. Pure fn. Maps hunt-jwt-crypto.
- [ ] **Secrets in served JS bundles** — run the `project.ts` secret regexes over scripts
  already discovered by the survey (fetched via `SafeClient`). Maps hunt-source-leak.
- [ ] **NTLM / version disclosure** — extend `checkLeaks` with `WWW-Authenticate: NTLM`
  and SharePoint/IIS banners. Maps hunt-ntlm-info.

## Phase 2 — safe active checks (`active.ts`, `SafeClient` GET-only, `looksReal` guards)

- [ ] **CORS misconfiguration** — GET with a crafted `Origin`; flag reflected origin +
  `allow-credentials: true`, or `null` origin acceptance. Maps hunt-cors.
- [ ] **More exposed-path signatures** — `trace.axd`, Symfony `_profiler`, Laravel
  Telescope/Horizon/Ignition, Spring `actuator/*`, H2 console. Maps hunt-aspnet/laravel/springboot.
- [ ] **SSTI signal probe** — inject `qag{{7*7}}`-style marker; a `qag49` reflection is the
  signal (detection only, never code-exec). Maps hunt-ssti.

## Phase 3 — reporting & validation (highest value, fully safe)

- [ ] **CVSS 3.1 base score + vector** per finding, written to `qagent-results.xlsx`.
- [ ] **Triage/false-positive gate** reinforcing `unverified` vs `passed`.
- [ ] **Confidence level** + consistent evidence masking (`mask()`).

Each check adds/extends a fixture expectation or unit test, per the testing rules in CLAUDE.md.
