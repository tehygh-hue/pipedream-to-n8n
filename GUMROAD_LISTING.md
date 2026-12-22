# Gumroad listing drafts — Pipedream → n8n Full Batch Converter

> Status: **published 2026-12-22** on `https://tehygh2.gumroad.com`:
> - $9 (1–10 workflows): https://tehygh2.gumroad.com/l/pipedream-to-n8n-batch-1-10
> - $19 (11–50 workflows): https://tehygh2.gumroad.com/l/pipedream-to-n8n-batch-11-50
> - $29 (Unlimited): https://tehygh2.gumroad.com/l/pipedream-to-n8n-unlimited
>
> The unlock code is in each product's Content and Receipt message; `index.html` pricing card links to all three.
>
> Store: `https://tehygh2.gumroad.com` (existing, owned by `tehygh@gmail.com`; fees 10% + $0.50 + 2.9% + $0.30; weekly payout, $100 minimum).
> Unlock code for this release: **`PD2N8N-FULL-2026`** (honor-based client-side check; hash lives in `assets/engine.js`).
> Independent tool — **not affiliated with Pipedream, Workday, or n8n.**

---

## Product 1 — $9 (1–10 workflows)

**Name:** Pipedream → n8n Full Batch Converter (1–10 workflows)

**Subtitle / summary (Gumroad 140-char description):**
Convert your whole Pipedream Workflows export to n8n-ready JSON — in your browser. Unlock code for the free web tool. No upload.

**Description (paste into Gumroad):**

> **Pipedream Workflows shuts down. Get every workflow out — without uploading your export anywhere.**
>
> Pipedream Workflows was deprecated on 2026-12-17. Export tools are available until 2027-04-30, and all Workflows data is permanently deleted on 2027-04-30 (Zapier's blog says the export deadline is 2027-03-31 — treat March as the safe cutoff).
>
> This purchase gives you an **unlock code for the free browser tool** at
> https://tehygh-hue.github.io/pipedream-to-n8n/
>
> The free tool already shows you the full migration report for every workflow. The unlock code lets you convert **all of them** — still 100% inside your browser, with zero uploads.
>
> **What the tool gives you**
> - 📊 Traffic-light difficulty report per workflow + manual-effort estimate
> - 🗺️ Step-by-step mapping preview: Pipedream trigger/step → n8n node
> - 🔐 Secrets & OAuth checklist (from `manifest.json` warnings, `<redacted>` props, connected accounts, env vars)
> - ⚠️ npm / Python / Go / Bash dependency warnings (things n8n Cloud can't run as-is)
> - 🚨 **Data Store & File Store gap warnings** — these are NOT in the Pipedream export and most converters don't flag them
> - 📦 Project kit ZIP: one n8n workflow JSON per workflow, `CHECKLIST.md`, `REPORT.md`, `import-to-n8n.mjs`, `import-to-n8n.sh`
>
> **What converts**
> - HTTP triggers → Webhook (+ Respond to Webhook when `$.respond` is used)
> - Schedule cron / intervals → Schedule Trigger (timezone aware)
> - Form, Email and common app-event source triggers
> - If/else, Switch, Filter, Delay/Wait
> - Node.js code → Code node with a generated Pipedream shim (`steps.*`, `$.export`, `$.flow.exit`, `$.respond`, `@pipedream/platform` axios, `process.env`, `this.props`)
> - ~20 common registry actions → native n8n nodes (Slack, Google Sheets, Gmail, HTTP Request, Airtable, OpenAI, Telegram, Discord, Email SMTP, Twilio, Google Calendar, GitHub Issues, …); everything else becomes an HTTP Request placeholder with your original configured props preserved in the node notes
>
> **What it can't do automatically (and says so)**
> Python, Go and Bash steps, arbitrary npm packages, Data Store records, File Store files, private multi-file components and unusual control-flow rules are flagged and preserved as TODOs / placeholder nodes. Nothing is silently dropped.
>
> **How it works**
> 1. Buy this listing — your receipt/receipt note contains the unlock code (`PD2N8N-FULL-2026`).
> 2. Open https://tehygh-hue.github.io/pipedream-to-n8n/ and drop your `project_export-*.zip` (or GitHub Sync ZIP / workflow JSON).
> 3. Paste the unlock code → **Download full kit (.zip)**.
>
> **Privacy:** no account, no server upload, no analytics. The page is a static HTML/JS app — your export is parsed on your device.
>
> **Not affiliated with Pipedream, Workday, or n8n.** Pipedream, Workday and n8n are trademarks of their respective owners. Always review and test converted workflows before production use.

**Content / file to attach (optional):** a short `README-unlock.txt` containing the same 3 steps + the unlock code. Gumroad also has a "Content" field delivered after purchase — put the code there.

**Cover copy (for the Gumroad cover image):**
Pipedream → n8n · Full Batch Converter · 100% in your browser · $9 (1–10 workflows)

**Tags:** pipedream, n8n, workflow automation, migration, no-code, developer tools

---

## Product 2 — $19 (11–50 workflows)

**Name:** Pipedream → n8n Full Batch Converter (11–50 workflows)

**Description:** same as Product 1, with these changes:
- First line: "Converting a whole Pipedream project (11–50 workflows)?"
- Pricing line: "$19 — 11–50 workflows."
- Add: "Large project tip: Pipedream's export ZIP is limited to 500 workflows or 256 MB per project. If a workflow is listed as `skipped_export_limit`, move it to another project and export again."
- Everything else identical.

**Cover copy:** Pipedream → n8n · Full Batch Converter · 11–50 workflows · $19

---

## Product 3 (optional) — $29 unlimited

**Name:** Pipedream → n8n Full Batch Converter (Unlimited)

**Description:** same as Product 1, pricing line "$29 — unlimited workflows, every project in your workspace."
(51+ workflows can alternatively be priced as $1/workflow — mention "51+ workflows? The $29 unlimited tier is cheaper from 51 workflows upward.")

---

## Korean operator notes (for 이용균 님 / @leeyonggyun9)

- **등록 위치:** `tehygh2.gumroad.com` (이미 200 확인). 새 상품은 Draft → Published. 가격 $9 / $19 / (선택) $29.
- **영수증에 언락코드 넣기:** Gumroad 상품의 *Content*에 `Unlock code: PD2N8N-FULL-2026`를 적고, 구매 후 화면/영수증 이메일에 노출되는지 결제 없이 미리보기로 확인한다. 코드 바꾸려면 `assets/engine.js`의 `UNLOCK_HASH`를 새 코드의 FNV-1a 32-bit 값으로 바꾸고 README·테스트 문구도 수정한다.
- **사이트 CTA 교체 위치:** `index.html`의 pricing 카드 안 `<a href="https://tehygh2.gumroad.com">` → 상품 URL로 교체. "listing is being published…" 문구도 업데이트.
- **금액 한계:** 정적 페이지 언락은 명예 기반(서버 검증 없음)이다. 경쟁 3곳(workflowexit·moveworkflows·migrateflows)도 같은 구조다.
- **n8n 제휴(30%·12개월):** 아직 신청 전. https://n8n.io/affiliates/ → PartnerStack, PayPal 지급, 최소 €100, 결제 광고 금지. 승인되면 `index.html`의 `https://n8n.io/cloud/` 링크를 제휴 링크로 바꾸고 "plain n8n page today" 문구 삭제.
- **확인 못 한 것:** 실제 n8n 인스턴스 임포트(이 환경에 n8n/Docker 없음), 실제 Pipedream 계정 export 파일(합성 샘플로 대체 검증), Gumroad 전환율.
- **배포 전 체크:** README의 "Pending launch steps" 참고. 외부 커뮤니티 게시(글/댓글/포스팅)는 이용균 님 승인 없이 하지 않는다.

---

## Launch / distribution checklist (pending — needs user's go-ahead)

- [ ] Publish Product 1 ($9) and Product 2 ($19) on tehygh2.gumroad.com; put unlock code in Content.
- [ ] Replace Gumroad CTA links + text in `index.html` with the live product URLs.
- [ ] Apply to n8n Cloud affiliate program (https://n8n.io/affiliates/), then swap the cloud link to the affiliate URL.
- [ ] Reply in n8n community threads (free tool, no link spam):
  - https://community.n8n.io/t/moving-off-pipedream-workflows-before-31-march-2027-what-maps-to-what-in-n8n/320920 (2026-10-12)
  - https://community.n8n.io/t/pipedream-n8n-migration-gotchas-what-s-omitted-from-the-export-how-to-catch-silent-behavioral-drift/331940 (2026-11-30)
- [ ] Post to Reddit r/n8n, r/automation; Show HN; X (Pipedream/n8n keywords) — only with the user's consent.
- [ ] Publish guide pages (SEO): "Pipedream export on Free/Basic plan", "Pipedream Data Store export → n8n Data Table", "Pipedream → n8n step mapping".
- [ ] Day 2 (optional): Data Store → CSV/SQLite converter, API-pull helper for Free/Basic plans, non-n8n targets (Cloudflare Workers etc.).
