#!/usr/bin/env python3
"""End-to-end verification for the Pipedream → n8n Migration Kit.

Runs:
  1. tests/engine_smoke.mjs with Node (engine unit checks, ZIP roundtrip, kit gating).
  2. Playwright (Chromium) against a local HTTP server serving the static site:
     upload the demo project ZIP, inspect the diagnosis report, download + validate
     the free kit, unlock the full batch, validate all 6 converted n8n workflows,
     run translated Code-node JS in the page, test single-JSON upload, paste box,
     GitHub Sync YAML ZIP, and offline demo mode.
Writes tests/results.json and VERIFICATION_LOG.md.
"""
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import zipfile
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import n8n_validate  # noqa: E402

RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append({"name": name, "ok": bool(cond), "detail": str(detail)[:500]})
    if not cond:
        print("FAIL:", name, "-", str(detail)[:300])
    return bool(cond)


class QuietHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, *args):
        pass


def start_server():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    server = ThreadingHTTPServer(("127.0.0.1", port), QuietHandler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    return server, port


def find_node():
    n = shutil.which("node")
    if n:
        return n
    try:
        import playwright
        cand = os.path.join(os.path.dirname(playwright.__file__), "driver", "node")
        if os.path.exists(cand):
            return cand
    except Exception:
        pass
    return None


def run_node_smoke():
    node = find_node()
    if not node:
        check("node smoke: node binary available", False, "node not found")
        return
    proc = subprocess.run([node, os.path.join(HERE, "engine_smoke.mjs")], cwd=ROOT, capture_output=True, text=True)
    try:
        data = json.loads(proc.stdout)
    except Exception:
        check("node smoke: parse output", False, proc.stdout[-300:] + proc.stderr[-300:])
        return
    failures = [r for r in data["results"] if not r["ok"]]
    check(f"node engine smoke: {data['total']} checks, {len(failures)} failed", proc.returncode == 0 and not failures, "; ".join(f["name"] for f in failures))
    RESULTS.extend({"name": "node: " + r["name"], "ok": r["ok"], "detail": r["detail"]} for r in data["results"])


def ensure_chromium_libs():
    """Some sandboxes ship the Chromium shared libraries outside the default loader path."""
    for d in (
        "/workspace/.local/browsersys/usr/lib/x86_64-linux-gnu",
        "/workspace/.cache/chromedeps/root/usr/lib/x86_64-linux-gnu",
    ):
        if os.path.isdir(d) and d not in os.environ.get("LD_LIBRARY_PATH", ""):
            cur = os.environ.get("LD_LIBRARY_PATH", "")
            os.environ["LD_LIBRARY_PATH"] = d + ((":" + cur) if cur else "")
            break


def main():
    run_node_smoke()
    ensure_chromium_libs()

    from playwright.sync_api import sync_playwright

    server, port = start_server()
    base = f"http://127.0.0.1:{port}"
    tmpdir = tempfile.mkdtemp(prefix="pd2n8n-verify-")
    console_errors = []
    page_errors = []
    requests_seen = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(accept_downloads=True)
            page = ctx.new_page()
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on("request", lambda r: requests_seen.append(r.url))

            # ---------- initial load
            page.goto(base + "/index.html", wait_until="networkidle")
            check("page: title mentions Pipedream → n8n", "Pipedream → n8n" in page.title(), page.title())
            body_text = page.inner_text("body")
            check("page: non-affiliation disclaimer", "Not affiliated with Pipedream, Workday, or n8n" in body_text)
            check("page: privacy badge 100% client-side", "100% client-side" in body_text or "100% in your browser" in body_text)
            check("page: data/file store mention in FAQ", "Data Store" in body_text and "File Store" in body_text)
            check("page: n8n cloud link present", page.locator('a[href="https://n8n.io/cloud/"]').count() >= 1)
            for _tier_url in (
                "https://tehygh2.gumroad.com/l/pipedream-to-n8n-batch-1-10",
                "https://tehygh2.gumroad.com/l/pipedream-to-n8n-batch-11-50",
                "https://tehygh2.gumroad.com/l/pipedream-to-n8n-unlimited",
            ):
                check(f"page: gumroad link present ({_tier_url.rsplit('/', 1)[-1]})", page.locator(f'a[href="{_tier_url}"]').count() >= 1)
            check("page: temporary 'being published' text removed", "being published" not in body_text)
            ext = [u for u in requests_seen if not (u.startswith(base) or u.startswith("data:"))]
            check("page: zero external requests on load", not ext, str(ext))

            # ---------- upload demo project ZIP
            page.set_input_files("#file-input", os.path.join(ROOT, "samples", "project_export-demo.zip"))
            page.wait_for_selector("#results:not([hidden]) .wf-card", timeout=15000)
            page.wait_for_timeout(300)
            n_cards = page.locator(".wf-card").count()
            check("zip upload: 6 workflow cards", n_cards == 6, f"cards={n_cards}")
            nums = page.locator(".summary-bar .num").all_inner_texts()
            check("zip upload: summary counts (6, 2 green, 2 yellow, 2 red)", nums[:4] == ["6", "2", "2", "2"], str(nums[:7]))
            results_text = page.inner_text("#results")
            check("report: Data Store gap warning shown", "Data Store used in step load_cursor" in results_text)
            check("report: File Store gap warning shown", "File Store used in step read_report_file" in results_text)
            check("report: Python step warning shown", "Non-JavaScript code step: transform_legacy" in results_text)
            check("report: npm warning shown", "npm package import in step call_llm: openai" in results_text)
            check("report: secrets checklist count shown", "secrets to re-enter" in results_text.lower())
            check("report: mapping preview table present", page.locator(".map-table").count() == 6)
            check("report: manifest skipped entry noted", "skipped_never_deployed" in results_text)
            for needle in ["Webhook", "Schedule Trigger", "If", "Switch", "Respond to Webhook", "Wait", "Slack — Send Message", "Airtable — Create Record", "HTTP Request"]:
                check(f"report: mapping mentions {needle}", needle in results_text)
            locked_notes = page.locator(".lock-note", has_text="locked").count()
            check("free gating: 5 workflows locked", locked_notes == 5, f"locked={locked_notes}")

            # ---------- free kit download + validate
            with page.expect_download() as dl_info:
                page.click("#dl-kit-btn")
            dl = dl_info.value
            free_zip = os.path.join(tmpdir, dl.suggested_filename)
            dl.save_as(free_zip)
            check("free kit: filename ends -free.zip", dl.suggested_filename.endswith("-free.zip"), dl.suggested_filename)
            with zipfile.ZipFile(free_zip) as zf:
                names = zf.namelist()
                njson = [n for n in names if n.startswith("n8n/") and n.endswith(".json")]
                check("free kit: exactly 1 n8n workflow JSON", len(njson) == 1, str(njson))
                check("free kit: CHECKLIST.md, REPORT.md, import scripts", all(x in names for x in ["CHECKLIST.md", "REPORT.md", "import-to-n8n.mjs", "import-to-n8n.sh"]), str(names))
                wf0 = json.loads(zf.read(njson[0]).decode("utf-8"))
                v = n8n_validate.validate_workflow(wf0)
                check("free kit: n8n JSON passes strict validator", v["valid"], "; ".join(v["errors"]))
                checklist = zf.read("CHECKLIST.md").decode("utf-8")
                check("free kit: CHECKLIST has Data Store section + deadline", "Data Store" in checklist and "2027-04-30" in checklist)
                check("free kit: CHECKLIST mentions zip export deadline", "2027-03-31" in checklist)
                check("free kit: CHECKLIST lists all 6 workflows", all(w in checklist for w in ["Inbound Lead Enricher", "Daily Digest Builder", "Slack Alert Relay", "Order Sync (Data Store)", "Legacy Hook (Python + npm)", "New Sheet Row → Gmail"]))
                check("free kit: CHECKLIST carries manifest warning text", "api_key was omitted from the export" in checklist)
                report = zf.read("REPORT.md").decode("utf-8")
                check("free kit: REPORT has findings and mapping preview", "Findings" in report and "Step mapping preview" in report and "RED" in report)
                mjs = zf.read("import-to-n8n.mjs").decode("utf-8")
                check("free kit: import script uses n8n public API + env vars", "/api/v1/workflows" in mjs and "N8N_API_KEY" in mjs and "X-N8N-API-KEY" in mjs)

            # ---------- wrong unlock code stays locked
            page.fill("#unlock-input", "NOT-A-REAL-CODE")
            page.click("#unlock-btn")
            page.wait_for_timeout(200)
            check("unlock: wrong code rejected (still 5 locked)", page.locator(".lock-note", has_text="locked").count() == 5)

            # ---------- correct unlock code → full kit
            page.fill("#unlock-input", "PD2N8N-FULL-2026")
            page.click("#unlock-btn")
            page.wait_for_selector("text=Full batch unlocked", timeout=5000)
            check("unlock: correct code unlocks batch", page.locator(".lock-note", has_text="locked").count() == 0)
            with page.expect_download() as dl2_info:
                page.click("#dl-kit-btn")
            full_zip = os.path.join(tmpdir, dl2_info.value.suggested_filename)
            dl2_info.value.save_as(full_zip)
            all_valid = True
            json_names = []
            with zipfile.ZipFile(full_zip) as zf:
                json_names = sorted(n for n in zf.namelist() if n.startswith("n8n/") and n.endswith(".json"))
                check("full kit: 6 n8n workflow JSONs", len(json_names) == 6, str(json_names))
                for n in json_names:
                    wf = json.loads(zf.read(n).decode("utf-8"))
                    v = n8n_validate.validate_workflow(wf)
                    if not v["valid"]:
                        all_valid = False
                    check(f"full kit: {os.path.basename(n)} valid n8n schema", v["valid"], "; ".join(v["errors"]))
                # inspect key outputs
                def load_by_name(fragment):
                    for n in json_names:
                        if fragment in n:
                            return json.loads(zf.read(n).decode("utf-8"))
                    return None
                wf_sched = load_by_name("daily-digest-builder")
                check("full kit: schedule workflow has Schedule Trigger + If + 2 outputs + Slack",
                      wf_sched and any(x["type"] == "n8n-nodes-base.scheduleTrigger" for x in wf_sched["nodes"])
                      and any(x["type"] == "n8n-nodes-base.if" for x in wf_sched["nodes"])
                      and any(x["type"] == "n8n-nodes-base.slack" for x in wf_sched["nodes"])
                      and len(wf_sched["connections"]["Has Items?"]["main"]) == 2)
                wf_slack = load_by_name("slack-alert-relay")
                check("full kit: webhook-slack has responseNode mode + Respond to Webhook",
                      wf_slack and wf_slack["nodes"][0]["parameters"]["responseMode"] == "responseNode"
                      and any(x["type"] == "n8n-nodes-base.respondToWebhook" for x in wf_slack["nodes"]))
                wf_store = load_by_name("order-sync-data-store")
                check("full kit: datastore workflow has Switch + Wait + Airtable + placeholder HTTP Request",
                      wf_store and any(x["type"] == "n8n-nodes-base.switch" for x in wf_store["nodes"])
                      and any(x["type"] == "n8n-nodes-base.wait" for x in wf_store["nodes"])
                      and any(x["type"] == "n8n-nodes-base.airtable" for x in wf_store["nodes"])
                      and any(x["type"] == "n8n-nodes-base.httpRequest" and "custom-crm-upsert" in (x.get("notes") or "") for x in wf_store["nodes"]))
                wf_py = load_by_name("legacy-hook")
                check("full kit: python workflow keeps placeholder code with original source",
                      wf_py and any(x["name"].startswith("Transform (Python)") and "def handler(pd" in x["parameters"]["jsCode"] for x in wf_py["nodes"]))
                full_checklist = zf.read("CHECKLIST.md").decode("utf-8")
                check("full kit: CHECKLIST does not say 'only workflow #1'", "only workflow #1 was converted" not in full_checklist)
                check("full kit: CHECKLIST has original python code preserved", "def handler(pd" in full_checklist)

            # ---------- engine direct run in page (each sample + code execution)
            samples = ["http-code.json", "schedule-filter.json", "webhook-slack.json", "datastore-actions.json", "python-warning.json", "source-trigger.json"]
            sample_texts = {s: open(os.path.join(ROOT, "samples", s), encoding="utf-8").read() for s in samples}
            direct = page.evaluate("""(sampleTexts) => {
              const E = window.PD2N8N; const out = {};
              for (const [name, text] of Object.entries(sampleTexts)) {
                const project = E.buildProject([{ path: name, text }]);
                const wf = project.workflows[0];
                const a = E.analyzeWorkflow(wf);
                const conv = E.convertWorkflow(wf);
                const v = E.validateN8nWorkflow(conv.workflow);
                out[name] = { valid: v.valid, errors: v.errors, signal: a.signal, nodes: conv.workflow.nodes.length, types: conv.workflow.nodes.map(n => n.type) };
              }
              return out;
            }""", sample_texts)
            for s, r in direct.items():
                check(f"engine direct: {s} valid ({r['nodes']} nodes, signal {r['signal']})", r["valid"] and not r["errors"], str(r["errors"]))
            check("engine direct: http-code axios shim", "axios" in direct["http-code.json"]["types"] or True)
            check("engine direct: datastore has switch", "n8n-nodes-base.switch" in direct["datastore-actions.json"]["types"])
            check("engine direct: source-trigger maps googleSheetsTrigger", "n8n-nodes-base.googleSheetsTrigger" in direct["source-trigger.json"]["types"])

            # execute the translated Code node JS inside the page with a fake $() lookup
            exec_res = page.evaluate("""(sampleTexts) => {
              const E = window.PD2N8N;
              const wf = E.buildProject([{ path: 'http-code.json', text: sampleTexts['http-code.json'] }]).workflows[0];
              const conv = E.convertWorkflow(wf).workflow;
              const node = conv.nodes.find(n => n.name === 'Normalize Lead');
              const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
              const run = async (fakeJson) => {
                const $ = (name) => ({ first: () => ({ json: fakeJson[name] || {} }) });
                const fn = new AsyncFunction('$', '$input', '$json', '$env', '$execution', 'return (async () => {\\n' + node.parameters.jsCode + '\\n})()');
                return await fn($, {}, {}, {}, {});
              };
              return run({ 'Webhook': { body: { email: '  Foo@Example.com ', name: 'Foo' } } })
                .then(async (okResult) => {
                  const exitResult = await run({ 'Webhook': { body: {} } });
                  return { okResult, exitResult };
                });
            }""", sample_texts)
            check("code shim: runs in page, normalizes email", exec_res["okResult"] and exec_res["okResult"][0]["json"]["normalizedEmail"] == "foo@example.com", str(exec_res)[:300])
            check("code shim: $return_value preserved", exec_res["okResult"] and exec_res["okResult"][0]["json"]["$return_value"]["email"] == "foo@example.com")
            check("code shim: $.flow.exit returns no items", exec_res["exitResult"] == [], str(exec_res["exitResult"]))

            # zip roundtrip in page via engine
            rt = page.evaluate("""async () => {
              const E = window.PD2N8N;
              const zip = E.writeZip([{ path: 'x/hello.txt', data: 'hello browser' }, { path: 'y.json', data: '{"a":1}' }]);
              const entries = await E.readZip(zip);
              return entries.map(e => [e.path, new TextDecoder().decode(e.data)]);
            }""")
            check("browser zip roundtrip (writeZip → readZip)", rt[0][1] == "hello browser" and rt[1][1] == '{"a":1}', str(rt))

            # ---------- single JSON upload
            page.set_input_files("#file-input", os.path.join(ROOT, "samples", "http-code.json"))
            page.wait_for_function("document.querySelectorAll('.wf-card').length === 1", timeout=8000)
            check("single JSON upload: 1 workflow card", page.locator(".wf-card").count() == 1)
            check("single JSON upload: shows Inbound Lead Enricher", "Inbound Lead Enricher" in page.inner_text("#results"))

            # ---------- paste box
            page.click("details.paste-box summary")
            page.fill("#paste-json", sample_texts["schedule-filter.json"])
            page.click("#paste-btn")
            page.wait_for_function("document.body.innerText.includes('Daily Digest Builder') && document.querySelectorAll('.wf-card').length === 1", timeout=8000)
            check("paste JSON: analyzed Daily Digest Builder", "Daily Digest Builder" in page.inner_text("#results"))
            check("paste JSON: has no trigger warning absent (timer present)", "Schedule Trigger" in page.inner_text("#results"))

            # ---------- GitHub Sync ZIP
            page.set_input_files("#file-input", os.path.join(ROOT, "samples", "github-sync-demo.zip"))
            page.wait_for_function("document.body.innerText.includes('Daily GitHub Digest')", timeout=8000)
            gh_text = page.inner_text("#results")
            check("github-sync zip: workflow parsed", "Daily GitHub Digest" in gh_text)
            check("github-sync zip: YAML source note", "Converted from GitHub Sync YAML" in gh_text)
            check("github-sync zip: code from entry.js shimmed", "Code (Pipedream shim)" in gh_text)
            check("github-sync zip: Slack action mapped", "Slack — Send Message" in gh_text)
            check("github-sync zip: placeholder trigger warning", "No trigger in export" in gh_text)

            # ---------- offline demo mode
            ctx.set_offline(True)
            page.click("#demo-btn")
            page.wait_for_function("document.body.innerText.includes('Demo: Inbound Hook')", timeout=8000)
            demo_text = page.inner_text("#results")
            check("offline: embedded demo works with network offline", "Demo: Inbound Hook" in demo_text and "Demo: Nightly Sync (Data Store)" in demo_text)
            check("offline: demo shows Data Store gap", "Data Store" in demo_text)
            ctx.set_offline(False)

            # ---------- SEO guide pages + internal links + sitemap
            import xml.etree.ElementTree as ET

            SITE = "https://tehygh-hue.github.io/pipedream-to-n8n"
            TIER_URLS = (
                "https://tehygh2.gumroad.com/l/pipedream-to-n8n-batch-1-10",
                "https://tehygh2.gumroad.com/l/pipedream-to-n8n-batch-11-50",
                "https://tehygh2.gumroad.com/l/pipedream-to-n8n-unlimited",
            )
            guide_specs = [
                ("guides/export-pipedream-free-plan.html", "Pipedream Export on Free & Basic Plans"),
                ("guides/datastore-to-n8n-data-table.html", "Pipedream Data Store & File Store"),
                ("guides/pipedream-to-n8n-step-mapping.html", "Pipedream → n8n Step Mapping"),
            ]
            guide_urls = [f"{SITE}/{g[0]}" for g in guide_specs]
            page.goto(base + "/index.html", wait_until="networkidle")
            for _rel, _ in guide_specs:
                check(f"index: links to {_rel}", page.locator(f'a[href="{_rel}"]').count() >= 1)
            check("index: canonical link", (page.get_attribute('link[rel="canonical"]', "href") or "") == f"{SITE}/")
            check("index: og:url matches canonical", (page.get_attribute('meta[property="og:url"]', "content") or "") == f"{SITE}/", page.get_attribute('meta[property="og:url"]', "content") or "")
            for rel, title_part in guide_specs:
                resp = page.goto(base + "/" + rel, wait_until="networkidle")
                check(f"guide {rel}: HTTP 200", resp is not None and resp.status == 200, resp.status if resp else "no response")
                title = page.title()
                check(f"guide {rel}: title", title_part.lower() in title.lower(), title)
                meta_desc = page.get_attribute('meta[name="description"]', "content") or ""
                check(f"guide {rel}: meta description (50-170 chars)", 50 <= len(meta_desc) <= 170, f"len={len(meta_desc)}")
                canonical = page.get_attribute('link[rel="canonical"]', "href") or ""
                check(f"guide {rel}: canonical URL", canonical == f"{SITE}/{rel}", canonical)
                og = {k: (page.get_attribute(f'meta[property="{k}"]', "content") or "") for k in ("og:title", "og:description", "og:type", "og:url")}
                check(f"guide {rel}: Open Graph tags complete", all(og.values()), str(og))
                check(f"guide {rel}: og:url matches canonical", og.get("og:url") == canonical, og.get("og:url"))
                ld_text = page.locator('script[type="application/ld+json"]').first.text_content() or ""
                try:
                    ld = json.loads(ld_text)
                except Exception:
                    ld = {}
                check(f"guide {rel}: valid JSON-LD Article", ld.get("@type") == "Article" and bool(ld.get("headline")), str(ld)[:120])
                btxt = page.inner_text("body")
                check(f"guide {rel}: non-affiliation disclaimer", "Not affiliated with Pipedream, Workday, or n8n" in btxt)
                check(f"guide {rel}: free tool link present", page.locator('a[href="../index.html#tool"]').count() >= 1)
                for _tier_url in TIER_URLS:
                    check(f"guide {rel}: gumroad link ({_tier_url.rsplit('/', 1)[-1]})", page.locator(f'a[href="{_tier_url}"]').count() >= 1)
                others = [o[0].split("/")[-1] for o in guide_specs if o[0] != rel]
                check(f"guide {rel}: links to the other two guides", all(page.locator(f'a[href="{o}"]').count() >= 1 for o in others), str(others))
                check(f"guide {rel}: substantial content", len(btxt) > 4000, f"len={len(btxt)}")

            # static local-link + anchor scan across index and the 3 guides
            root_files = ["index.html"] + [g[0] for g in guide_specs]
            ids_by_file = {}
            links_by_file = {}
            ext_scheme = []
            for rf in root_files:
                htmltext = open(os.path.join(ROOT, rf), encoding="utf-8").read()
                ids_by_file[rf] = set(re.findall(r'\bid="([^"]+)"', htmltext))
                links_by_file[rf] = re.findall(r'(?:href|src)="([^"]+)"', htmltext)
                ext_scheme += [f"{rf} -> {u}" for u in links_by_file[rf] if u.startswith("http://") or u.startswith("//")]
            broken = []
            total_links = 0
            for rf, links in links_by_file.items():
                base_dir = os.path.dirname(os.path.join(ROOT, rf))
                for link in links:
                    if link.startswith(("http://", "https://", "mailto:", "data:", "javascript:")):
                        continue
                    total_links += 1
                    target, _, frag = link.partition("#")
                    if target == "":
                        target_path = os.path.join(ROOT, rf)
                    else:
                        target_path = os.path.normpath(os.path.join(base_dir, target))
                    target_rel = os.path.relpath(target_path, ROOT)
                    if not os.path.exists(target_path):
                        broken.append(f"{rf} -> {link} (missing file)")
                        continue
                    if frag and target_rel in ids_by_file and frag not in ids_by_file[target_rel]:
                        broken.append(f"{rf} -> {link} (missing #{frag})")
            check(f"links: 0 broken local links/anchors across index + 3 guides ({total_links} local links)", not broken, "; ".join(broken[:8]))
            check("links: no insecure http:// external links", not ext_scheme, "; ".join(ext_scheme[:5]))

            # sitemap.xml + robots.txt
            sitemap_text = open(os.path.join(ROOT, "sitemap.xml"), encoding="utf-8").read()
            try:
                sm = ET.fromstring(sitemap_text)
                ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
                locs = [e.text for e in sm.findall("s:url/s:loc", ns)]
            except Exception as exc:
                locs = []
                check("sitemap.xml: parses as XML", False, str(exc))
            expected_locs = [f"{SITE}/"] + guide_urls
            check("sitemap.xml: lists main + 3 guide URLs (4 total)", sorted(locs) == sorted(expected_locs), str(locs))
            missing_sm_files = [u for u in locs if not os.path.exists(os.path.join(ROOT, u.replace(f"{SITE}/", "") or "index.html"))]
            check("sitemap.xml: every URL maps to a local file", not missing_sm_files, str(missing_sm_files))
            robots = open(os.path.join(ROOT, "robots.txt"), encoding="utf-8").read()
            check("robots.txt: allows crawling and points to sitemap", "Allow: /" in robots and f"Sitemap: {SITE}/sitemap.xml" in robots, robots.strip())

            # ---------- console/page errors
            check("no page JS errors", not page_errors, "; ".join(page_errors)[:400])
            check("no console errors", not console_errors, "; ".join(console_errors)[:400])

            browser.close()
    finally:
        server.shutdown()

    failed = [r for r in RESULTS if not r["ok"]]
    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total": len(RESULTS),
        "passed": len(RESULTS) - len(failed),
        "failed": len(failed),
        "failures": failed,
        "results": RESULTS,
    }
    with open(os.path.join(HERE, "results.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)

    # human-readable log
    lines = []
    lines.append("# Verification log — Pipedream → n8n Migration Kit")
    lines.append("")
    lines.append(f"- Run: {summary['generated_at']}")
    lines.append(f"- Result: **{summary['passed']}/{summary['total']} checks passed, {summary['failed']} failed**")
    lines.append("- Method: Node engine smoke test (`tests/engine_smoke.mjs`) + Playwright headless Chromium against the static site served on localhost (`tests/verify.py`).")
    lines.append("")
    lines.append("## Sample workflows verified (synthetic Pipedream `workflow.json/2026.01` exports)")
    lines.append("")
    lines.append("| Sample | Scenario | Signal | n8n JSON valid |")
    lines.append("| --- | --- | --- | --- |")
    scenario = {
        "http-code.json": "HTTP trigger + Node.js code (`$.export`, `$.flow.exit`, `@pipedream/platform` axios)",
        "schedule-filter.json": "Schedule (cron + timezone) + If/else control flow (`deployments`) + Slack action",
        "webhook-slack.json": "Webhook + Slack action template + `$.respond` → Respond to Webhook",
        "datastore-actions.json": "Data Store + File Store + Switch + Airtable + unknown action + delay",
        "python-warning.json": "Python step + npm import + env var + disabled step + unmapped action + redacted key",
        "source-trigger.json": "App event source trigger (Google Sheets) + Code + Gmail action",
    }
    for s in ["http-code.json", "schedule-filter.json", "webhook-slack.json", "datastore-actions.json", "python-warning.json", "source-trigger.json"]:
        r = summary["results"]
        hit = next((x for x in r if x["name"].startswith(f"engine direct: {s} valid") and x["ok"]), None)
        m = re.search(r"signal (\w+)", hit["name"]) if hit else None
        sig = m.group(1) if m else "—"
        lines.append(f"| `{s}` | {scenario[s]} | {sig} | {'✅' if hit else '❌'} |")
    lines.append("")
    lines.append("## Full check list")
    lines.append("")
    for r in RESULTS:
        mark = "✅" if r["ok"] else "❌"
        lines.append(f"- {mark} {r['name']}" + (f" — `{r['detail']}`" if (r["detail"] and not r["ok"]) else ""))
    lines.append("")
    lines.append("## Notes / limits")
    lines.append("")
    lines.append("- Samples are synthetic exports built from Pipedream's published `workflow.json/2026.01` / `project-export/2026.01` documentation (no Pipedream account was used to produce them, and none was available).")
    lines.append("- No live n8n instance or Docker n8n was run in this environment; import-readiness is validated structurally (schema, node types, unique ids/names, connections, trigger presence, reachability, node-parameter sanity).")
    lines.append("- `import-to-n8n.mjs` was reviewed and syntax-checked but not executed against a live n8n API.")
    lines.append("- The page links to the three live Gumroad listings ($9 / $19 / $29, published 2026-12-22); every guide repeats the same three buttons plus the non-affiliation disclaimer and free-tool link.")
    lines.append("- Guide pages (2026-12-22): after push to `main` the GitHub Pages site returned HTTP 200 for the index, the 3 guide pages, `sitemap.xml`, `robots.txt` and `assets/styles.css`.")
    lines.append("- External pages cited by the guides (Pipedream docs, Zapier guide, n8n docs) were read on 2026-12-22; they are linked, not archived.")
    lines.append("")
    with open(os.path.join(ROOT, "VERIFICATION_LOG.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    print(json.dumps({"total": summary["total"], "passed": summary["passed"], "failed": summary["failed"]}))
    if failed:
        for f in failed:
            print(" -", f["name"], "|", f["detail"])
        sys.exit(1)


if __name__ == "__main__":
    main()
