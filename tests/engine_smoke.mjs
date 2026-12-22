#!/usr/bin/env node
// Node.js smoke test for the engine (Node 18+). Independent of Playwright.
// Run: node tests/engine_smoke.mjs [path-to-engine.js]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const require = createRequire(import.meta.url);
const E = require(process.argv[2] || join(root, 'assets', 'engine.js'));

const SAMPLES = ['http-code.json', 'schedule-filter.json', 'webhook-slack.json', 'datastore-actions.json', 'python-warning.json', 'source-trigger.json'];
const results = [];
let failed = 0;

function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail: detail || '' });
  if (!cond) { failed++; console.error('FAIL', name, detail || ''); }
}

// 1) ZIP roundtrip (writeZip → readZip)
{
  const zip = E.writeZip([{ path: 'a/hello.txt', data: 'hello pipedream' }, { path: 'b.json', data: '{"ok":true}' }]);
  const entries = await E.readZip(zip);
  const names = entries.map((e) => e.path).sort();
  const text = new TextDecoder().decode(entries.find((e) => e.path === 'a/hello.txt').data);
  check('zip roundtrip paths', JSON.stringify(names) === JSON.stringify(['a/hello.txt', 'b.json']), JSON.stringify(names));
  check('zip roundtrip content', text === 'hello pipedream', text);
}

// 2) Each sample: project → analyze → convert → validate
for (const f of SAMPLES) {
  const text = readFileSync(join(root, 'samples', f), 'utf8');
  const project = E.buildProject([{ path: f, text }]);
  const wf = project.workflows[0];
  check(`${f}: parsed as 1 workflow`, project.workflows.length === 1, `got ${project.workflows.length}`);
  const a = E.analyzeWorkflow(wf);
  const conv = E.convertWorkflow(wf);
  const v = E.validateN8nWorkflow(conv.workflow);
  check(`${f}: n8n JSON valid`, v.valid, v.errors.join('; '));
  check(`${f}: has trigger node`, conv.workflow.nodes.some((n) => E.isTriggerNode(n)));
  check(`${f}: analyze has rows`, a.rows.length > 0);
  check(`${f}: analyze has signal`, ['green', 'yellow', 'red'].includes(a.signal), a.signal);
  // no leftover Pipedream-only tokens in generated JS code
  for (const n of conv.workflow.nodes) {
    if (n.type === 'n8n-nodes-base.code') {
      const code = n.parameters.jsCode;
      if (!code.startsWith('// TODO: Pipedream')) {
        const bodyPart = code.split('// --- end shim ---')[1] || code;
        check(`${f}: ${n.name} user body has no bare $.`, !/(^|[^\w$])\$\./.test(bodyPart.replace(/__pd\$\./g, '')));
        check(`${f}: ${n.name} user body has no process.env`, !/process\.env/.test(bodyPart));
      }
    }
  }
  // expected specifics
  if (f === 'http-code.json') {
    check('http-code: Webhook node', conv.workflow.nodes[0].type === 'n8n-nodes-base.webhook');
    check('http-code: axios shim present', conv.workflow.nodes.some((n) => n.parameters.jsCode && n.parameters.jsCode.includes('__pdAxios')));
  }
  if (f === 'schedule-filter.json') {
    const types = conv.workflow.nodes.map((n) => n.type);
    check('schedule-filter: scheduleTrigger', types.includes('n8n-nodes-base.scheduleTrigger'));
    check('schedule-filter: If node', types.includes('n8n-nodes-base.if'));
    check('schedule-filter: Slack mapped', types.includes('n8n-nodes-base.slack'));
    const ifNode = conv.workflow.nodes.find((n) => n.type === 'n8n-nodes-base.if');
    check('schedule-filter: If has 2 outputs', conv.workflow.connections[ifNode.name].main.length === 2);
    check('schedule-filter: cron preserved', JSON.stringify(conv.workflow.nodes[0].parameters).includes('0 9 * * 1-5'));
  }
  if (f === 'webhook-slack.json') {
    const wh = conv.workflow.nodes.find((n) => n.type === 'n8n-nodes-base.webhook');
    check('webhook-slack: responseMode responseNode', wh.parameters.responseMode === 'responseNode');
    check('webhook-slack: respondToWebhook node', conv.workflow.nodes.some((n) => n.type === 'n8n-nodes-base.respondToWebhook'));
    const slack = conv.workflow.nodes.find((n) => n.type === 'n8n-nodes-base.slack');
    check('webhook-slack: slack template converted', String(slack.parameters.text).includes("$('Format Alert')"), slack.parameters.text);
  }
  if (f === 'datastore-actions.json') {
    const types = conv.workflow.nodes.map((n) => n.type);
    check('datastore: switch node', types.includes('n8n-nodes-base.switch'));
    check('datastore: airtable mapped', types.includes('n8n-nodes-base.airtable'));
    check('datastore: delay → wait', types.includes('n8n-nodes-base.wait'));
    check('datastore: unknown action placeholder', conv.workflow.nodes.some((n) => n.type === 'n8n-nodes-base.httpRequest' && /custom-crm-upsert/.test(n.notes || '')));
    check('datastore: Data Store finding', a.findings.some((x) => x.severity === 'red' && /Data Store/.test(x.title)));
    check('datastore: File Store finding', a.findings.some((x) => x.severity === 'red' && /File Store/.test(x.title)));
  }
  if (f === 'python-warning.json') {
    check('python: python placeholder', conv.workflow.nodes.some((n) => n.name.includes('Transform (Python)') && n.parameters.jsCode.startsWith('// TODO: Pipedream')));
    check('python: npm finding', a.findings.some((x) => /npm package/.test(x.title) && /openai/.test(x.title)));
    check('python: env finding', a.findings.some((x) => /Environment variable/.test(x.title) && /OPENAI_API_KEY/.test(x.title)));
    check('python: disabled step skipped', !conv.workflow.nodes.some((n) => /Old Debug/.test(n.name)));
  }
  if (f === 'source-trigger.json') {
    check('source-trigger: Google Sheets Trigger', conv.workflow.nodes.some((n) => n.type === 'n8n-nodes-base.googleSheetsTrigger'));
    check('source-trigger: Gmail mapped', conv.workflow.nodes.some((n) => n.type === 'n8n-nodes-base.gmail'));
  }
}

// 3) Project ZIP: manifest, skipped entries, warnings, gating
{
  const files = ['manifest.json', ...SAMPLES].map((f) => ({ path: f, text: readFileSync(join(root, 'samples', f), 'utf8') }));
  const project = E.buildProject(files);
  check('project: 6 workflows', project.workflows.length === 6, String(project.workflows.length));
  check('project: 1 skipped manifest entry', project.skipped.length === 1 && project.skipped[0].status === 'skipped_never_deployed');
  check('project: manifest warning attached', project.workflows.find((w) => w.name === 'Inbound Lead Enricher').manifestWarnings.length === 1);
  const free = E.buildOutputs(project, { unlocked: false });
  check('free kit: 1 n8n json', free.files.filter((f) => /^n8n\/.*\.json$/.test(f.path)).length === 1);
  check('free kit: has CHECKLIST/REPORT/import script', ['CHECKLIST.md', 'REPORT.md', 'import-to-n8n.mjs', 'import-to-n8n.sh'].every((n) => free.files.some((f) => f.path === n)));
  const full = E.buildOutputs(project, { unlocked: true });
  const jsonFiles = full.files.filter((f) => /^n8n\/.*\.json$/.test(f.path));
  check('full kit: 6 n8n json', jsonFiles.length === 6, String(jsonFiles.length));
  for (const jf of jsonFiles) {
    const v = E.validateN8nWorkflow(JSON.parse(jf.data));
    check(`full kit ${jf.path} valid`, v.valid, v.errors.join('; '));
  }
  // full kit zip roundtrip through readZip
  const zip = E.writeZip(full.files);
  const entries = await E.readZip(zip);
  check('full kit zip contains 6 workflows', entries.filter((e) => /^n8n\/.*\.json$/.test(e.path)).length === 6);
}

// 4) Unlock hash
check('unlock: accepts PD2N8N-FULL-2026', E.verifyUnlock('PD2N8N-FULL-2026') === true);
check('unlock: rejects wrong code', E.verifyUnlock('WRONG-CODE') === false);

// 5) GitHub Sync YAML
{
  const yaml = readFileSync(join(root, 'samples', 'github-sync-sample', 'workflow.yaml'), 'utf8');
  const entry = readFileSync(join(root, 'samples', 'github-sync-sample', 'fetch_issues', 'entry.js'), 'utf8');
  const project = E.buildProject([
    { path: 'pipedream-sync-sample/workflow.yaml', text: yaml },
    { path: 'pipedream-sync-sample/fetch_issues/entry.js', text: entry },
  ]);
  check('yaml: parsed workflow', project.workflows.length === 1, String(project.workflows.length));
  if (project.workflows.length) {
    const wf = project.workflows[0];
    check('yaml: name', wf.name === 'Daily GitHub Digest', wf.name);
    const conv = E.convertWorkflow(wf);
    const v = E.validateN8nWorkflow(conv.workflow);
    check('yaml: converted valid', v.valid, v.errors.join('; '));
    check('yaml: has placeholder manual trigger', conv.workflow.nodes.some((n) => n.type === 'n8n-nodes-base.manualTrigger'));
    check('yaml: code from entry.js shimmed', conv.workflow.nodes.some((n) => n.type === 'n8n-nodes-base.code' && n.parameters.jsCode.includes('__pdProps.repo')));
    check('yaml: slack mapped', conv.workflow.nodes.some((n) => n.type === 'n8n-nodes-base.slack'));
  }
}

console.log(JSON.stringify({ total: results.length, failed, results }, null, 2));
process.exit(failed ? 1 : 0);
