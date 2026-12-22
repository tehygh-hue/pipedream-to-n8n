/* Pipedream → n8n Migration Kit — UI wiring (client-side only, zero network calls) */
(function () {
  'use strict';
  var E = window.PD2N8N;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var state = { project: null, unlocked: false, sourceLabel: '' };

  var TEXT_EXT = /\.(json|ya?ml|js|mjs|cjs|ts|txt|md|csv|py|go|sh|log)$/i;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function showError(msg) {
    var box = document.getElementById('error-box');
    box.textContent = msg;
    box.hidden = false;
  }
  function clearError() {
    var box = document.getElementById('error-box');
    box.hidden = true;
    box.textContent = '';
  }
  function downloadBlob(data, filename, mime) {
    var blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 800);
  }

  // ---------------------------------------------------------------- inputs

  function decodeText(u8) {
    try { return new TextDecoder('utf-8', { fatal: false }).decode(u8); } catch (e) { return ''; }
  }

  function isTextPath(p) { return TEXT_EXT.test(p); }

  async function readUploadedFile(file) {
    var buf = await file.arrayBuffer();
    var name = file.name || 'file';
    var out = [];
    if (/\.zip$/i.test(name)) {
      var entries = await E.readZip(new Uint8Array(buf));
      entries.forEach(function (ent) {
        if (isTextPath(ent.path)) out.push({ path: ent.path, text: decodeText(ent.data) });
      });
      return { files: out, label: name + ' (' + entries.length + ' entries)' };
    }
    if (isTextPath(name) || !/\./.test(name)) {
      out.push({ path: E.normalizePath(name), text: decodeText(new Uint8Array(buf)) });
      return { files: out, label: name };
    }
    throw new Error('Unsupported file type: ' + name + ' (use a ZIP, JSON, YAML or JS/text file).');
  }

  function filesFromPastedJson(text) {
    var obj = JSON.parse(text);
    var files = [];
    if (obj && Array.isArray(obj.workflows) && obj.workflows.length && typeof obj.workflows[0] === 'object' && (obj.workflows[0].steps || obj.workflows[0].triggers)) {
      obj.workflows.forEach(function (w, i) {
        files.push({ path: (w.name ? E.slugify(w.name) : 'workflow-' + (i + 1)) + '.json', text: JSON.stringify(w) });
      });
    } else if (obj && Array.isArray(obj.steps) || obj && Array.isArray(obj.triggers)) {
      files.push({ path: 'pasted-workflow.json', text: JSON.stringify(obj) });
    } else {
      throw new Error('That JSON does not look like a Pipedream workflow (expected `steps` or `triggers`).');
    }
    return files;
  }

  async function runFiles(files, label) {
    clearError();
    if (!files.length) { showError('No readable workflow files found in the upload.'); return; }
    try {
      var project = E.buildProject(files);
      if (!project.workflows.length && !project.skipped.length) {
        var details = project.parseErrors.map(function (e) { return e.path + ': ' + e.error; }).join(' | ');
        showError('No Pipedream workflows were found in these files.' + (details ? ' ' + details : ' Use a project_export ZIP (manifest.json + workflow JSON files), a GitHub Sync YAML, or a workflow JSON with `steps` / `triggers`.'));
        return;
      }
      project.workflows.forEach(function (wf) { wf.analysis = E.analyzeWorkflow(wf); });
      state.project = project;
      state.sourceLabel = label || '';
      renderFileList(files, label);
      renderResults();
    } catch (err) {
      showError('Could not process the upload: ' + (err && err.message ? err.message : String(err)));
    }
  }

  function renderFileList(files, label) {
    var list = document.getElementById('file-list');
    list.innerHTML = '';
    files.slice(0, 50).forEach(function (f) {
      var d = document.createElement('div');
      d.className = 'file-chip';
      d.innerHTML = '<span>' + esc(f.path) + '</span><span class="ok">read locally</span>';
      list.appendChild(d);
    });
    if (files.length > 50) {
      var more = document.createElement('div');
      more.className = 'file-chip';
      more.innerHTML = '<span>… +' + (files.length - 50) + ' more files</span><span class="ok">read locally</span>';
      list.appendChild(more);
    }
  }

  // ---------------------------------------------------------------- results

  function signalLabel(s) { return s === 'green' ? '🟢 Green' : s === 'yellow' ? '🟡 Yellow' : '🔴 Red'; }

  function renderResults() {
    var container = document.getElementById('results');
    var project = state.project;
    if (!project) { container.hidden = true; container.innerHTML = ''; return; }
    container.hidden = false;

    var wfs = project.workflows;
    var green = wfs.filter(function (w) { return w.analysis.signal === 'green'; }).length;
    var yellow = wfs.filter(function (w) { return w.analysis.signal === 'yellow'; }).length;
    var red = wfs.filter(function (w) { return w.analysis.signal === 'red'; }).length;
    var totalSecrets = 0, totalAccounts = 0, totalData = 0, totalFile = 0, totalNpm = 0;
    wfs.forEach(function (w) {
      var c = w.analysis.counts;
      totalSecrets += c.secrets; totalAccounts += c.accounts; totalData += c.dataStore; totalFile += c.fileStore; totalNpm += c.npmPackages;
    });

    var html = '<div class="results-inner">';
    html += '<div class="summary-bar">' +
      '<div class="stat"><div class="num">' + wfs.length + '</div><div class="lbl">workflows found</div></div>' +
      '<div class="stat green"><div class="num">' + green + '</div><div class="lbl">🟢 green</div></div>' +
      '<div class="stat yellow"><div class="num">' + yellow + '</div><div class="lbl">🟡 yellow</div></div>' +
      '<div class="stat red"><div class="num">' + red + '</div><div class="lbl">🔴 red</div></div>' +
      '<div class="stat"><div class="num">' + totalSecrets + '</div><div class="lbl">secrets to re-enter</div></div>' +
      '<div class="stat"><div class="num">' + totalAccounts + '</div><div class="lbl">accounts to reconnect</div></div>' +
      '<div class="stat ' + (totalData + totalFile ? 'red' : '') + '"><div class="num">' + (totalData + totalFile) + '</div><div class="lbl">Data/File Store gaps</div></div>' +
      '</div>';

    // kit bar
    var limit = state.unlocked ? wfs.length : Math.min(1, wfs.length);
    html += '<div class="kit-bar"><div>' +
      '<h3>' + (state.unlocked ? '✅ Full batch unlocked — ' + wfs.length + ' workflow(s) ready' : 'Free download: workflow #1 + full REPORT.md & CHECKLIST.md') + '</h3>' +
      '<p>Project: <code>' + esc(project.projectName) + '</code> · ' + (state.unlocked ? 'All workflows will be converted in your browser.' : 'The diagnosis, checklist and report cover every workflow; the free version converts 1 workflow to n8n JSON.') + '</p>' +
      '<div class="kit-actions" style="margin-top:10px">' +
      '<button type="button" class="primary-btn small" id="dl-kit-btn">' + (state.unlocked ? '⬇ Download full kit (.zip)' : '⬇ Download free kit (.zip)') + '</button>' +
      (!state.unlocked ? '<a class="ghost-btn" href="#pricing">Full batch — $9 / $19 →</a>' : '') +
      '</div>';
    if (!state.unlocked) {
      html += '<div class="unlock-row">' +
        '<input type="text" id="unlock-input" placeholder="Unlock code from your Gumroad receipt" aria-label="Unlock code" autocomplete="off">' +
        '<button type="button" class="ghost-btn" id="unlock-btn">Unlock full batch</button>' +
        '</div>';
    }
    html += '</div></div>';

    // skipped / parse errors
    if (project.skipped.length || project.parseErrors.length || project.truncated) {
      html += '<div class="manifest-notes"><h3 class="wf-title">Manifest notes</h3><ul class="findings">';
      if (project.truncated) html += '<li class="finding red"><strong>Export truncated</strong><small>' + esc(project.truncatedReason || 'limit reached — move remaining workflows to another project and export again.') + '</small></li>';
      project.skipped.forEach(function (s) {
        html += '<li class="finding info"><strong>' + esc(s.name) + '</strong><small>' + esc(s.status) + (s.warnings && s.warnings.length ? ' — ' + esc(s.warnings.join('; ')) : '') + '</small></li>';
      });
      project.parseErrors.forEach(function (e) {
        html += '<li class="finding yellow"><strong>' + esc(e.path) + '</strong><small>' + esc(e.error) + '</small></li>';
      });
      html += '</ul></div>';
    }

    // workflow cards
    wfs.forEach(function (wf, idx) {
      var a = wf.analysis;
      var c = a.counts;
      var locked = idx >= limit;
      var chips = '';
      if (c.triggerTypes.length) c.triggerTypes.forEach(function (t) { chips += '<span class="chip">trigger: ' + esc(t) + '</span>'; });
      if (c.steps) chips += '<span class="chip">' + c.steps + ' step' + (c.steps === 1 ? '' : 's') + '</span>';
      if (c.secrets) chips += '<span class="chip warn">' + c.secrets + ' secret' + (c.secrets === 1 ? '' : 's') + '</span>';
      if (c.accounts) chips += '<span class="chip warn">' + c.accounts + ' account' + (c.accounts === 1 ? '' : 's') + '</span>';
      if (c.npmPackages) chips += '<span class="chip warn">' + c.npmPackages + ' npm import' + (c.npmPackages === 1 ? '' : 's') + '</span>';
      if (c.envVars) chips += '<span class="chip warn">' + c.envVars + ' env var' + (c.envVars === 1 ? '' : 's') + '</span>';
      if (c.pythonOrOther) chips += '<span class="chip bad">' + c.pythonOrOther + ' non-JS step' + (c.pythonOrOther === 1 ? '' : 's') + '</span>';
      if (c.dataStore) chips += '<span class="chip bad">Data Store gap</span>';
      if (c.fileStore) chips += '<span class="chip bad">File Store gap</span>';
      if (c.unknownActions) chips += '<span class="chip bad">' + c.unknownActions + ' unmapped action' + (c.unknownActions === 1 ? '' : 's') + '</span>';
      if (c.disabled) chips += '<span class="chip">' + c.disabled + ' disabled skipped</span>';
      if (wf.inactive) chips += '<span class="chip">inactive in Pipedream</span>';

      html += '<article class="wf-card" data-wf="' + idx + '">';
      html += '<div class="wf-head"><h3 class="wf-title">' + esc(wf.name) + '</h3><div><span class="signal ' + a.signal + '">' + signalLabel(a.signal) + '</span> <span class="estimate">est. ' + esc(a.estimate) + '</span></div></div>';
      html += '<p class="wf-path">' + esc(wf.filePath) + (wf.description ? ' — ' + esc(wf.description) : '') + '</p>';
      html += '<div class="chip-row">' + chips + '</div>';
      html += '<ul class="findings">';
      var order = { red: 0, yellow: 1, info: 2, green: 3 };
      a.findings.slice().sort(function (x, y) { return order[x.severity] - order[y.severity]; }).forEach(function (f) {
        html += '<li class="finding ' + f.severity + '"><strong>' + esc(f.title) + '</strong>' + (f.detail ? '<small>' + esc(f.detail) + '</small>' : '') + '</li>';
      });
      if (!a.findings.length) html += '<li class="finding green"><strong>No migration blockers detected</strong><small>Still test the converted workflow with real credentials.</small></li>';
      html += '</ul>';
      html += '<div class="table-wrap"><table class="map-table"><thead><tr><th>Step</th><th>Pipedream</th><th>n8n</th><th>Status</th><th>Note</th></tr></thead><tbody>';
      a.rows.forEach(function (r) {
        html += '<tr><td><code>' + esc(r.step) + '</code></td><td>' + esc(r.source) + '</td><td>' + esc(r.target) + '</td><td><span class="status ' + r.status + '">' + esc(r.status) + '</span></td><td>' + esc(r.note || '') + '</td></tr>';
      });
      html += '</tbody></table></div>';
      html += '<div class="wf-actions">';
      if (!locked) {
        html += '<button type="button" class="primary-btn small dl-one-btn" data-wf="' + idx + '">⬇ Download n8n JSON' + (state.unlocked ? '' : ' (free)') + '</button>';
        html += '<span class="lock-note">Also included in the kit ZIP with CHECKLIST.md and REPORT.md.</span>';
      } else {
        html += '<span class="lock-note">🔒 Batch conversion locked — this workflow is covered in the free REPORT/CHECKLIST, but its n8n JSON needs the Full Batch Converter ($9 for 1–10 workflows / $19 for 11–50). <a href="#pricing">See pricing →</a></span>';
      }
      html += '</div></article>';
    });

    html += '</div>';
    container.innerHTML = html;

    // wire result buttons
    var dlKit = document.getElementById('dl-kit-btn');
    if (dlKit) dlKit.addEventListener('click', downloadKit);
    var unlockBtn = document.getElementById('unlock-btn');
    if (unlockBtn) unlockBtn.addEventListener('click', tryUnlock);
    var unlockInput = document.getElementById('unlock-input');
    if (unlockInput) unlockInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') tryUnlock(); });
    Array.prototype.forEach.call(container.querySelectorAll('.dl-one-btn'), function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-wf'));
        downloadOne(idx);
      });
    });
  }

  function tryUnlock() {
    var input = document.getElementById('unlock-input');
    var code = input ? input.value : '';
    if (E.verifyUnlock(code)) {
      state.unlocked = true;
      try { localStorage.setItem('pd2n8n_unlocked', '1'); } catch (e) { /* ignore */ }
      toast('Full batch unlocked — all workflows ready.');
      renderResults();
    } else {
      toast('That unlock code does not match. Check your Gumroad receipt.');
    }
  }

  function downloadKit() {
    if (!state.project) return;
    var res = E.makeKitZip(state.project, { unlocked: state.unlocked });
    var fname = E.slugify(state.project.projectName) + '-n8n-kit' + (state.unlocked ? '' : '-free') + '.zip';
    downloadBlob(res.zip, fname, 'application/zip');
    toast('Downloaded ' + fname);
  }

  function downloadOne(idx) {
    if (!state.project) return;
    var wf = state.project.workflows[idx];
    if (!wf) return;
    var conv = E.convertWorkflow(wf);
    var fname = E.slugify(wf.name) + '.n8n.json';
    downloadBlob(JSON.stringify(conv.workflow, null, 2) + '\n', fname, 'application/json');
    toast('Downloaded ' + fname);
  }

  // ---------------------------------------------------------------- demo (embedded, zero network)

  var DEMO_MANIFEST = {
    schema: 'project-export/2026.01',
    workflow_schema: 'workflow.json/2026.01',
    project_hashid: 'proj_demo_local',
    exported_at: '2026-12-22T08:30:00Z',
    truncated: false,
    truncated_reason: null,
    workflows: [
      { hashid: 'p_demo1', name: 'Demo: Inbound Hook', path: 'demo-inbound-hook.json', status: 'exported', warnings: ['step normalize: secret prop api_key was omitted from the export and must be re-entered after import'] },
      { hashid: 'p_demo2', name: 'Demo: Nightly Sync (Data Store)', path: 'demo-nightly-sync.json', status: 'exported', warnings: [] },
    ],
  };
  var DEMO_WF1 = {
    name: 'Demo: Inbound Hook',
    description: 'HTTP trigger + Node.js code with $.export (demo data embedded in the page).',
    inactive: false, settings: {},
    triggers: [{ type: 'http', disabled: false, props: { method: 'POST', path: 'demo-hook', api_key: '<redacted>' } }],
    steps: [{
      namespace: 'normalize', name: 'Normalize Payload', lang: 'nodejs20.x', disabled: false, props: {},
      uses: { registry: false, code: 'export default defineComponent({\n  async run({ steps, $ }) {\n    const body = steps.trigger.event.body || {};\n    const email = String(body.email || "").trim().toLowerCase();\n    if (!email) return $.flow.exit("missing email");\n    $.export("email", email);\n    return { email, ok: true };\n  },\n});\n' },
    }],
    deployments: {},
  };
  var DEMO_WF2 = {
    name: 'Demo: Nightly Sync (Data Store)',
    description: 'Timer trigger, Data Store cursor, unknown action, delay.',
    inactive: false, settings: {},
    triggers: [{ type: 'timer', disabled: false, props: { cron: '0 2 * * *', timezone: 'Asia/Seoul' } }],
    steps: [
      { namespace: 'load_cursor', name: 'Load Cursor', lang: 'nodejs20.x', disabled: false, props: { data_store: '<redacted>' }, uses: { registry: false, code: 'export default defineComponent({\n  async run({ steps, $ }) {\n    const cursor = await this.dataStore.get("last_id");\n    return { cursor: cursor || null };\n  },\n});\n' } },
      { namespace: 'crm_push', name: 'Push to CRM', lang: 'nodejs20.x', disabled: false, props: { crm: { authProvisionId: 'apn_demo' }, since: '{{steps.load_cursor.$return_value.cursor}}' }, uses: { registry: true, key: 'custom-crm-push', version: '0.1.0' }, component_key: 'custom-crm-push' },
      { namespace: 'pause', name: 'Pause', lang: 'nodejs20.x', disabled: false, props: { seconds: 15 }, uses: { registry: true, key: 'delay', version: '1.0.0' }, component_key: 'delay' },
    ],
    deployments: {},
  };

  function loadDemo() {
    var files = [
      { path: 'manifest.json', text: JSON.stringify(DEMO_MANIFEST, null, 2) },
      { path: 'demo-inbound-hook.json', text: JSON.stringify(DEMO_WF1, null, 2) },
      { path: 'demo-nightly-sync.json', text: JSON.stringify(DEMO_WF2, null, 2) },
    ];
    runFiles(files, 'embedded demo project');
    var el = document.getElementById('results');
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------------------------------------------------------------- init

  function init() {
    try { if (localStorage.getItem('pd2n8n_unlocked') === '1') state.unlocked = true; } catch (e) { /* ignore */ }

    var drop = document.getElementById('dropzone');
    var input = document.getElementById('file-input');
    var browse = document.getElementById('browse-btn');

    function handleFileList(fl) {
      var arr = Array.prototype.slice.call(fl || []);
      if (!arr.length) return;
      var all = [];
      var labels = [];
      var chain = Promise.resolve();
      arr.forEach(function (file) {
        chain = chain.then(function () {
          return readUploadedFile(file).then(function (r) { all = all.concat(r.files); labels.push(r.label); })
            .catch(function (err) { showError((err && err.message) ? err.message : String(err)); });
        });
      });
      chain.then(function () { if (all.length) runFiles(all, labels.join(', ')); });
    }

    if (browse) browse.addEventListener('click', function (ev) { ev.stopPropagation(); input.click(); });
    if (drop) {
      drop.addEventListener('click', function () { input.click(); });
      drop.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); input.click(); } });
      drop.addEventListener('dragover', function (ev) { ev.preventDefault(); drop.classList.add('dragover'); });
      drop.addEventListener('dragleave', function () { drop.classList.remove('dragover'); });
      drop.addEventListener('drop', function (ev) {
        ev.preventDefault();
        drop.classList.remove('dragover');
        handleFileList(ev.dataTransfer && ev.dataTransfer.files);
      });
    }
    if (input) input.addEventListener('change', function () { handleFileList(input.files); input.value = ''; });

    var pasteBtn = document.getElementById('paste-btn');
    if (pasteBtn) pasteBtn.addEventListener('click', function () {
      clearError();
      var text = (document.getElementById('paste-json') || {}).value || '';
      if (!text.trim()) { showError('Paste a workflow JSON first.'); return; }
      try {
        var files = filesFromPastedJson(text);
        runFiles(files, 'pasted JSON');
      } catch (e) {
        showError('Invalid JSON: ' + (e && e.message ? e.message : String(e)));
      }
    });

    var demoBtn = document.getElementById('demo-btn');
    if (demoBtn) demoBtn.addEventListener('click', loadDemo);

    // prevent the browser from opening dropped files
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
