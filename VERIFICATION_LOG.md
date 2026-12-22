# Verification log — Pipedream → n8n Migration Kit

- Run: 2026-12-22T08:53:42.451761+00:00
- Result: **179/179 checks passed, 0 failed**
- Method: Node engine smoke test (`tests/engine_smoke.mjs`) + Playwright headless Chromium against the static site served on localhost (`tests/verify.py`).

## Sample workflows verified (synthetic Pipedream `workflow.json/2026.01` exports)

| Sample | Scenario | Signal | n8n JSON valid |
| --- | --- | --- | --- |
| `http-code.json` | HTTP trigger + Node.js code (`$.export`, `$.flow.exit`, `@pipedream/platform` axios) | yellow | ✅ |
| `schedule-filter.json` | Schedule (cron + timezone) + If/else control flow (`deployments`) + Slack action | green | ✅ |
| `webhook-slack.json` | Webhook + Slack action template + `$.respond` → Respond to Webhook | green | ✅ |
| `datastore-actions.json` | Data Store + File Store + Switch + Airtable + unknown action + delay | red | ✅ |
| `python-warning.json` | Python step + npm import + env var + disabled step + unmapped action + redacted key | red | ✅ |
| `source-trigger.json` | App event source trigger (Google Sheets) + Code + Gmail action | yellow | ✅ |

## Full check list

- ✅ node engine smoke: 101 checks, 0 failed
- ✅ node: zip roundtrip paths
- ✅ node: zip roundtrip content
- ✅ node: http-code.json: parsed as 1 workflow
- ✅ node: http-code.json: n8n JSON valid
- ✅ node: http-code.json: has trigger node
- ✅ node: http-code.json: analyze has rows
- ✅ node: http-code.json: analyze has signal
- ✅ node: http-code.json: Normalize Lead user body has no bare $.
- ✅ node: http-code.json: Normalize Lead user body has no process.env
- ✅ node: http-code.json: Enrich Company user body has no bare $.
- ✅ node: http-code.json: Enrich Company user body has no process.env
- ✅ node: http-code: Webhook node
- ✅ node: http-code: axios shim present
- ✅ node: schedule-filter.json: parsed as 1 workflow
- ✅ node: schedule-filter.json: n8n JSON valid
- ✅ node: schedule-filter.json: has trigger node
- ✅ node: schedule-filter.json: analyze has rows
- ✅ node: schedule-filter.json: analyze has signal
- ✅ node: schedule-filter.json: Fetch Digest user body has no bare $.
- ✅ node: schedule-filter.json: Fetch Digest user body has no process.env
- ✅ node: schedule-filter.json: Build Message user body has no bare $.
- ✅ node: schedule-filter.json: Build Message user body has no process.env
- ✅ node: schedule-filter.json: Nothing To Send user body has no bare $.
- ✅ node: schedule-filter.json: Nothing To Send user body has no process.env
- ✅ node: schedule-filter.json: Send Summary user body has no bare $.
- ✅ node: schedule-filter.json: Send Summary user body has no process.env
- ✅ node: schedule-filter: scheduleTrigger
- ✅ node: schedule-filter: If node
- ✅ node: schedule-filter: Slack mapped
- ✅ node: schedule-filter: If has 2 outputs
- ✅ node: schedule-filter: cron preserved
- ✅ node: webhook-slack.json: parsed as 1 workflow
- ✅ node: webhook-slack.json: n8n JSON valid
- ✅ node: webhook-slack.json: has trigger node
- ✅ node: webhook-slack.json: analyze has rows
- ✅ node: webhook-slack.json: analyze has signal
- ✅ node: webhook-slack.json: Format Alert user body has no bare $.
- ✅ node: webhook-slack.json: Format Alert user body has no process.env
- ✅ node: webhook-slack.json: Acknowledge Caller user body has no bare $.
- ✅ node: webhook-slack.json: Acknowledge Caller user body has no process.env
- ✅ node: webhook-slack: responseMode responseNode
- ✅ node: webhook-slack: respondToWebhook node
- ✅ node: webhook-slack: slack template converted
- ✅ node: datastore-actions.json: parsed as 1 workflow
- ✅ node: datastore-actions.json: n8n JSON valid
- ✅ node: datastore-actions.json: has trigger node
- ✅ node: datastore-actions.json: analyze has rows
- ✅ node: datastore-actions.json: analyze has signal
- ✅ node: datastore-actions.json: Load Cursor from Data Store user body has no bare $.
- ✅ node: datastore-actions.json: Load Cursor from Data Store user body has no process.env
- ✅ node: datastore-actions.json: Read Report File user body has no bare $.
- ✅ node: datastore-actions.json: Read Report File user body has no process.env
- ✅ node: datastore-actions.json: Log Unknown State user body has no bare $.
- ✅ node: datastore-actions.json: Log Unknown State user body has no process.env
- ✅ node: datastore: switch node
- ✅ node: datastore: airtable mapped
- ✅ node: datastore: delay → wait
- ✅ node: datastore: unknown action placeholder
- ✅ node: datastore: Data Store finding
- ✅ node: datastore: File Store finding
- ✅ node: python-warning.json: parsed as 1 workflow
- ✅ node: python-warning.json: n8n JSON valid
- ✅ node: python-warning.json: has trigger node
- ✅ node: python-warning.json: analyze has rows
- ✅ node: python-warning.json: analyze has signal
- ✅ node: python-warning.json: Classify with OpenAI (npm) user body has no bare $.
- ✅ node: python-warning.json: Classify with OpenAI (npm) user body has no process.env
- ✅ node: python: python placeholder
- ✅ node: python: npm finding
- ✅ node: python: env finding
- ✅ node: python: disabled step skipped
- ✅ node: source-trigger.json: parsed as 1 workflow
- ✅ node: source-trigger.json: n8n JSON valid
- ✅ node: source-trigger.json: has trigger node
- ✅ node: source-trigger.json: analyze has rows
- ✅ node: source-trigger.json: analyze has signal
- ✅ node: source-trigger.json: Format Row user body has no bare $.
- ✅ node: source-trigger.json: Format Row user body has no process.env
- ✅ node: source-trigger: Google Sheets Trigger
- ✅ node: source-trigger: Gmail mapped
- ✅ node: project: 6 workflows
- ✅ node: project: 1 skipped manifest entry
- ✅ node: project: manifest warning attached
- ✅ node: free kit: 1 n8n json
- ✅ node: free kit: has CHECKLIST/REPORT/import script
- ✅ node: full kit: 6 n8n json
- ✅ node: full kit n8n/proj-demo2500/order-sync-data-store.json valid
- ✅ node: full kit n8n/proj-demo2500/inbound-lead-enricher.json valid
- ✅ node: full kit n8n/proj-demo2500/legacy-hook-python-npm.json valid
- ✅ node: full kit n8n/proj-demo2500/daily-digest-builder.json valid
- ✅ node: full kit n8n/proj-demo2500/new-sheet-row-gmail.json valid
- ✅ node: full kit n8n/proj-demo2500/slack-alert-relay.json valid
- ✅ node: full kit zip contains 6 workflows
- ✅ node: unlock: accepts PD2N8N-FULL-2026
- ✅ node: unlock: rejects wrong code
- ✅ node: yaml: parsed workflow
- ✅ node: yaml: name
- ✅ node: yaml: converted valid
- ✅ node: yaml: has placeholder manual trigger
- ✅ node: yaml: code from entry.js shimmed
- ✅ node: yaml: slack mapped
- ✅ page: title mentions Pipedream → n8n
- ✅ page: non-affiliation disclaimer
- ✅ page: privacy badge 100% client-side
- ✅ page: data/file store mention in FAQ
- ✅ page: n8n cloud link present
- ✅ page: gumroad store link present
- ✅ page: zero external requests on load
- ✅ zip upload: 6 workflow cards
- ✅ zip upload: summary counts (6, 2 green, 2 yellow, 2 red)
- ✅ report: Data Store gap warning shown
- ✅ report: File Store gap warning shown
- ✅ report: Python step warning shown
- ✅ report: npm warning shown
- ✅ report: secrets checklist count shown
- ✅ report: mapping preview table present
- ✅ report: manifest skipped entry noted
- ✅ report: mapping mentions Webhook
- ✅ report: mapping mentions Schedule Trigger
- ✅ report: mapping mentions If
- ✅ report: mapping mentions Switch
- ✅ report: mapping mentions Respond to Webhook
- ✅ report: mapping mentions Wait
- ✅ report: mapping mentions Slack — Send Message
- ✅ report: mapping mentions Airtable — Create Record
- ✅ report: mapping mentions HTTP Request
- ✅ free gating: 5 workflows locked
- ✅ free kit: filename ends -free.zip
- ✅ free kit: exactly 1 n8n workflow JSON
- ✅ free kit: CHECKLIST.md, REPORT.md, import scripts
- ✅ free kit: n8n JSON passes strict validator
- ✅ free kit: CHECKLIST has Data Store section + deadline
- ✅ free kit: CHECKLIST mentions zip export deadline
- ✅ free kit: CHECKLIST lists all 6 workflows
- ✅ free kit: CHECKLIST carries manifest warning text
- ✅ free kit: REPORT has findings and mapping preview
- ✅ free kit: import script uses n8n public API + env vars
- ✅ unlock: wrong code rejected (still 5 locked)
- ✅ unlock: correct code unlocks batch
- ✅ full kit: 6 n8n workflow JSONs
- ✅ full kit: daily-digest-builder.json valid n8n schema
- ✅ full kit: inbound-lead-enricher.json valid n8n schema
- ✅ full kit: legacy-hook-python-npm.json valid n8n schema
- ✅ full kit: new-sheet-row-gmail.json valid n8n schema
- ✅ full kit: order-sync-data-store.json valid n8n schema
- ✅ full kit: slack-alert-relay.json valid n8n schema
- ✅ full kit: schedule workflow has Schedule Trigger + If + 2 outputs + Slack
- ✅ full kit: webhook-slack has responseNode mode + Respond to Webhook
- ✅ full kit: datastore workflow has Switch + Wait + Airtable + placeholder HTTP Request
- ✅ full kit: python workflow keeps placeholder code with original source
- ✅ full kit: CHECKLIST does not say 'only workflow #1'
- ✅ full kit: CHECKLIST has original python code preserved
- ✅ engine direct: http-code.json valid (3 nodes, signal yellow)
- ✅ engine direct: schedule-filter.json valid (7 nodes, signal green)
- ✅ engine direct: webhook-slack.json valid (5 nodes, signal green)
- ✅ engine direct: datastore-actions.json valid (8 nodes, signal red)
- ✅ engine direct: python-warning.json valid (4 nodes, signal red)
- ✅ engine direct: source-trigger.json valid (3 nodes, signal yellow)
- ✅ engine direct: http-code axios shim
- ✅ engine direct: datastore has switch
- ✅ engine direct: source-trigger maps googleSheetsTrigger
- ✅ code shim: runs in page, normalizes email
- ✅ code shim: $return_value preserved
- ✅ code shim: $.flow.exit returns no items
- ✅ browser zip roundtrip (writeZip → readZip)
- ✅ single JSON upload: 1 workflow card
- ✅ single JSON upload: shows Inbound Lead Enricher
- ✅ paste JSON: analyzed Daily Digest Builder
- ✅ paste JSON: has no trigger warning absent (timer present)
- ✅ github-sync zip: workflow parsed
- ✅ github-sync zip: YAML source note
- ✅ github-sync zip: code from entry.js shimmed
- ✅ github-sync zip: Slack action mapped
- ✅ github-sync zip: placeholder trigger warning
- ✅ offline: embedded demo works with network offline
- ✅ offline: demo shows Data Store gap
- ✅ no page JS errors
- ✅ no console errors

## Notes / limits

- Samples are synthetic exports built from Pipedream's published `workflow.json/2026.01` / `project-export/2026.01` documentation (no Pipedream account was used to produce them, and none was available).
- No live n8n instance or Docker n8n was run in this environment; import-readiness is validated structurally (schema, node types, unique ids/names, connections, trigger presence, reachability, node-parameter sanity).
- `import-to-n8n.mjs` was reviewed and syntax-checked but not executed against a live n8n API.
- Check the actual Gumroad listing link before publishing; the site links to the existing store root `https://tehygh2.gumroad.com`.

## Live deployment check (2026-12-22)

- Repository: https://github.com/tehygh-hue/pipedream-to-n8n (Public, `main`)
- GitHub Pages: deployed from `main` / root — https://tehygh-hue.github.io/pipedream-to-n8n/
- HTTP 200 confirmed for `/`, `/index.html`, `/assets/engine.js`, `/assets/app.js`, `/assets/styles.css`, `/samples/project_export-demo.zip`, `/README.md`, `/robots.txt`, `/sitemap.xml`.
- Live Playwright smoke test against the deployed URL: page title OK; uploaded `project_export-demo.zip` → 6 workflow cards (green 2 / yellow 2 / red 2); external requests = 0; unlock code accepted → full kit ZIP downloaded with 6 n8n workflow JSONs, all valid against the strict validator; no page JS errors.

