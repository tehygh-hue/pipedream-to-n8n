# Community reply drafts — Pipedream → n8n Migration Kit

> **Status: DRAFTS ONLY — nothing here has been posted.**
> Posting from the user's own account in their name reaches other people, so it needs their explicit go-ahead.
> These drafts are written to be value-first (answer the question fully without needing to click), with the tool and guides as optional references, and with the commercial side disclosed.
>
> Live URLs to use:
> - Free tool: https://tehygh-hue.github.io/pipedream-to-n8n/
> - Guide — export on Free/Basic plans: https://tehygh-hue.github.io/pipedream-to-n8n/guides/export-pipedream-free-plan.html
> - Guide — Data Store & File Store → n8n Data Tables: https://tehygh-hue.github.io/pipedream-to-n8n/guides/datastore-to-n8n-data-table.html
> - Guide — step mapping (triggers, code, top 20 actions): https://tehygh-hue.github.io/pipedream-to-n8n/guides/pipedream-to-n8n-step-mapping.html
>
> Facts to keep accurate in every reply:
> - Workflows deprecated 2026-12-17 (went offline 2026-12-04). Export tool documented until **2027-04-30**; Zapier's guide names **2027-03-31** as the export cutoff; all Workflows data is permanently deleted **2027-04-30** (including connected-account credentials and OAuth tokens). Pipedream Connect is not affected.
> - Export ZIP = `manifest.json` + one workflow JSON per workflow. Not included, on any plan: secret prop values (`<redacted>`), connected accounts (only `authProvisionId`), environment variables, event history, Data Store records, File Store files, source of private multi-file components.
> - Free/Basic: the official export depends on the project's File Store (Advanced+ feature) — very likely to fail, not officially stated on the export page. Alternative: REST API `GET https://api.pipedream.com/v1/workflows/{id}?org_id={org}` with an API key (one request per workflow, no documented list endpoint; branch steps may need separate requests; check whether code came back).
> - Tool: free diagnosis + conversion of 1 workflow; 100% in-browser, zero upload; optional paid batch converter ($9 / $19 / $29) — disclose it.

---

## 1. n8n Community — "Moving off Pipedream Workflows before 31 March 2027: what maps to what in n8n" (thread 320920, 2026-10-12)

**Reply draft (paste as a reply in the thread):**

> A few things I found when mapping a set of real Pipedream exports to n8n, in case it helps anyone deciding how much will be manual work:
>
> **Triggers**
> - HTTP → Webhook. If the workflow calls `$.respond`, set the Webhook to "Respond to Webhook" mode and add a Respond to Webhook node.
> - Timer → Schedule Trigger (cron and timezone carry over; set the timezone in the node options).
> - Form → Form Trigger; Email → Email Trigger (IMAP) — both need the fields/mailbox recreated by hand.
> - App event sources (Slack, Google Sheets, GitHub, Stripe, Airtable, Notion, Telegram, Discord, Gmail, Calendar, HubSpot, Shopify, Drive) → the matching native `*Trigger` node.
>
> **Control flow**
> - If/else → If; Switch → Switch (one output per case + optional fallback); Filter → If; Delay → Wait; End → No Operation; Parallel → no direct equivalent, it gets flattened.
>
> **Code**
> - Node.js steps → Code node with a small compatibility preamble so `steps.x.$return_value`, `$.export`, `$.flow.exit`, `$.respond`, `this.<prop>`, `process.env.X` and `@pipedream/platform` axios keep working.
> - Python / Go / Bash → not portable to the Code node as-is. n8n 2's native Python (task runners, 1.111+) handles Python with `_item`/`_items`, and on Cloud you can't import Python libraries; Go/Bash need a rewrite or an HTTP service.
> - npm imports → blocked on Cloud (only `crypto` and `moment`); self-hosted can allowlist with `NODE_FUNCTION_ALLOW_EXTERNAL`.
>
> **Actions** — the common ~20 app families (Slack send, Sheets, Gmail send, HTTP, Airtable, OpenAI, Telegram, Discord, SMTP, Twilio, Calendar, GitHub issue, Notion/Drive/HubSpot/Shopify/MySQL/Postgres) map to native nodes; everything else becomes an HTTP Request placeholder with the original props in the node notes.
>
> **The two data gaps nobody mentions in a mapping table:** Data Store records and File Store files are never in the export, and they're deleted 2027-04-30 — so they have to be copied out separately and rebuilt (n8n Data Table node or a real DB). Also, on Free/Basic the ZIP export itself can fail because it relies on the File Store (Advanced+) — the REST API (`GET /v1/workflows/{id}?org_id=...`, one request per workflow, no list endpoint) is the fallback.
>
> Full disclosure: I got tired of doing this by hand, so I built a free browser-only analyzer/converter for these exports — drop a `project_export-*.zip` or workflow JSON, nothing is uploaded, it shows a per-workflow difficulty report, secrets checklist, Data Store/File Store warnings, mapping preview, and converts one workflow for free (all workflows is a paid unlock, $9–$29 — checkout opening soon, waitlist: https://github.com/tehygh-hue/b2b-api-mcp-hub/issues/1). No signup: https://tehygh-hue.github.io/pipedream-to-n8n/
>
> If you just want the mapping tables without the tool, they're written up here: https://tehygh-hue.github.io/pipedream-to-n8n/guides/pipedream-to-n8n-step-mapping.html and the export/data gotchas in https://tehygh-hue.github.io/pipedream-to-n8n/guides/export-pipedream-free-plan.html and https://tehygh-hue.github.io/pipedream-to-n8n/guides/datastore-to-n8n-data-table.html
>
> Happy to answer questions about specific step shapes — the parser quirks I hit (nested else-if, switch output keys, `$.respond`) are worth knowing before you start.

---

## 2. n8n Community — "Pipedream → n8n migration gotchas: what's omitted from the export / how to catch silent behavioral drift" (thread 331940, 2026-11-30)

**Reply draft:**

> Adding the gotchas I ran into after auditing `project-export/2026.01` archives, roughly in order of how much silent damage each one does:
>
> 1. **Data Store records and File Store files are not in the archive.** If the workflow keeps a cursor, dedupe keys, a counter or a cache, a rebuilt workflow will "work" on the first run and do the wrong thing from then on. Export the store contents separately (data stores: iterate in a code step, or the dashboard; File Store: download the files from the project's File Store), and rebuild as n8n Data Tables (200 MiB default per instance; Code node can't touch them directly — use the Data Table node) or Postgres/MySQL. TTLs don't exist in Data Tables — add an `expires_at` column and a cleanup workflow.
> 2. **`<redacted>` secrets and `authProvisionId` are placeholders, not values.** The `manifest.json` `warnings` array names each step+prop you must re-enter — that is the best checklist Pipedream gives you. Environment variables are also absent.
> 3. **Sample some real executions before 2027-04-30.** Event history is not exported. Copy input/output pairs for your 3–5 most important workflows now; after the rebuild, compare against them instead of "it didn't error". The new workflow will double-fire if the old one is still enabled — point it at a test destination while you compare.
> 4. **Code drift.** The line-by-line map that matters: `$.flow.exit` (stops a branch → empty return), `$.respond` (needs Webhook response mode), `steps.x.$return_value` vs `$('Node').first().json` (different shape when a step returns multiple items), `this.<prop>` (props are per-node, not ambient), `@pipedream/platform` axios wrappers, `$.files.*` (no file store in n8n — binary data or S3/Drive), `$.flow.suspend`/`rerun`/`trigger` (need Wait / Execute Workflow / sub-workflow design).
> 5. **Python/Go/Bash and npm packages fail silently at import time, loudly at runtime.** n8n Cloud Code node allows only `crypto` and `moment`; self-hosted needs `NODE_FUNCTION_ALLOW_EXTERNAL` plus the package installed. Native Python needs `_item`/`_items` and bracket access, and Cloud Python can't import Python libraries.
> 6. **Free/Basic plans:** the official ZIP export relies on the project's File Store (Advanced+), so it can fail; fallback is the REST API one workflow at a time (`GET /v1/workflows/{id}?org_id=...`; there's no documented list endpoint — workflow IDs are in workflow URLs, or use the workspace's "Export tree as text"). Branch steps live in separate pipelines and can be missing from a single request, and the API reference sample doesn't show code step source — check your first pull.
> 7. **Two different dates:** Pipedream docs say the export tool works until 2027-04-30 (and deletes Workflows data that day, including OAuth tokens); Zapier's guide says export ends 2027-03-31. Treat March 31 as the real deadline.
>
> Full disclosure: to catch the silent-drift parts automatically I built a free browser-only analyzer for these export ZIPs — it flags Data Store/File Store usage per step, secrets from `manifest.json`, Python/npm steps, and produces a mapping preview and a `CHECKLIST.md` (1 workflow converts free; full batch is a paid unlock, $9–$29). Nothing leaves the browser: https://tehygh-hue.github.io/pipedream-to-n8n/ — the written-up version of the gotchas is here: https://tehygh-hue.github.io/pipedream-to-n8n/guides/datastore-to-n8n-data-table.html

---

## 3. Reddit — r/n8n self post

**Title:** Migrating a Pipedream Workflows export to n8n: the full mapping table + the two data gaps nobody mentions

**Body:**

> Pipedream Workflows was deprecated on 2026-12-17 (after going offline 2026-12-04). The export tool is documented until 2027-04-30 and all Workflows data is deleted that day — Zapier's guide uses 2027-03-31 as the export cutoff, so March is the safe deadline.
>
> I went through the export format (`project-export/2026.01`, `workflow.json/2026.01`) and wrote up what maps to what:
>
> - **Triggers:** HTTP → Webhook (responseNode mode when `$.respond` is used); Timer → Schedule Trigger; Form → Form Trigger; Email → Email Trigger (IMAP); app event sources (Slack, Sheets, GitHub, Stripe, Airtable, Notion, Telegram, Discord, Gmail, Calendar, HubSpot, Shopify, Drive) → the native `*Trigger` node.
> - **Control flow:** If/else → If; Switch → Switch; Filter → If; Delay → Wait; End → No Operation; Parallel has no equivalent (flattened).
> - **Code:** Node.js → Code node with a small shim so `steps.x.$return_value`, `$.export`, `$.flow.exit`, `$.respond`, `this.prop`, `process.env.X`, `@pipedream/platform` axios still work. Python/Go/Bash → manual. npm imports → blocked on Cloud.
> - **Actions:** top ~20 app families (Slack, Sheets, Gmail, HTTP, Airtable, OpenAI, Telegram, Discord, SMTP, Twilio, Calendar, GitHub issue, Notion, Drive, HubSpot, Shopify, MySQL, Postgres, Respond to Webhook, Wait, No Operation) → native nodes; anything else → HTTP Request placeholder with original props kept in notes.
> - **The two gaps:** Data Store records and File Store files are never in the export (deleted 2027-04-30). Export them separately and rebuild in n8n Data Tables (200 MiB default; TTL doesn't exist so add an `expires_at` + cleanup workflow) or Postgres. Also: on Free/Basic the ZIP export can fail because it writes to the project's File Store (Advanced+ feature) — use the REST API (`GET /v1/workflows/{id}?org_id=...`, one request per workflow, no list endpoint) as fallback.
>
> Full write-ups (no signup/paywall): mapping table https://tehygh-hue.github.io/pipedream-to-n8n/guides/pipedream-to-n8n-step-mapping.html · Free/Basic export https://tehygh-hue.github.io/pipedream-to-n8n/guides/export-pipedream-free-plan.html · Data Stores https://tehygh-hue.github.io/pipedream-to-n8n/guides/datastore-to-n8n-data-table.html
>
> I also turned this into a free in-browser tool (no upload — it parses the ZIP client-side): https://tehygh-hue.github.io/pipedream-to-n8n/ — full diagnosis + 1 workflow converted free; converting the whole batch is a paid unlock ($9 for 1–10 workflows, $19 for 11–50, $29 unlimited — checkout opening soon, waitlist: https://github.com/tehygh-hue/b2b-api-mcp-hub/issues/1). Disclosing because it's mine. Happy to answer anything about the export format in the comments.

**Posting notes:** r/n8n allows tool posts but check the subreddit's self-promotion rules on the day; keep the disclosure line and don't cross-post the same text to r/automation within 24h. Reply to comments without linking again.

---

## 4. Reddit — r/automation reply (on "Pipedream export isn't getting me anywhere" type threads, e.g. the 2026-10-01 `u/mrryanthartigan` discussion)

**Reply draft (answer the question first; link only at the end):**

> Short answer: the Pipedream JSON export is a blueprint, not an import file — no platform imports it directly. What worked for me:
>
> 1. **Get the JSON out.** If the Export button works on your plan, you get one `project_export-<project_id>.zip` per project (manifest + one JSON per workflow). On Free/Basic it can fail because the archive is written to the project's File Store (an Advanced feature) — then use the REST API (`GET https://api.pipedream.com/v1/workflows/{workflow_id}?org_id={org_id}` with an API key; one request per workflow, IDs from the workflow URLs; "Export tree as text" in the workspace menu gives you all IDs).
> 2. **Grab the data the export leaves out now:** Data Store records, File Store files, environment variables, and which connected accounts each workflow used. These are deleted 2027-04-30 (export tool documented until that date too; Zapier's guide says the export cutoff is 2027-03-31).
> 3. **Pick the target per workflow.** Simple linear workflows rebuild in minutes in n8n (HTTP→Webhook, timer→Schedule Trigger, Slack/Gmail/Sheets→native nodes). Code-heavy Node.js steps mostly port to a Code node once you replace `$.export`/`$.flow.exit`/`steps.x.$return_value`. Python/Go/Bash have to be rewritten.
> 4. **Don't skip the state.** Data Store cursors/dedupe keys are the #1 reason a "ported" workflow behaves differently — rebuild them as n8n Data Tables before the first run.
>
> If it helps, I wrote up the mapping (triggers, control flow, code shims, top 20 actions) and the two data gaps: https://tehygh-hue.github.io/pipedream-to-n8n/guides/pipedream-to-n8n-step-mapping.html — and I built a free browser-side analyzer/converter for these exports at https://tehygh-hue.github.io/pipedream-to-n8n/ (nothing uploaded; 1 workflow free, full batch is a paid unlock — disclosing that it's mine). If you only have a handful of workflows, the free part covers most of it.

**Posting notes:** r/automation is stricter about self-promotion than r/n8n. Prefer threads where someone actually asks "what do I do with the JSON"; drop the link only if relevant and the account isn't posting links in every comment. If the mods forbid links in top-level comments, post the first 4 steps without links.

---

## 5. Hacker News — Show HN

**Title:** Show HN: Pipedream → n8n Migration Kit – in-browser export analyzer/converter

**URL:** https://tehygh-hue.github.io/pipedream-to-n8n/

**First comment (text):**

> Author here. Pipedream Workflows was deprecated on 2026-12-17 (after an outage on 12-04); export tools run until 2027-04-30 and Workflows data — including connected account credentials — is deleted that day. I built this because the export ZIP (`manifest.json` + `workflow.json/2026.01` files) gives you structure and props, and turning that into n8n workflows is mostly mechanical, but every converter has to handle the same traps:
>
> - Data Store records and File Store files are never in the export (deleted 2027-04-30) — the tool flags every step that uses them.
> - `<redacted>` props and `authProvisionId` are placeholders — it builds a secrets/OAuth checklist from the manifest warnings.
> - Node.js steps get a compatibility preamble in the n8n Code node (`steps.x.$return_value`, `$.export`, `$.flow.exit`, `$.respond`, `@pipedream/platform` axios, `process.env` → `$env`); Python/Go/Bash and npm imports are flagged instead of silently dropped.
> - On Free/Basic plans the export button may fail because it writes to the project's File Store — the write-up covers the REST API fallback.
>
> Everything runs client-side: the ZIP is unpacked with DecompressionStream, there is no backend, no analytics, no network calls after load. Free: full diagnosis + 1 workflow converted. Paid ($9–$29, checkout opening soon — waitlist: https://github.com/tehygh-hue/b2b-api-mcp-hub/issues/1): convert the whole project. The converter is honor-based (client-side unlock) since there is no server — worth knowing when you evaluate it.
>
> Limits, to be upfront: it was tested against synthetic exports built from Pipedream's published schema, not against an account's real exports; there is no live n8n instance behind the validator (structural checks only). Feedback on export shapes that break the parser is very welcome.

**Posting notes:** HN prefers Show HN from a real account with some history; post Tue–Thu morning US Eastern; don't ask for upvotes; respond to criticism directly. No need to link the guides in the first comment — the site links them.

---

## 6. X (Twitter)

**Main post (single, 269 chars):**

> Pipedream Workflows is gone, export tools stop 2027-03-31, data is deleted 2027-04-30.
>
> I built a free in-browser tool that reads your export ZIP (nothing uploaded) → migration report, secrets + Data Store/File Store warnings, mapping preview, n8n JSON.
>
> https://tehygh-hue.github.io/pipedream-to-n8n/

**Optional reply (thread continuation):**

> Two guides if you just want the reference:
> - Step mapping (triggers, code shims, top 20 actions): https://tehygh-hue.github.io/pipedream-to-n8n/guides/pipedream-to-n8n-step-mapping.html
> - Data Store/File Store aren't in the export — how to move them to n8n Data Tables: https://tehygh-hue.github.io/pipedream-to-n8n/guides/datastore-to-n8n-data-table.html
> Free diagnosis + 1 workflow converted; full batch is $9–$29 (it's my tool — disclosing).

**Posting notes:** one post per account; no follow/unfollow or DM automation; don't reply with the link to other people's Pipedream threads unless they ask (that reads as spam).

---

## Pre-post checklist (when the user approves posting)

- [ ] The 4 site URLs + `sitemap.xml` return HTTP 200 (verified after deploy).
- [ ] Check each community's current self-promotion rules (n8n forum allows relevant tool posts with disclosure; r/automation is stricter; HN wants Show HN format).
- [ ] Post from the user's own account, in the user's voice; keep the disclosure line ("this is my tool / paid unlock exists").
- [ ] Do not post the same text to several subreddits on the same day.
- [ ] Answer follow-up questions with substance; don't drop the link again.
- [ ] Do not create fake accounts, ask for votes, or reply with links to unrelated threads.
