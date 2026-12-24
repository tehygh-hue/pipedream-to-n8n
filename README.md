# Pipedream → n8n Migration Kit

**Live site:** https://tehygh-hue.github.io/pipedream-to-n8n/

A free, **100% in-browser** analyzer and converter for Pipedream Workflows exports (Pipedream Workflows was deprecated on 2026-12-17; export tools run until 2027-04-30 and Workflows data is deleted 2027-04-30).

Drop a `project_export-*.zip`, a GitHub Sync repo ZIP, or a single workflow JSON and get back:

- a **traffic-light migration report** (Green / Yellow / Red + effort estimate) per workflow,
- a **step-by-step mapping preview** (Pipedream trigger/step → n8n node),
- a **secrets / OAuth checklist** (from `manifest.json` warnings, `<redacted>` props, `authProvisionId` references, env vars),
- **dependency warnings** (npm imports, Python / Go / Bash steps),
- **Data Store / File Store gap warnings** — the export never contains that data,
- **n8n workflow JSON** with a Pipedream compatibility shim for Code steps,
- a project kit ZIP: `n8n/<project>/<workflow>.json`, `CHECKLIST.md`, `REPORT.md`, `import-to-n8n.mjs`, `import-to-n8n.sh`.

> Independent tool. **Not affiliated with Pipedream, Workday, or n8n.** Pipedream, Workday and n8n are trademarks of their respective owners.

## Privacy model

- No server, no analytics, no cookies, no external scripts or fonts. The page loads 4 local files and makes **zero network requests** after that.
- ZIP archives are unpacked with the browser's built-in `DecompressionStream('deflate-raw')`; output ZIPs are written by 70 lines of in-page JavaScript (no JSZip CDN).
- Works offline (verified: embedded demo project runs with the browser context set offline).
- **Never paste API keys or secrets.** Pipedream exports already replace them with `<redacted>`; the converter keeps the placeholder and only records what needs re-entering.

## What is supported

### Inputs

| Input | Handling |
| --- | --- |
| `project_export-<id>.zip` (`manifest.json` + `workflow.json/2026.01` files) | Full support: manifest statuses, skipped workflows, per-workflow `warnings`, folder paths |
| Single workflow JSON (Pasted or uploaded; e.g. fetched from the Pipedream REST API by the user) | Full support (no manifest warnings; 1 workflow) |
| GitHub Sync repository ZIP (`workflow.yaml` + `entry.js` files, `schema: workflow/2022.04`) | Best-effort: minimal YAML parser, code resolved from referenced `entry.js` files, placeholder Manual Trigger (the YAML has no trigger) |

### Conversion rules

| Pipedream | n8n node |
| --- | --- |
| HTTP trigger (`method`, `path`) | `Webhook` v2 (`responseMode: onReceived`, or `responseNode` when `$.respond` is used → `Respond to Webhook` auto-appended) |
| Timer (`cron` + `timezone` or `interval_seconds`) | `Schedule Trigger` v1.2 (`cronExpression` / interval; timezone in `options.timezone`) |
| Form trigger | `Form Trigger` with placeholder field (review) |
| Email trigger | `Email Trigger (IMAP)` placeholder |
| Source trigger (`slack-*`, `google_sheets-*`, `github-*`, `stripe-*`, `airtable-*`, `notion-*`, `telegram-*`, `discord-*`, `gmail-*`, `google_calendar-*`, `hubspot-*`, `shopify-*`, `google_drive-*`) | Native `*Trigger` node when matched; otherwise `Manual Trigger` placeholder |
| If/else control flow (`props._controlFlow.ifelse`, `deployments[depId].steps`) | `If` v2.2 (nested `else if` chains supported; unparsable rules become an explicit review note) |
| Switch control flow (`props._controlFlow.switch`) | `Switch` v3.2 with `outputKey` per case + optional fallback output |
| Parallel control flow | `No Operation` placeholder + review note (branches flattened) |
| Filter action | `If` node (operator mapped from `condition`/`op`) |
| Delay action | `Wait` node |
| End workflow action | `No Operation` end node |
| Node.js Code step | `Code` node v2 + generated shim (see below) |
| Python / Go / Bash step | `Code` placeholder that **keeps the original source** in a comment and throws an instruction; listed RED in the report and copied into `CHECKLIST.md` |
| Registry action (top ~20 app families) | Native node: Slack send message, Google Sheets (append/update/read/clear), Gmail send, HTTP Request, Airtable create, OpenAI (LangChain node), Telegram, Discord, Email (SMTP), Twilio SMS, Google Calendar event, GitHub issue, Notion / Drive / HubSpot / Shopify / MySQL / Postgres (review-level generic) |
| Any other registry action | `HTTP Request` placeholder with original props preserved in the node `notes` + TODO |
| Disabled step / trigger | Skipped and listed in the report/checklist |

### Pipedream Code-step shim

Translated Code nodes get a preamble that provides:

- `steps.<namespace>.<export>` and `steps.<namespace>.$return_value` → reads from the matching n8n node via `$('Node Name').first().json`
- `steps.trigger.event` → rebuilt as `{ method, path, query, headers, body, url }` from the Webhook output
- `$.export(name, value)` → collected into the returned JSON item
- `$.flow.exit(reason)` → returns `[]` (stops that branch)
- `$.respond({ status, headers, body })` → stored as `__pd_response` and returned to the `Respond to Webhook` node
- `@pipedream/platform` `axios($, config)` → `fetch`-based shim (`__pdAxios`, supports `method`, `url`, `params`, `headers`, `data`, `returnResponse`)
- `this.<prop>` → `__pdProps.<prop>` (from the step's configured props; `<redacted>` stays a placeholder)
- `process.env.X` → `$env.X` (create the variable in n8n)
- `import x from "pkg"` → `require("pkg")` with a TODO comment (n8n Cloud does not load arbitrary npm packages)
- `$.flow.suspend` / `rerun` / `trigger` / `$.files.open` → explicit `TODO` errors explaining the n8n alternative (Wait / Execute Workflow / binary storage)

## What is NOT automatic (reported, never silently dropped)

- Python, Go, Bash code → must be ported; original source preserved.
- npm packages → n8n Cloud blocks arbitrary modules; self-host with `NODE_FUNCTION_ALLOW_EXTERNAL` or replace with HTTP Request / native nodes.
- Data Store records, File Store files, event history, environment variables, OAuth tokens/secret values, private multi-file component code — **not in the export**, and Pipedream deletes Workflows data on **2027-04-30**. Back them up from Pipedream yourself.
- Control-flow rule shapes we cannot parse: an If/Switch node is still produced, but its condition is a placeholder with an explicit review note.
- Deadline discrepancy: Pipedream docs say export tools are available until **2027-04-30**; Zapier's blog says **2027-03-31** — the report/checklist treat March as the safe cutoff.

## Files

```
index.html                 Single-page app (no external resources)
guides/                    3 static SEO guide pages (export on Free/Basic, Data Store → n8n Data Tables, step mapping)
assets/engine.js           Pure JS engine: ZIP read/write, minimal YAML, parser, analyzer, converter, reports, validator
assets/app.js              UI wiring, downloads, embedded demo project
assets/styles.css          Styles (index + guides)
sitemap.xml, robots.txt    Crawl basics for the 4 public URLs
samples/                   6 synthetic Pipedream workflow.json/2026.01 exports + manifest.json
  project_export-demo.zip  manifest + 6 workflows (built by tests/build_samples.py)
  github-sync-demo.zip     workflow.yaml + fetch_issues/entry.js
tests/engine_smoke.mjs     Node 18+ unit/smoke checks (101 checks)
tests/n8n_validate.py      Strict structural n8n workflow validator
tests/verify.py            Playwright end-to-end verification (234 checks incl. node smoke + guide SEO/link checks)
tests/results.json         Last verification output
VERIFICATION_LOG.md        Human-readable verification log
COMMUNITY_DRAFTS.md        Value-first reply drafts for n8n forum / Reddit / HN / X — NOT posted
```

## Run locally

```bash
cd monetization_2500/pipedream-to-n8n
python3 -m http.server 8080
# open http://localhost:8080/index.html
```

No build step, no dependencies. Opening `index.html` straight from disk also works in Chrome/Edge/Firefox (ZIP output download works from `file://`).

## Verification

```bash
# 1) Node engine checks (needs Node 18+)
node tests/engine_smoke.mjs

# 2) End-to-end Playwright checks (Python + playwright + chromium)
python3 tests/verify.py
```

Latest result: **234/234 checks passed** (see `VERIFICATION_LOG.md`). Verified on the 6 synthetic samples:

| Sample | Scenario | Signal |
| --- | --- | --- |
| `http-code.json` | HTTP trigger + Node.js code (`$.export`, `$.flow.exit`, `@pipedream/platform` axios) | yellow (redacted API key) |
| `schedule-filter.json` | Schedule cron + timezone + If/else `deployments` + Slack | green |
| `webhook-slack.json` | Webhook + Slack template + `$.respond` → Respond to Webhook | green |
| `datastore-actions.json` | Data Store + File Store + Switch + Airtable + unknown action + delay | red |
| `python-warning.json` | Python + npm import + env var + disabled step + unmapped action | red |
| `source-trigger.json` | Google Sheets source trigger + Code + Gmail | yellow |

**Limits of this verification:** the samples are synthetic exports written from Pipedream's published export documentation (`project-export/2026.01` / `workflow.json/2026.01`); no Pipedream account was used to generate real exports. No live n8n instance or Docker n8n was available in the build environment, so import-readiness is validated structurally (schema, unique IDs/names, node types, connections referencing real nodes, trigger presence, reachability from triggers, node-parameter sanity) rather than by importing into n8n. `import-to-n8n.mjs` was reviewed and syntax-checked but not run against a live n8n API. Review and test every converted workflow before production use.

## Monetization (current state)

- **Free:** full diagnosis report for every workflow + conversion of **1 workflow** + `CHECKLIST.md` / `REPORT.md` / import scripts.
- **Full Batch Converter (checkout opening soon — waitlist: https://github.com/tehygh-hue/b2b-api-mcp-hub/issues/1):** $9 (1–10 workflows) / $19 (11–50 workflows) / $29 unlimited — unlocks conversion of all workflows in the same page. Waitlist is the public issue https://github.com/tehygh-hue/b2b-api-mcp-hub/issues/1: comment the tier you want and you'll be notified when checkout opens. Unlock is **honor-based and client-side** (FNV-1a hash in `assets/engine.js`, `UNLOCK_HASH = 0xfaf1ede0`, code `PD2N8N-FULL-2026`); the code will be in the purchase receipt and the page's pricing card links to the waitlist issue. Old store links removed 2026-12-25.
- **n8n Cloud affiliate: applied 2026-12-22 via PartnerStack, application auto-declined the same day.** The site still links to the plain `https://n8n.io/cloud/` page with a disclosure sentence. A PartnerStack account exists (tehygh@gmail.com, business team "Pipedream to n8n Migration Kit"); the n8n GmbH program shows an "Apply again" option. Once an application is approved, replace the link and remove the "plain n8n page today" note in `index.html`. Terms: https://n8n.io/affiliates/ (30% for 12 months, PayPal payout, €100 minimum, paid-advertising restrictions).

## Pending launch steps (not done — need the user's go-ahead because they reach other people)

1. ~~Publish the $9 / $19 / $29 paid products~~ — superseded 2026-12-25: old store links removed; pricing card and guides now point to the public waitlist issue https://github.com/tehygh-hue/b2b-api-mcp-hub/issues/1 until a new checkout is set up.
2. ~~Apply for the n8n Cloud affiliate program~~ Submitted 2026-12-22 via PartnerStack — auto-declined same day; the cloud link stays plain (`https://n8n.io/cloud/`) until a re-application is approved.
3. Post the free tool in the two n8n community threads from the scan (2026-10-12 `Moving off Pipedream Workflows…`, 2026-11-30 `Pipedream → n8n migration gotchas…`), Reddit r/n8n & r/automation, Show HN, X — **not posted by this task**; external posting in the user's name requires their consent. Ready-to-paste drafts: `COMMUNITY_DRAFTS.md`.
4. Optional day-2 features: Data Store → CSV/SQLite converter (competitor gap), free/basic plan API-pull helper, non-n8n targets.

## SEO guides (added 2026-12-22)

Three static pages under `guides/`, linked from the index "Migration guides" section and the footer, listed in `sitemap.xml`:

- `guides/export-pipedream-free-plan.html` — why the official ZIP export can fail on Free/Basic plans (File Store dependency) and three routes out: dashboard export, REST API pull, GitHub Sync, manual copy; 2027-03-31 / 2027-04-30 deadlines.
- `guides/datastore-to-n8n-data-table.html` — Data Store records & File Store files are never in the export; inventory → export → CSV → n8n Data Tables import → rewrite `this.dataStore.*` calls, plus a full checklist.
- `guides/pipedream-to-n8n-step-mapping.html` — triggers, control flow, code shims, the 18 app action families + 3 core nodes mapped to n8n nodes and credentials; Python/Go/Bash and npm warning fixes.

Each guide has its own `<title>`, meta description, canonical URL, Open Graph + Twitter meta, Article JSON-LD, the non-affiliation disclaimer, links to the free analyzer and the paid-pack waitlist button. `tests/verify.py` checks all of it (SEO tags, JSON-LD, internal links/anchors across index + guides, sitemap, robots).

Community drafts (n8n forum ×2, r/n8n, r/automation, Show HN, X) are in `COMMUNITY_DRAFTS.md` — **not posted**; posting in the user's name needs their explicit go-ahead.

## Sources for deadline / export-format facts

- Pipedream Export Workflows docs: https://pipedream.com/docs/workflows/export-workflows
- Pipedream Workflows deprecation: https://pipedream.com/docs/workflows
- Pipedream Data Stores / File Stores / Node.js Data Stores docs: https://pipedream.com/docs/workflows/data-management/data-stores · https://pipedream.com/docs/workflows/data-management/file-stores · https://pipedream.com/docs/workflows/building-workflows/code/nodejs/using-data-stores/
- Pipedream REST API — Get a workflow's details: https://pipedream.com/docs/rest-api/api-reference/workflows/get-a-workflows-details
- Zapier migration guide (2026-12-18, 2027-03-31 export cutoff): https://zapier.com/blog/pipedream-workflows/
- n8n docs: Data tables (https://docs.n8n.io/build/work-with-data/data-tables), Data Table node, Code node, Enable modules in Code node, DataTable API
- Community threads referenced in `monetization_2500/ASYMMETRIC_SCAN_2026-12-22.md` §3.3 (n8n community threads 320920, 331940).
