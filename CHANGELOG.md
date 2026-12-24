# Changelog

## 0.3.1 — 2026-12-24

- **Removing a project now clears it everywhere at once.** Removing the project that is currently open used to leave it showing in the sidebar — you could still run tests against it until you restarted QAgent. It now closes immediately.
- **Remove can also delete QAgent's data.** The **Remove** button asks whether to take the project out of the list only (every file left in place, as before) or to also delete QAgent's own data from the folder — `.qagent.json`, the `.qagent/` folder (test data, visual baselines, cached results) and `qagent-results.xlsx`. Your code and git hooks are never touched, and the choice is confirmed before anything is deleted.

## 0.3.0 — 2026-12-24

- **New test type: Penetration test.** It runs the security checks as a structured engagement — recon, vulnerability analysis, exploitation and post-exploitation phases — at a **box level** you choose: black (anonymous, outside view), grey (a logged-in user) or white (adds your project's own routes). You can scope it to the **web app, the API, or both**. Like the security scan it writes only on Local and Dev (the Stored XSS check saves a marker through a form); on Test and Live it is read-only.
- **New API checks**, read-only by default:
  - **Missing authentication**: an API the app calls with a token is tried again with no session; if it still returns data, it is reported.
  - **Broken object-level authorization (BOLA)**: as a second, low-permission user, QAgent changes a record ID in an API URL and reports when another user's record comes back. Bearer-token apps without a proven second session are left `unverified`, never passed.
  - **Excessive data exposure**: flags responses that carry passwords, tokens, keys or full card/ID numbers. Values are masked in the report.
  - **GraphQL introspection**: reports a GraphQL endpoint that returns its whole schema to anyone.
- **Optional API write checks on Local and Dev only** (off by default; you type `YES`): **mass assignment** (does the server bind a privileged field the client should not set?) and **write object-level authorization**. Every write goes through the same safe client — own domain only, rate-limited, stops at the first firewall-like answer. The mass-assignment check writes the original record back afterwards and the write-authorization check clears its marker field; anything that cannot be confirmed clean is reported for cleanup.
- **Dedicated report sheet**: scope and rules of engagement, an executive summary, the recon inventory (framework, pages, APIs and schema endpoints seen), findings grouped by phase with CVSS 3.1 scores, and a **retest** column that compares this run with the last and marks each finding new, open, fixed or regressed (history is kept in `.qagent/pentest-findings.<env>.json`).
- **Confirmations**: a pentest on Live needs `LIVE PENTEST` typed; the API write checks need `YES`. CRUD and writes are still never offered on Live.

## 0.2.0 — 2026-12-23

- The security scan has new read-only checks, in the same safe style as the rest (own site only, GET only, rate-limited, nothing that changes data):
  - **CORS**: spots a server that trusts any website's origin, or the `null` origin, which can let another site read your data as the logged-in user.
  - **Template injection signals**: a harmless `7*7` in a URL parameter; if the page comes back showing `49`, the server evaluated it — a serious flaw. Detection only, never code execution.
  - **JWT weaknesses**: flags login tokens that are unsigned (`alg: none`) or never expire.
  - **Secrets in served code**: finds cloud keys and tokens left in the public JavaScript bundles.
  - **More exposed endpoints**: ASP.NET `trace.axd`, Symfony profiler, Laravel Telescope/Horizon/Ignition, Spring actuator, and the H2 console.
  - **Weak Content-Security-Policy**: a CSP that is present but allows `unsafe-inline`, `unsafe-eval` or any host is now reported, not just a missing one.
- Every security finding now carries its **CVSS 3.1 base score and vector** in the results workbook, alongside QAgent's own severity.

## 0.1.4 — 2026-11-18

- New About section at the bottom of App settings: what QAgent is, who develops it, the version, and the folder where QAgent keeps its settings. **Help → About QAgent** now opens it.
- The publisher shown in Windows' installed apps list is now Hemang Rathod.

## 0.1.3 — 2026-11-16

- Smoke pages are easy to add and remove: chosen pages show as chips with a ×, and a search box adds any page found in your code, or a path you type. The picker is on Setup and Project settings, and every page on the Pages screen has a Smoke toggle that saves at once.
- Finding record IDs: when a list opens its records through a button in the row (Permissions, Display Columns, View Sketch) rather than the row itself, QAgent now clicks that button. It reads the button's label from your code, then tries the row, then other safely labelled buttons in the row. It never clicks Delete, Save, Send, Convert or similar.
- A page that still has no record says why, list by list: no rows in the table, the row opened nothing or another page, or the button is disabled for your account.

## 0.1.2 — 2026-11-16

- Pages that need a record ID no longer stay unverified when you have not set one. QAgent reads your project's code to find the list pages that open each one. During the run it opens the first record there (a link, or the first table row) and tests the page the app opened. The Pages screen shows where each page's record will come from. Results say which list the record came from, or where QAgent looked when it found none. IDs you set in test data still come first; `"findRecords": false` in `.qagent.json` turns this off.
- The results workbook is readable in Excel's dark mode: every row now has its own fill, so text no longer sits on black. Workbooks from earlier runs are repaired on the next run.

## 0.1.1 — 2026-11-02

- Open in Excel works on Windows: when the system refuses to open the workbook directly, QAgent opens it through Explorer, as a double-click would.
- Results and Run screens: a Show in folder button next to Open in Excel, and an error message if a workbook cannot be opened.
- Layout fixes at every window size: tables scroll sideways instead of cutting columns off, the sidebar scrolls in short windows, wide windows use up to 1440 px, the scan view keeps its clock beside the title and its tiles readable when narrow, and labels no longer wrap.

## 0.1.0 — 2026-10-30

The first public release.

- Desktop app for Windows and Linux: Projects, Setup, Run, Results, Pages, Flows, Project settings and App settings screens, in a sci-fi theme with a live scan view (radar, pages being tested now, test lanes, telemetry).
- Finds pages in React Router, Next.js, Vue / Nuxt, Angular, SvelteKit, plain HTML, Laravel, .NET (Razor Pages, Blazor, MVC) and Python (Django, Flask, FastAPI) projects; crawls the running site for anything else.
- All 11 test types: Smoke (with the Smoke gate), Change-impact, Full regression, Critical flows, CRUD, Accessibility, Performance, Broken links, Responsive, Visual change and Security scan.
- Flows screen: record critical journeys and CRUD screens in a browser.
- Pages screen: New since the base branch (add new pages), and an optional commit reminder.
- Read-only by default: non-GET requests and side-effect endpoints are blocked in the browser. GraphQL queries and calls listed in `readOnlyAllow` are let through.
- Login every run (browser window, username and password, or skip); nothing is stored; optional logout URL.
- Results in `qagent-results.xlsx` (Guide, Run History, one sheet per run, security findings) and on the Results screen.
- Uses the installed Chrome or Edge; downloads Chromium only when neither is present.
- A guided tour on first launch, testing a demo shop through the real screens (Help → Take the tour).
- In-app updates from GitHub Releases, with "What's new" after each update.
