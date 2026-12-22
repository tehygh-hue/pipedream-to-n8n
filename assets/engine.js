/*!
 * Pipedream → n8n Migration Kit — engine
 * Pure client-side JavaScript (no network, no dependencies). Also runs in Node for tests.
 * Independent tool. Not affiliated with Pipedream, Workday, or n8n.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PD2N8N = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ============================================================================ 1. helpers

  function hash32(str) {
    let h = 0x811c9dc5;
    const s = String(str);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }

  function fnv1aUpper(code) {
    let h = 0x811c9dc5;
    const s = String(code || '').trim().toUpperCase();
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  const UNLOCK_HASH = 0xfaf1ede0; // FNV-1a of the Full Batch Converter unlock code
  function verifyUnlock(code) { return fnv1aUpper(code) === UNLOCK_HASH; }

  function uuidFromSeed(seed) {
    const hex = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
    const s = hex(hash32(seed + '|1')) + hex(hash32(seed + '|2')) + hex(hash32(seed + '|3')) + hex(hash32(seed + '|4'));
    const variant = ((parseInt(s[16], 16) & 0x3) | 0x8).toString(16);
    return s.slice(0, 8) + '-' + s.slice(8, 12) + '-4' + s.slice(13, 16) + '-' + variant + s.slice(17, 20) + '-' + s.slice(20, 32);
  }

  function deepClone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
  function normalizePath(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, ''); }
  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'workflow';
  }
  function baseName(p) {
    const n = normalizePath(p).split('/').pop() || 'workflow';
    return n.replace(/\.(json|ya?ml)$/i, '');
  }
  function escapeRegExp(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function truncate(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  // ============================================================================ 2. ZIP

  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function inflateRaw(u8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot decompress ZIP entries (no DecompressionStream). Paste the workflow JSON directly instead.');
    }
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function readZip(input) {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a valid ZIP file (end of central directory not found).');
    const count = dv.getUint16(eocd + 10, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    const td = new TextDecoder('utf-8');
    const entries = [];
    let p = cdOffset;
    let totalOut = 0;
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const uncompSize = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOffset = dv.getUint32(p + 42, true);
      const name = normalizePath(td.decode(u8.subarray(p + 46, p + 46 + nameLen)));
      p += 46 + nameLen + extraLen + commentLen;
      if (!name || name.endsWith('/')) continue;
      if (localOffset + 30 > u8.length) throw new Error('Corrupt ZIP: bad local header offset for ' + name);
      const lNameLen = dv.getUint16(localOffset + 26, true);
      const lExtraLen = dv.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const comp = u8.subarray(dataStart, dataStart + compSize);
      totalOut += uncompSize;
      if (totalOut > 512 * 1024 * 1024) throw new Error('ZIP is too large (over 512 MB uncompressed).');
      let data;
      if (method === 0) data = comp.slice();
      else if (method === 8) data = await inflateRaw(comp);
      else throw new Error('Unsupported ZIP compression method ' + method + ' for ' + name);
      entries.push({ path: name, data });
    }
    return entries;
  }

  function writeZip(entries) {
    const enc = new TextEncoder();
    const files = entries.map((e) => ({
      name: enc.encode(String(e.path).replace(/^\/+/, '')),
      data: typeof e.data === 'string' ? enc.encode(e.data) : (e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data)),
    }));
    const chunks = [];
    const central = [];
    const now = new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    const dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    let offset = 0;
    for (const f of files) {
      const crc = crc32(f.data);
      const lh = new Uint8Array(30 + f.name.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, f.data.length, true);
      lv.setUint32(22, f.data.length, true);
      lv.setUint16(26, f.name.length, true);
      lv.setUint16(28, 0, true);
      lh.set(f.name, 30);
      chunks.push(lh, f.data);
      const ch = new Uint8Array(46 + f.name.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, f.data.length, true);
      cv.setUint32(24, f.data.length, true);
      cv.setUint16(28, f.name.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(f.name, 46);
      central.push(ch);
      offset += lh.length + f.data.length;
    }
    const cdStart = offset;
    let cdSize = 0;
    for (const c of central) { chunks.push(c); cdSize += c.length; }
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdStart, true);
    ev.setUint16(20, 0, true);
    chunks.push(eocd);
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
  }

  // ============================================================================ 3. minimal YAML (GitHub Sync workflow.yaml)

  function stripYamlComment(s) {
    let inS = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inS) { if (ch === inS) inS = null; continue; }
      if (ch === '"' || ch === "'") { inS = ch; continue; }
      if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
    }
    return s;
  }

  function parseYamlInline(raw) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
      try { return JSON.parse(s); } catch (e) { return s.slice(1, -1); }
    }
    if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'");
    if (s.startsWith('[') && s.endsWith(']')) {
      const inner = s.slice(1, -1).trim();
      if (!inner) return [];
      return splitFlow(inner).map((x) => parseYamlInline(x));
    }
    if (s.startsWith('{') && s.endsWith('}')) {
      const inner = s.slice(1, -1).trim();
      const obj = {};
      if (!inner) return obj;
      for (const part of splitFlow(inner)) {
        const idx = part.indexOf(':');
        if (idx < 0) continue;
        obj[parseYamlInline(part.slice(0, idx).trim())] = parseYamlInline(part.slice(idx + 1).trim());
      }
      return obj;
    }
    if (/^(true|True|TRUE)$/.test(s)) return true;
    if (/^(false|False|FALSE)$/.test(s)) return false;
    if (/^(null|Null|NULL|~)$/.test(s)) return null;
    if (/^-?\d+$/.test(s)) return parseInt(s, 10);
    if (/^-?\d+\.\d+$/.test(s)) return parseFloat(s);
    return s;
  }

  function splitFlow(inner) {
    const parts = [];
    let cur = '', depth = 0, inS = null;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (inS) { cur += ch; if (ch === inS && inner[i - 1] !== '\\') inS = null; continue; }
      if (ch === '"' || ch === "'") { inS = ch; cur += ch; continue; }
      if (ch === '[' || ch === '{') depth++;
      if (ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  }

  function yamlKeySplit(text) {
    // "key: value" or "key:" — ignore URLs and quoted content
    if (/^["']/.test(text)) {
      const q = text[0];
      let i = 1;
      for (; i < text.length; i++) { if (text[i] === q && text[i - 1] !== '\\') break; }
      const rest = text.slice(i + 1).trim();
      if (rest.startsWith(':')) return { key: parseYamlInline(text.slice(0, i + 1)), rest: rest.slice(1).trim() };
      return null;
    }
    const m = text.match(/^([^:#][^:]*?)\s*:(\s+|$)(.*)$/);
    if (!m) return null;
    if (/^https?:\/\//i.test(text)) return null;
    return { key: m[1].trim(), rest: (m[3] || '').trim() };
  }

  function parseYaml(text) {
    const rawLines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const items = [];
    for (const raw of rawLines) {
      if (/^\s*$/.test(raw)) continue;
      const indent = raw.match(/^ */)[0].length;
      let t = raw.slice(indent).trimEnd();
      if (/^#/.test(t) || /^---\s*$/.test(t) || /^\.\.\.\s*$/.test(t)) continue;
      items.push({ indent, text: t });
    }
    let pos = 0;

    function parseBlockScalar(parentIndent, folded) {
      const out = [];
      let blockIndent = null;
      while (pos < items.length && items[pos].indent > parentIndent) {
        if (blockIndent === null) blockIndent = items[pos].indent;
        out.push(' '.repeat(Math.max(0, items[pos].indent - blockIndent)) + items[pos].text);
        pos++;
      }
      return folded ? out.join(' ') : out.join('\n');
    }
    function parseValueToken(rest, indent) {
      if (rest === '|' || rest === '|-' || rest === '|+') return parseBlockScalar(indent, false);
      if (rest === '>' || rest === '>-' || rest === '>+') return parseBlockScalar(indent, true);
      return parseYamlInline(rest);
    }
    function parseNode(indent) {
      if (pos >= items.length) return null;
      const it = items[pos];
      if (it.indent < indent) return null;
      if (it.text.startsWith('- ') || it.text === '-') return parseSeq(it.indent);
      return parseMap(it.indent);
    }
    function parseMap(indent) {
      const obj = {};
      while (pos < items.length && items[pos].indent === indent) {
        const t = items[pos].text;
        if (t.startsWith('- ') || t === '-') break;
        const kv = yamlKeySplit(t);
        if (!kv) { pos++; continue; }
        const key = String(kv.key);
        let rest = kv.rest;
        pos++;
        if (rest === '' || rest === '|' || rest === '|-' || rest === '>' || rest === '>-') {
          if (rest === '') {
            if (pos < items.length && items[pos].indent > indent) obj[key] = parseNode(items[pos].indent);
            else if (pos < items.length && items[pos].indent === indent && (items[pos].text.startsWith('- ') || items[pos].text === '-')) obj[key] = parseSeq(indent);
            else obj[key] = null;
          } else {
            obj[key] = parseValueToken(rest, indent);
          }
        } else {
          const cleaned = stripYamlComment(rest);
          obj[key] = parseYamlInline(cleaned);
        }
      }
      return obj;
    }
    function parseSeq(indent) {
      const arr = [];
      while (pos < items.length && items[pos].indent === indent && (items[pos].text.startsWith('- ') || items[pos].text === '-')) {
        const line = items[pos].text;
        let rest = line === '-' ? '' : line.slice(2).trim();
        pos++;
        if (rest === '') {
          if (pos < items.length && items[pos].indent > indent) arr.push(parseNode(items[pos].indent));
          else arr.push(null);
          continue;
        }
        if (rest === '|' || rest === '|-' || rest === '>' || rest === '>-') {
          arr.push(parseValueToken(rest, indent));
          continue;
        }
        const kv = (!/^["']/.test(rest) && !/^https?:\/\//i.test(rest)) ? yamlKeySplit(rest) : null;
        if (kv) {
          const mapIndent = indent + 2;
          const obj = {};
          const key = String(kv.key);
          if (kv.rest === '' ) {
            if (pos < items.length && items[pos].indent > mapIndent) obj[key] = parseNode(items[pos].indent);
            else if (pos < items.length && items[pos].indent === mapIndent && (items[pos].text.startsWith('- ') || items[pos].text === '-')) obj[key] = parseSeq(mapIndent);
            else obj[key] = null;
          } else if (kv.rest === '|' || kv.rest === '|-' || kv.rest === '>' || kv.rest === '>-') {
            obj[key] = parseValueToken(kv.rest, mapIndent);
          } else {
            obj[key] = parseYamlInline(stripYamlComment(kv.rest));
          }
          // continuation keys belonging to this sequence item's mapping
          if (pos < items.length && items[pos].indent >= mapIndent) {
            const actualIndent = items[pos].indent;
            if (actualIndent === mapIndent && !(items[pos].text.startsWith('- ') && actualIndent === indent)) {
              const more = parseMap(actualIndent);
              Object.assign(obj, more);
            }
          }
          arr.push(obj);
        } else {
          arr.push(parseYamlInline(stripYamlComment(rest)));
        }
      }
      return arr;
    }

    if (!items.length) return null;
    return parseNode(items[0].indent);
  }

  // ============================================================================ 4. project builder

  function isWorkflowObject(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    if (!Array.isArray(o.steps) && !Array.isArray(o.triggers)) return false;
    return true;
  }

  function normalizeTrigger(t, i) {
    if (typeof t === 'string') return { type: t, disabled: false, props: {} };
    const o = t && typeof t === 'object' ? deepClone(t) : {};
    o.type = String(o.type || o.trigger_type || (o.props && o.props.type) || 'manual').toLowerCase();
    if (!o.props || typeof o.props !== 'object') o.props = {};
    if (o.disabled === undefined) o.disabled = false;
    return o;
  }

  function normalizeStepRef(step) {
    if (!step || typeof step !== 'object') return { namespace: 'unknown_step', props: {}, uses: { registry: false, code: '' }, disabled: false, lang: 'nodejs20.x' };
    const s = step;
    if (!s.props || typeof s.props !== 'object') s.props = {};
    if (!s.uses || typeof s.uses !== 'object') {
      if (typeof s.code === 'string') s.uses = { registry: false, code: s.code };
      else if (s.component_key || s.key) s.uses = { registry: true, key: s.component_key || s.key, version: s.version || 'latest' };
    }
    return s;
  }

  function normalizeWorkflow(raw, meta) {
    const wf = {
      id: 'wf_' + hash32((raw.name || '') + '|' + (meta.filePath || '')).toString(16),
      name: raw.name || baseName(meta.filePath) || 'Untitled workflow',
      description: raw.description || '',
      inactive: !!raw.inactive,
      settings: raw.settings || {},
      triggers: (Array.isArray(raw.triggers) ? raw.triggers : []).map(normalizeTrigger),
      steps: (Array.isArray(raw.steps) ? raw.steps : []).map(normalizeStepRef),
      deployments: raw.deployments && typeof raw.deployments === 'object' ? raw.deployments : {},
      filePath: meta.filePath || '(pasted JSON)',
      source: meta.source || 'workflow-json',
      manifestEntry: meta.manifestEntry || null,
      manifestWarnings: (meta.manifestEntry && Array.isArray(meta.manifestEntry.warnings)) ? meta.manifestEntry.warnings.slice() : [],
      raw,
    };
    return wf;
  }

  function yamlToWorkflow(doc, yamlPath, byPath) {
    const dir = yamlPath.includes('/') ? yamlPath.slice(0, yamlPath.lastIndexOf('/') + 1) : '';
    const resolveRef = (ref) => {
      let rel = normalizePath(dir + ref.replace(/^\.\//, ''));
      if (byPath.has(rel)) return byPath.get(rel);
      if (byPath.has(rel + '/entry.js')) return byPath.get(rel + '/entry.js');
      if (byPath.has(rel + '.js')) return byPath.get(rel + '.js');
      // basename fallback
      const bn = rel.split('/').pop();
      for (const [p, t] of byPath) { if (p.endsWith('/' + bn) || p === bn) return t; }
      return null;
    };
    const steps = (Array.isArray(doc.steps) ? doc.steps : []).map((s, i) => {
      const namespace = s.namespace || s.name || ('step_' + (i + 1));
      const props = s.props && typeof s.props === 'object' ? s.props : {};
      let uses;
      if (typeof s.uses === 'string') {
        const u = s.uses.trim();
        if (u.startsWith('./') || u.startsWith('../')) {
          const code = resolveRef(u);
          uses = { registry: false, code: code != null ? code : ('// TODO: code file not found in upload: ' + u) };
        } else {
          const m = u.match(/^(.+)@([\w.\-]+)$/);
          uses = { registry: true, key: m ? m[1] : u, version: m ? m[2] : 'latest' };
        }
      } else if (s.uses && typeof s.uses === 'object') {
        uses = deepClone(s.uses);
      } else if (typeof s.code === 'string') {
        uses = { registry: false, code: s.code };
      } else {
        uses = { registry: false, code: '' };
      }
      return { namespace, name: s.name || namespace, lang: s.lang || 'nodejs20.x', disabled: !!s.disabled, props, uses, component_key: uses.registry ? uses.key : undefined };
    });
    return {
      name: doc.name || 'Imported workflow',
      description: doc.description || '',
      inactive: !!(doc.inactive || doc.disabled),
      settings: doc.settings || {},
      triggers: Array.isArray(doc.triggers) ? doc.triggers : [],
      steps,
      deployments: doc.deployments && typeof doc.deployments === 'object' ? doc.deployments : {},
      _source: 'github-sync',
    };
  }

  function guessProjectName(manifest, manifestPath, workflows, opts) {
    if (opts && opts.projectName) return opts.projectName;
    if (manifest && manifest.project_hashid) return String(manifest.project_hashid);
    if (manifestPath) {
      const dir = normalizePath(manifestPath).split('/').slice(0, -1).pop();
      if (dir) return dir;
    }
    if (workflows.length === 1) return workflows[0].name;
    return 'pipedream-project';
  }

  function buildProject(files, opts) {
    opts = opts || {};
    const byPath = new Map();
    for (const f of files || []) {
      if (!f || typeof f.path !== 'string') continue;
      byPath.set(normalizePath(f.path), typeof f.text === 'string' ? f.text : String(f.text == null ? '' : f.text));
    }
    let manifest = null;
    let manifestPath = null;
    for (const [p, t] of byPath) {
      if (/(^|\/)manifest\.json$/i.test(p)) {
        try {
          const m = JSON.parse(t);
          if (m && typeof m === 'object' && (m.schema || Array.isArray(m.workflows))) { manifest = m; manifestPath = p; break; }
        } catch (e) { /* ignore */ }
      }
    }
    const manifestByPath = new Map();
    const manifestByName = new Map();
    if (manifest && Array.isArray(manifest.workflows)) {
      for (const e of manifest.workflows) {
        if (e && e.path) manifestByPath.set(normalizePath(e.path), e);
        if (e && e.name) manifestByName.set(e.name, e);
      }
    }
    const workflows = [];
    const skipped = [];
    const parseErrors = [];
    const paths = Array.from(byPath.keys()).sort();
    for (const p of paths) {
      if (p === manifestPath) continue;
      const text = byPath.get(p);
      if (/\.json$/i.test(p)) {
        if (/(^|\/)(package(-lock)?|tsconfig|jsconfig|manifest)\.json$/i.test(p)) continue;
        let obj;
        try { obj = JSON.parse(text); } catch (e) { parseErrors.push({ path: p, error: 'Invalid JSON: ' + e.message }); continue; }
        if (isWorkflowObject(obj)) {
          const entry = manifestByPath.get(p) || manifestByName.get(obj.name) || null;
          workflows.push(normalizeWorkflow(obj, { filePath: p, manifestEntry: entry, source: entry ? 'project-export' : 'workflow-json' }));
        } else if (obj && Array.isArray(obj.workflows) && obj.workflows.length && isWorkflowObject(obj.workflows[0])) {
          obj.workflows.forEach((w, i) => {
            workflows.push(normalizeWorkflow(w, { filePath: p + '#' + (w.name || i), manifestEntry: null, source: 'workflow-json' }));
          });
        }
      } else if (/\.ya?ml$/i.test(p)) {
        let y;
        try { y = parseYaml(text); } catch (e) { parseErrors.push({ path: p, error: 'YAML parse error: ' + e.message }); continue; }
        if (y && typeof y === 'object' && typeof y.schema === 'string' && /^workflow\//.test(y.schema)) {
          const wfObj = yamlToWorkflow(y, p, byPath);
          workflows.push(normalizeWorkflow(wfObj, { filePath: p, manifestEntry: null, source: 'github-sync' }));
        } else if (y && typeof y === 'object' && Array.isArray(y.steps)) {
          const wfObj = yamlToWorkflow(y, p, byPath);
          workflows.push(normalizeWorkflow(wfObj, { filePath: p, manifestEntry: null, source: 'github-sync' }));
        }
      }
    }
    if (manifest && Array.isArray(manifest.workflows)) {
      for (const e of manifest.workflows) {
        if (!e) continue;
        if (e.status && e.status !== 'exported') {
          skipped.push({ name: e.name || e.hashid || '(unnamed)', status: e.status, warnings: e.warnings || [] });
        } else if (e.status === 'exported' && e.path && !byPath.has(normalizePath(e.path))) {
          parseErrors.push({ path: normalizePath(e.path), error: 'Listed in manifest.json as exported, but the file is missing from the upload.' });
        }
      }
    }
    const projectName = guessProjectName(manifest, manifestPath, workflows, opts);
    return {
      projectName,
      manifest,
      manifestPath,
      workflows,
      skipped,
      parseErrors,
      filesCount: files ? files.length : 0,
      truncated: !!(manifest && manifest.truncated),
      truncatedReason: manifest && manifest.truncated_reason ? manifest.truncated_reason : null,
      schema: manifest && manifest.schema ? manifest.schema : null,
    };
  }

  // ============================================================================ 5. inspection & analysis

  function collectAllSteps(wf) {
    const out = [];
    const seen = new Set();
    const add = (s) => {
      if (!s || typeof s !== 'object') return;
      const key = s.namespace || ('obj:' + out.length);
      if (seen.has(key) && s.namespace) return;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(s);
    };
    (wf.steps || []).forEach(add);
    const depIds = Object.keys(wf.deployments || {});
    for (const id of depIds) {
      const d = wf.deployments[id];
      const steps = d && Array.isArray(d.steps) ? d.steps : [];
      steps.forEach(add);
    }
    return out;
  }

  function findStepByNamespace(wf, ns) {
    const all = collectAllSteps(wf);
    return all.find((s) => s.namespace === ns) || null;
  }

  const ACTION_MAP_DEFS = {
    'slack-send-message': { type: 'n8n-nodes-base.slack', tv: 2.2, label: 'Slack — Send Message', cred: 'Slack OAuth2 / Access Token credential' },
    'google-sheets': { type: 'n8n-nodes-base.googleSheets', tv: 4.5, label: 'Google Sheets', cred: 'Google Sheets OAuth2 credential' },
    'gmail-send-email': { type: 'n8n-nodes-base.gmail', tv: 2.1, label: 'Gmail — Send Email', cred: 'Gmail OAuth2 credential' },
    'http-request': { type: 'n8n-nodes-base.httpRequest', tv: 4.2, label: 'HTTP Request', cred: 'HTTP credential if the Pipedream step used an auth account' },
    'airtable': { type: 'n8n-nodes-base.airtable', tv: 2.1, label: 'Airtable — Create Record', cred: 'Airtable Personal Access Token credential' },
    'openai': { type: '@n8n/n8n-nodes-langchain.openAi', tv: 1.8, label: 'OpenAI (LangChain node)', cred: 'OpenAI API credential' },
    'telegram-send-message': { type: 'n8n-nodes-base.telegram', tv: 1.2, label: 'Telegram — Send Message', cred: 'Telegram API credential' },
    'discord-send-message': { type: 'n8n-nodes-base.discord', tv: 2, label: 'Discord — Send Message', cred: 'Discord Bot credential' },
    'email-send-email': { type: 'n8n-nodes-base.emailSend', tv: 2.1, label: 'Send Email (SMTP)', cred: 'SMTP credential' },
    'twilio-send-sms': { type: 'n8n-nodes-base.twilio', tv: 1, label: 'Twilio — Send SMS', cred: 'Twilio API credential' },
    'google-calendar': { type: 'n8n-nodes-base.googleCalendar', tv: 1.3, label: 'Google Calendar — Create Event', cred: 'Google Calendar OAuth2 credential' },
    'github-create-issue': { type: 'n8n-nodes-base.github', tv: 1.1, label: 'GitHub — Create Issue', cred: 'GitHub credential' },
    'respond': { type: 'n8n-nodes-base.respondToWebhook', tv: 1.1, label: 'Respond to Webhook', cred: null },
    'delay': { type: 'n8n-nodes-base.wait', tv: 1.1, label: 'Wait', cred: null },
    'end': { type: 'n8n-nodes-base.noOp', tv: 1, label: 'No Operation (end / stop)', cred: null },
    'notion': { type: 'n8n-nodes-base.notion', tv: 2.2, label: 'Notion (review operation)', cred: 'Notion API credential' },
    'google-drive': { type: 'n8n-nodes-base.googleDrive', tv: 3, label: 'Google Drive (review operation)', cred: 'Google Drive OAuth2 credential' },
    'hubspot': { type: 'n8n-nodes-base.hubspot', tv: 2, label: 'HubSpot (review operation)', cred: 'HubSpot API credential' },
    'shopify': { type: 'n8n-nodes-base.shopify', tv: 1, label: 'Shopify (review operation)', cred: 'Shopify API credential' },
    'mysql': { type: 'n8n-nodes-base.mySql', tv: 2.4, label: 'MySQL (review operation)', cred: 'MySQL credential' },
    'postgres': { type: 'n8n-nodes-base.postgres', tv: 2.5, label: 'Postgres (review operation)', cred: 'Postgres credential' },
  };

  function canonicalActionKey(key) {
    const k = String(key || '').toLowerCase().replace(/^@[^/]+\//, '');
    if (!k) return null;
    if (/^(delay|wait)$/.test(k) || /[-_]delay$/.test(k) || /^delay[-_]/.test(k)) return 'delay';
    if (/filter|continue[-_]workflow|exit[-_]workflow/.test(k)) return 'filter';
    if (/(http[-_]?)?return[-_]?http[-_]?response$/.test(k) || /^respond/.test(k)) return 'respond';
    if (/^end[-_]?(end[-_]?)?workflow$/.test(k) || k === 'end') return 'end';
    if (/^slack[-_].*(send|post)[-_]?message/.test(k) || k === 'slack-send-message') return 'slack-send-message';
    if (/^http[-_]?(get|post|put|patch|delete|head|request)/.test(k)) return 'http-request';
    if (/^google[-_]?sheets[-_]/.test(k) || k === 'google-sheets') return 'google-sheets';
    if (/^gmail[-_]/.test(k) && /send|email/.test(k)) return 'gmail-send-email';
    if (/^airtable[-_]/.test(k)) return 'airtable';
    if (/^openai[-_]/.test(k)) return 'openai';
    if (/^telegram[-_]/.test(k) && /message/.test(k)) return 'telegram-send-message';
    if (/^discord[-_]/.test(k) && /message/.test(k)) return 'discord-send-message';
    if (/^email[-_]send/.test(k) || k === 'send-email') return 'email-send-email';
    if (/^twilio[-_]/.test(k) && /sms/.test(k)) return 'twilio-send-sms';
    if (/^google[-_]?calendar[-_]/.test(k) || k === 'google-calendar') return 'google-calendar';
    if (/^github[-_]/.test(k) && /issue/.test(k)) return 'github-create-issue';
    if (/^notion[-_]/.test(k)) return 'notion';
    if (/^google[-_]?drive[-_]/.test(k)) return 'google-drive';
    if (/^hubspot[-_]/.test(k)) return 'hubspot';
    if (/^shopify[-_]/.test(k)) return 'shopify';
    if (/^mysql[-_]/.test(k)) return 'mysql';
    if (/^postgres(ql)?[-_]/.test(k)) return 'postgres';
    return null;
  }

  function languageOf(lang) {
    const l = String(lang || 'nodejs20.x').toLowerCase();
    if (l.startsWith('python')) return 'python';
    if (l === 'go' || l.startsWith('golang') || l.startsWith('go')) return 'go';
    if (l.startsWith('bash') || l.startsWith('sh') || l.startsWith('shell')) return 'bash';
    return 'javascript';
  }

  function analyzeCodeInfo(code, lang) {
    code = String(code || '');
    const info = {
      language: languageOf(lang),
      npmPackages: [],
      envVars: [],
      dataStores: [],
      usesDataStore: false,
      usesFileStore: false,
      usesRespond: false,
      usesDelay: false,
      usesSuspend: false,
      usesRerun: false,
      usesFlowTrigger: false,
      usesFlowExit: false,
      usesAxios: false,
      usesSteps: false,
      usesDollarExport: false,
      hasMultiFileOrPrivateCode: false,
    };
    const pkgs = new Set();
    const impRe = /(?:^|\n)\s*import\s+[\s\S]*?\s+from\s+["']([^"']+)["']|(?:^|\n)\s*import\s+["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;
    let m;
    while ((m = impRe.exec(code))) {
      const rawPkg = m[1] || m[2] || m[3] || '';
      if (!rawPkg) continue;
      if (rawPkg === '@pipedream/platform') { info.usesAxios = true; continue; }
      if (rawPkg.startsWith('.') || rawPkg.startsWith('/') || rawPkg.startsWith('node:')) continue;
      const pkg = rawPkg.replace(/@[^/]+$/, '');
      if (pkg) pkgs.add(pkg);
    }
    info.npmPackages = Array.from(pkgs);
    const envs = new Set();
    for (const mm of code.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) envs.add(mm[1]);
    for (const mm of code.matchAll(/process\.env\[\s*["']([^"']+)["']\s*\]/g)) envs.add(mm[1]);
    for (const mm of code.matchAll(/os\.environ(?:\.get)?\(\s*["']([^"']+)["']/g)) envs.add(mm[1]);
    for (const mm of code.matchAll(/os\.getenv\(\s*["']([^"']+)["']/g)) envs.add(mm[1]);
    for (const mm of code.matchAll(/os\.Getenv\(\s*"([^"]+)"/g)) envs.add(mm[1]);
    info.envVars = Array.from(envs);
    if (/this\.dataStore|\$\.service\.db|\.dataStore\b/.test(code) || /data_store/.test(code)) info.usesDataStore = true;
    if (/\$\.files\b|\bFileStore\b|file_store|this\.files\b|fileStore\./.test(code)) info.usesFileStore = true;
    if (/\$\.respond\s*\(|pd\.respond\s*\(/.test(code)) info.usesRespond = true;
    if (/\$\.flow\.delay|pd\.flow\.delay/.test(code)) info.usesDelay = true;
    if (/\$\.flow\.suspend|pd\.flow\.suspend/.test(code)) info.usesSuspend = true;
    if (/\$\.flow\.rerun|pd\.flow\.rerun/.test(code)) info.usesRerun = true;
    if (/\$\.flow\.trigger|pd\.flow\.trigger/.test(code)) info.usesFlowTrigger = true;
    if (/\$\.flow\.exit|pd\.flow\.exit/.test(code)) info.usesFlowExit = true;
    if (/\bsteps\./.test(code)) info.usesSteps = true;
    if (/\$\.export\s*\(|pd\.export\s*\(/.test(code)) info.usesDollarExport = true;
    return info;
  }

  function scanPropsForSensitive(props) {
    const redacted = [];
    const accounts = [];
    const dataStoreProps = [];
    const fileStoreProps = [];
    const visit = (v, path) => {
      if (v === '<redacted>') { redacted.push(path); return; }
      if (Array.isArray(v)) { v.forEach((x, i) => visit(x, path + '[' + i + ']')); return; }
      if (v && typeof v === 'object') {
        if (typeof v.authProvisionId === 'string') accounts.push({ prop: path, authProvisionId: v.authProvisionId });
        if (v.type === 'data_store' || v.type === 'datastore') dataStoreProps.push(path);
        if (v.type === 'file_store' || v.type === 'filestore') fileStoreProps.push(path);
        for (const k of Object.keys(v)) visit(v[k], path ? path + '.' + k : k);
        return;
      }
      if (typeof v === 'string' && /<redacted>/.test(v)) redacted.push(path);
    };
    visit(props || {}, '');
    return { redacted, accounts, dataStoreProps, fileStoreProps };
  }

  const DATA_STORE_PROPS_HINT = ['datastore', 'data_store', 'dataStore'];

  function inspectStep(step, wf) {
    const s = normalizeStepRef(deepClone(step));
    const out = {
      step: s,
      namespace: s.namespace || '(unnamed)',
      name: s.name || s.namespace || '(unnamed)',
      disabled: !!s.disabled,
      kind: 'unknown',
      language: null,
      codeInfo: null,
      actionKey: null,
      canonical: null,
      controlType: null,
      propsScan: scanPropsForSensitive(s.props),
      code: null,
    };
    const props = s.props || {};
    if (props._controlFlow && typeof props._controlFlow === 'object' && props._controlFlow.type) {
      out.kind = 'control';
      out.controlType = String(props._controlFlow.type).toLowerCase();
      out.codeInfo = analyzeCodeInfo((s.uses && s.uses.code) || '', 'nodejs20.x');
      out.codeInfo.usesDataStore = false; // control flow placeholder code is not user code
      out.codeInfo.usesFileStore = false;
      return out;
    }
    if (s.uses && s.uses.registry === true) {
      out.kind = 'action';
      out.actionKey = s.uses.key || s.component_key || s.key || 'unknown-action';
      out.canonical = canonicalActionKey(out.actionKey);
      return out;
    }
    if (s.uses && typeof s.uses.code === 'string') {
      out.kind = 'code';
      out.code = s.uses.code;
      out.codeInfo = analyzeCodeInfo(s.uses.code, s.lang);
      out.language = out.codeInfo.language;
      return out;
    }
    if (s.component_key || s.key) {
      out.kind = 'action';
      out.actionKey = s.component_key || s.key;
      out.canonical = canonicalActionKey(out.actionKey);
      return out;
    }
    if (s.type === 'filter') { out.kind = 'action'; out.actionKey = 'filter'; out.canonical = 'filter'; return out; }
    out.kind = 'unknown';
    return out;
  }

  const SOURCE_TRIGGER_MAP = [
    [/^slack/i, 'Slack Trigger', 'n8n-nodes-base.slackTrigger', 1],
    [/^google[-_]?sheets/i, 'Google Sheets Trigger', 'n8n-nodes-base.googleSheetsTrigger', 1],
    [/^github/i, 'GitHub Trigger', 'n8n-nodes-base.githubTrigger', 1],
    [/^stripe/i, 'Stripe Trigger', 'n8n-nodes-base.stripeTrigger', 1],
    [/^airtable/i, 'Airtable Trigger', 'n8n-nodes-base.airtableTrigger', 1],
    [/^notion/i, 'Notion Trigger', 'n8n-nodes-base.notionTrigger', 1],
    [/^telegram/i, 'Telegram Trigger', 'n8n-nodes-base.telegramTrigger', 1],
    [/^discord/i, 'Discord Trigger', 'n8n-nodes-base.discordTrigger', 1],
    [/^gmail/i, 'Gmail Trigger', 'n8n-nodes-base.gmailTrigger', 1],
    [/^google[-_]?calendar/i, 'Google Calendar Trigger', 'n8n-nodes-base.googleCalendarTrigger', 1],
    [/^hubspot/i, 'HubSpot Trigger', 'n8n-nodes-base.hubspotTrigger', 1],
    [/^shopify/i, 'Shopify Trigger', 'n8n-nodes-base.shopifyTrigger', 1],
    [/^google[-_]?drive/i, 'Google Drive Trigger', 'n8n-nodes-base.googleDriveTrigger', 1],
  ];

  function sourceTriggerMatch(key) {
    for (const [re, label, type, tv] of SOURCE_TRIGGER_MAP) if (re.test(String(key || ''))) return { label, type, tv, matched: true };
    return null;
  }

  function triggerComponentKey(t) {
    const p = (t && t.props) || {};
    return p.component_key || p.componentKey || p.key || p.source_key || p.sourceKey || (p.source && (p.source.key || p.source.component_key)) || t.component_key || t.key || '';
  }

  function workflowUsesRespond(wf) {
    const all = collectAllSteps(wf);
    for (const s of all) {
      const ins = inspectStep(s, wf);
      if (ins.kind === 'code' && ins.codeInfo && ins.codeInfo.usesRespond) return true;
      if (ins.kind === 'action' && ins.canonical === 'respond') return true;
    }
    for (const t of wf.triggers || []) {
      if (t && t.type === 'http' && t.props && (t.props.respond || t.props.response || t.props.sync)) {
        // unused for detection, $.respond in code is authoritative
      }
    }
    return false;
  }

  function analyzeWorkflow(wf) {
    const findings = [];
    const checklist = [];
    const rows = [];
    const counts = {
      triggers: (wf.triggers || []).length,
      steps: 0, codeSteps: 0, actionSteps: 0, controlFlow: 0, disabled: 0,
      unknownActions: 0, mappedActions: 0, npmPackages: 0, secrets: 0, accounts: 0, envVars: 0,
      dataStore: 0, fileStore: 0, pythonOrOther: 0,
    };
    const addFinding = (severity, title, detail) => { findings.push({ severity, title, detail: detail || '' }); };
    const addChecklist = (text) => { if (text && !checklist.includes(text)) checklist.push(text); };
    const seenSecret = new Set();
    const seenAccount = new Set();

    // ---- triggers
    for (let i = 0; i < (wf.triggers || []).length; i++) {
      const t = wf.triggers[i];
      const p = t.props || {};
      const type = String(t.type || 'manual').toLowerCase();
      if (t.disabled) {
        addFinding('info', 'Disabled trigger skipped', 'Trigger #' + (i + 1) + ' (' + type + ') is marked disabled in the export and was not converted.');
        rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: type + ' (disabled)', target: '—', status: 'skipped', note: 'disabled in Pipedream' });
        counts.disabled++;
        continue;
      }
      if (type === 'http') {
        rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: 'HTTP trigger (' + String(p.method || 'GET').toUpperCase() + ' /' + String(p.path || '') + ')', target: 'Webhook', status: 'auto', note: 'Pipedream URL dies with the service — repoint callers' });
        addChecklist('Update callers to the new n8n webhook URL for trigger path `' + (p.path || '(default)') + '` (the old *.m.pipedream.net URL stops working when Pipedream shuts down).');
        if (p.auth !== undefined || p.authentication || p.authProvisionId) {
          addFinding('yellow', 'HTTP trigger authentication was redacted', 'The Pipedream HTTP trigger required auth (or used a connected account) and the export contains only `<redacted>`. Configure Header Auth / Basic Auth on the n8n Webhook node and share the new secret with the caller.');
          addChecklist('Re-create auth on Webhook node for trigger path `' + (p.path || '(default)') + '` (Pipedream auth was `<redacted>`).');
        }
        if (p.api_key !== undefined || p.apiKey !== undefined) {
          addFinding('yellow', 'HTTP trigger API key was redacted', 'Re-enter the API key as a credential on the n8n Webhook node.');
        }
        for (const r of scanPropsForSensitive(p).redacted) {
          const key = 'trigger' + i + ':' + r;
          if (!seenSecret.has(key)) {
            seenSecret.add(key);
            counts.secrets++;
            addChecklist('Re-enter secret prop: HTTP trigger prop `' + r + '` (export contains `<redacted>`).');
          }
        }
      } else if (type === 'timer' || type === 'schedule') {
        rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: 'Schedule trigger (' + (p.cron ? 'cron ' + p.cron : 'every ' + (p.interval_seconds || p.intervalSeconds || '?') + 's') + ')', target: 'Schedule Trigger', status: 'auto', note: p.timezone ? 'timezone ' + p.timezone : 'check timezone' });
        if (p.timezone) addChecklist('Schedule Trigger timezone is set to `' + p.timezone + '` — confirm it matches your n8n instance timezone.');
        else addFinding('yellow', 'Schedule timezone not set in export', 'No timezone was exported for the timer trigger. n8n uses the workflow/instance timezone — verify the cron expression runs when you expect.');
      } else if (type === 'form') {
        rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: 'Form trigger', target: 'Form Trigger', status: 'review', note: 'rebuild form fields' });
        addFinding('yellow', 'Form trigger needs manual form fields', 'n8n Form Trigger works, but field labels/types must be rebuilt from the Pipedream form. A placeholder field is included.');
        addChecklist('Rebuild the form fields on the n8n Form Trigger node (Pipedream form fields are not fully portable).');
      } else if (type === 'email') {
        rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: 'Email trigger', target: 'Email Trigger (IMAP)', status: 'placeholder', note: 'requires IMAP credential' });
        addFinding('yellow', 'Email trigger needs an IMAP mailbox', 'Pipedream gives your workflow an email address. In n8n, connect an IMAP credential or use a mail provider webhook.');
        addChecklist('Configure Email Trigger (IMAP) credentials for the Pipedream email trigger (address `' + (p.address || 'unknown') + '`) and re-point senders.');
      } else if (type === 'source') {
        const key = triggerComponentKey(t);
        const match = sourceTriggerMatch(key);
        if (match) {
          rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: 'Source: ' + (key || '(app event)'), target: match.label, status: 'mapped', note: 're-select credential/event' });
          addFinding('yellow', 'App event trigger must be reconnected', 'Pipedream event source `' + (key || 'unknown') + '` maps to n8n `' + match.label + '`. Select the connected account and event in n8n, then confirm polling/webhook behavior.');
          addChecklist('Re-select the connected account and event on `' + match.label + '` (from Pipedream source `' + (key || 'unknown') + '`).');
        } else {
          rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: 'Source: ' + (key || '(app event)'), target: 'Manual Trigger (placeholder)', status: 'placeholder', note: 'no auto-mapped trigger' });
          addFinding('yellow', 'Source trigger has no auto-mapped n8n trigger', 'Pipedream event source `' + (key || 'unknown') + '` has no matching built-in n8n trigger in our map. Replace the placeholder Manual Trigger with the app trigger or a Schedule Trigger + polling.');
          addChecklist('Replace the placeholder Manual Trigger with the real app trigger for Pipedream source `' + (key || 'unknown') + '`.');
        }
      } else if (type === 'manual') {
        rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: 'Trigger not present in export', target: 'Manual Trigger', status: 'review', note: 'add the real trigger' });
        addFinding('yellow', 'No trigger was exported', 'GitHub Sync YAML / pasted fragments do not include the trigger. A Manual Trigger placeholder was added — attach the real trigger (Webhook, Schedule, App event).');
        addChecklist('Replace the placeholder Manual Trigger with the workflow\'s real trigger.');
      } else {
        rows.push({ step: 'trigger' + (i ? ' ' + (i + 1) : ''), source: type + ' trigger', target: 'Manual Trigger (placeholder)', status: 'placeholder', note: 'unknown trigger type' });
        addFinding('yellow', 'Unknown trigger type "' + type + '"', 'A Manual Trigger placeholder was added — configure the matching trigger manually.');
      }
    }
    if (!(wf.triggers || []).length) {
      addFinding('yellow', 'No trigger in export', 'This workflow file has no triggers array (common for GitHub Sync YAML). A Manual Trigger placeholder was added.');
      addChecklist('Add the real trigger to the workflow — the export did not contain one.');
      rows.push({ step: 'trigger', source: 'none', target: 'Manual Trigger', status: 'review', note: 'add the real trigger' });
    }

    // ---- manifest warnings
    if (wf.manifestWarnings && wf.manifestWarnings.length) {
      addFinding('yellow', wf.manifestWarnings.length + ' manifest warning(s): props redacted at export', wf.manifestWarnings.join(' | '));
      for (const w of wf.manifestWarnings) addChecklist('Manifest warning: ' + w);
    }

    // ---- steps
    const allSteps = collectAllSteps(wf);
    const walkNamespaces = new Set();
    for (const rawStep of allSteps) {
      if (walkNamespaces.has(rawStep.namespace)) continue;
      walkNamespaces.add(rawStep.namespace);
      counts.steps++;
      const ins = inspectStep(rawStep, wf);
      const ns = ins.namespace;
      if (ins.disabled) {
        counts.disabled++;
        addFinding('info', 'Disabled step skipped: ' + ns, 'Step `' + ns + '` is marked disabled in Pipedream and was not converted.');
        addChecklist('Step `' + ns + '` was disabled in Pipedream and was skipped.');
        rows.push({ step: ns, source: 'disabled step', target: '—', status: 'skipped', note: 'disabled in Pipedream' });
        continue;
      }
      // props scan (secrets/accounts/data store prop hints)
      const isStoreRedacted = (r) => /data_?store|file_?store/i.test(String(r));
      for (const r of ins.propsScan.redacted) {
        if (isStoreRedacted(r)) continue; // handled as Data Store / File Store gaps below
        const key = ns + ':' + r;
        if (seenSecret.has(key)) continue;
        seenSecret.add(key);
        counts.secrets++;
        addChecklist('Re-enter secret prop: step `' + ns + '` prop `' + r + '` (export contains `<redacted>`).');
      }
      for (const a of ins.propsScan.accounts) {
        const key = ns + ':' + a.prop + ':' + a.authProvisionId;
        if (seenAccount.has(key)) continue;
        seenAccount.add(key);
        counts.accounts++;
        addChecklist('Reconnect account: step `' + ns + '` prop `' + a.prop + '` (Pipedream authProvisionId `' + a.authProvisionId + '`) — OAuth tokens are never exported.');
      }
      const dataStorePropPaths = ins.propsScan.dataStoreProps.concat(ins.propsScan.redacted.filter((r) => /data_?store/i.test(String(r))));
      const fileStorePropPaths = ins.propsScan.fileStoreProps.concat(ins.propsScan.redacted.filter((r) => /file_?store/i.test(String(r))));
      for (const dsp of dataStorePropPaths) {
        if (ins.codeInfo) ins.codeInfo.usesDataStore = true;
        else ins.codeInfo = { usesDataStore: true, usesFileStore: false, npmPackages: [], envVars: [], language: 'javascript' };
        addChecklist('Data Store prop `' + dsp + '` on step `' + ns + '`: back up its records from Pipedream separately and rebuild in n8n Data Tables / database.');
      }
      for (const fsp of fileStorePropPaths) {
        if (ins.codeInfo) ins.codeInfo.usesFileStore = true;
        else ins.codeInfo = { usesDataStore: false, usesFileStore: true, npmPackages: [], envVars: [], language: 'javascript' };
        addChecklist('File Store prop `' + fsp + '` on step `' + ns + '`: download those files from Pipedream and re-upload to n8n binary storage / S3.');
      }
      if (ins.kind === 'code') {
        counts.codeSteps++;
        const ci = ins.codeInfo;
        if (ci.language !== 'javascript') {
          counts.pythonOrOther++;
          rows.push({ step: ns, source: ci.language + ' code (' + (rawStep.lang || '') + ')', target: 'Code (placeholder)', status: 'placeholder', note: 'must be ported to JavaScript' });
          addFinding('red', 'Non-JavaScript code step: ' + ns, 'Step `' + ns + '` is ' + ci.language + ' (`' + (rawStep.lang || '') + '`). The n8n Code node runs JavaScript; port the code, or keep ' + ci.language + ' in an HTTP microservice / Execute Command node. The original code is preserved in the placeholder node and CHECKLIST.md.');
          addChecklist('Port ' + ci.language + ' step `' + ns + '` to JavaScript (original code preserved in the placeholder Code node).');
        } else {
          rows.push({ step: ns, source: 'Node.js code', target: 'Code (Pipedream shim)', status: 'auto', note: ci.npmPackages.length ? 'npm: ' + ci.npmPackages.join(', ') : 'shimmed $.export / steps' });
        }
        if (ci.npmPackages.length) {
          counts.npmPackages += ci.npmPackages.length;
          addFinding('yellow', 'npm package import in step ' + ns + ': ' + ci.npmPackages.join(', '), 'n8n Cloud does not load arbitrary npm packages into the Code node. Replace with an HTTP Request / native node, or self-host n8n and allow the package via NODE_FUNCTION_ALLOW_EXTERNAL. Imports were rewritten to `require(...)` with a TODO comment.');
          addChecklist('Replace or allow npm package(s) used by step `' + ns + '`: ' + ci.npmPackages.join(', ') + '.');
        }
        if (ci.envVars.length) {
          const newOnes = ci.envVars.filter((v) => !counts.envVarsList || true);
          counts.envVars = (counts.envVars || 0) + ci.envVars.length;
          addFinding('yellow', 'Environment variable(s) referenced in step ' + ns + ': ' + ci.envVars.join(', '), 'Pipedream environment variables are not exported. Re-create them in n8n (Settings → Variables / instance env) — `process.env.X` was rewritten to `$env.X`.');
          addChecklist('Set environment variable(s) in n8n: ' + ci.envVars.join(', ') + ' (used in step `' + ns + '`).');
        }
        if (ci.usesDataStore) {
          counts.dataStore++;
          addFinding('red', 'Data Store used in step ' + ns + ' — data is NOT in the export', 'Pipedream Data Store records are never included in project_export ZIPs and all Workflows data (including Data Store / File Store) is deleted on 2027-04-30. Back up the records from Pipedream now, then recreate them as n8n Data Tables, a database, or static workflow data.');
          addChecklist('Back up the Pipedream Data Store used by step `' + ns + '` before 2027-04-30 and rebuild it in n8n (Data Tables / DB).');
        }
        if (ci.usesFileStore) {
          counts.fileStore++;
          addFinding('red', 'File Store used in step ' + ns + ' — files are NOT in the export', 'File Store files are not exported. Download them from Pipedream\'s File Store and upload to n8n binary storage / S3; `$.files.open()` is stubbed to throw with instructions in the converted Code node.');
          addChecklist('Download Pipedream File Store files used by `' + ns + '` and upload them to n8n binary storage or S3.');
        }
        if (ci.usesRespond) addChecklist('HTTP response: `$.respond()` in step `' + ns + '` is routed to the Respond to Webhook node — verify status codes/headers and test the sync response.');
        if (ci.usesDelay) addFinding('yellow', 'Delay inside code step ' + ns, '`$.flow.delay()` / `$.flow.suspend()` inside code is not the same as an n8n Wait node. The shim waits up to 5 minutes for delay; for longer waits replace with a Wait node.');
        if (ci.usesSuspend || ci.usesRerun || ci.usesFlowTrigger) {
          addFinding('red', 'Advanced flow control in step ' + ns, '`$.flow.suspend()` / `$.flow.rerun()` / `$.flow.trigger()` have no drop-in n8n equivalent. The shim throws an instruction when called — rebuild these paths with Wait (webhook resume) or Execute Workflow nodes.');
          addChecklist('Rebuild suspend/rerun/trigger flow control used in step `' + ns + '` with Wait / Execute Workflow nodes.');
        }
        if (/\baxios\s*\(\s*\$\s*,/.test(ci.language === 'javascript' ? String(rawStep.uses && rawStep.uses.code || '') : '') || ci.usesAxios) {
          addChecklist('`@pipedream/platform` axios calls in step `' + ns + '` were shimmed with fetch — check auth headers and error handling.');
        }
      } else if (ins.kind === 'action') {
        counts.actionSteps++;
        if (ins.canonical === 'filter') {
          rows.push({ step: ns, source: 'Filter (' + ins.actionKey + ')', target: 'If (filter condition)', status: 'review', note: 'confirm operator/value mapping' });
          addFinding('info', 'Filter step ' + ns + ' mapped to an If node', 'Pipedream filter components vary; the condition was mapped best-effort. Verify both branches in n8n.');
          addChecklist('Review the If node condition generated from filter step `' + ns + '`.');
        } else if (ins.canonical && ACTION_MAP_DEFS[ins.canonical]) {
          counts.mappedActions++;
          const def = ACTION_MAP_DEFS[ins.canonical];
          if (['notion', 'google-drive', 'hubspot', 'shopify', 'mysql', 'postgres', 'openai'].includes(ins.canonical)) {
            rows.push({ step: ns, source: 'Action: ' + ins.actionKey, target: def.label, status: 'review', note: 'verify operation & field mapping' });
            addChecklist('Verify operation/field mapping on `' + def.label + '` for step `' + ns + '` (Pipedream key `' + ins.actionKey + '`).');
          } else {
            rows.push({ step: ns, source: 'Action: ' + ins.actionKey, target: def.label, status: 'mapped', note: def.cred ? 'needs credential' : '' });
          }
          if (def.cred) addChecklist('Create n8n credential for step `' + ns + '` (' + def.label + '): ' + def.cred + '.');
          if (ins.canonical === 'respond') addChecklist('Respond to Webhook node from step `' + ns + '` returns incoming items — verify body/status.');
        } else {
          counts.unknownActions++;
          rows.push({ step: ns, source: 'Action: ' + ins.actionKey, target: 'HTTP Request (TODO placeholder)', status: 'placeholder', note: 'original props kept in node notes' });
          addFinding('yellow', 'No direct mapping for action step ' + ns + ': ' + ins.actionKey, 'A placeholder HTTP Request node keeps the original props in its notes so you can rebuild the call. The registry component\'s code is not in the export.');
          addChecklist('Rebuild action step `' + ns + '` (`' + ins.actionKey + '`) — placeholder HTTP Request node carries the original configured props.');
        }
      } else if (ins.kind === 'control') {
        counts.controlFlow++;
        rows.push({ step: ns, source: 'Control flow: ' + ins.controlType, target: ins.controlType === 'ifelse' ? 'If' : ins.controlType === 'switch' ? 'Switch' : 'Placeholder', status: 'review', note: 'verify branch steps & wiring' });
        addFinding('info', 'Control flow "' + ins.controlType + '" at ' + ns, 'Branches are rebuilt from the export\'s `deployments` block. Confirm that every branch step landed on the right output.');
        addChecklist('Verify branch steps and conditions of control-flow node `' + ns + '` (' + ins.controlType + ') after import.');
      } else {
        counts.unknownActions++;
        rows.push({ step: ns, source: 'Unrecognised step', target: 'HTTP Request (TODO placeholder)', status: 'placeholder', note: 'see node notes' });
        addFinding('yellow', 'Unrecognised step ' + ns, 'The step object has no code and no registry key. A placeholder HTTP Request node was created with its original props in the notes.');
      }
    }

    // ---- workflow-level
    if (wf.inactive) {
      addFinding('info', 'Workflow is inactive in Pipedream', 'The workflow was marked `inactive: true` in the export — imported into n8n as inactive; activate it after review.');
    }
    if (wf.source === 'github-sync') {
      addFinding('yellow', 'Converted from GitHub Sync YAML', 'GitHub Sync serialises workflows as YAML without a published schema. Steps mapped best-effort; triggers are not part of the YAML, so a placeholder Manual Trigger was added.');
    }
    if (wf.source === 'workflow-json' && !wf.filePath.includes('manifest')) {
      // plain JSON without manifest entry: no action
    }
    if (wf.triggers.some((t) => t.type === 'http') && workflowUsesRespond(wf)) {
      addFinding('info', 'HTTP response detected ($.respond)', 'The Webhook node is set to `Respond to Webhook` mode and a Respond to Webhook node was added so the caller gets a reply.');
    }

    // ---- manifest per-workflow redacted warnings already counted above
    // signal & estimate
    let signal = 'green';
    if (findings.some((f) => f.severity === 'red')) signal = 'red';
    else if (findings.some((f) => f.severity === 'yellow')) signal = 'yellow';
    const estimate = signal === 'green' ? '~10–15 min' : signal === 'yellow' ? '~15–30 min' : '~30–60+ min';
    const summary = {
      triggerTypes: (wf.triggers || []).map((t) => t.type),
      steps: counts.steps,
      codeSteps: counts.codeSteps,
      actions: counts.actionSteps,
      controlFlow: counts.controlFlow,
      secrets: counts.secrets,
      accounts: counts.accounts,
      npmPackages: counts.npmPackages,
      envVars: counts.envVars,
      dataStore: counts.dataStore,
      fileStore: counts.fileStore,
      unknownActions: counts.unknownActions,
      pythonOrOther: counts.pythonOrOther,
      disabled: counts.disabled,
    };
    return {
      signal,
      estimate,
      findings,
      checklist,
      rows,
      counts: summary,
    };
  }

  // ============================================================================ 6. conversion

  function sanitizeWebhookPath(p) {
    let s = String(p || 'webhook').trim().replace(/^https?:\/\/[^/]+/i, '');
    s = s.replace(/^\/+|\/+$/g, '');
    s = s.replace(/[^A-Za-z0-9\-_/]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
    return (s || 'webhook').toLowerCase().slice(0, 100);
  }

  function findMatching(src, openIdx, openCh, closeCh) {
    let depth = 0, inS = null, inT = null, inLC = false, inBC = false;
    for (let i = openIdx; i < src.length; i++) {
      const ch = src[i], nx = src[i + 1];
      if (inLC) { if (ch === '\n') inLC = false; continue; }
      if (inBC) { if (ch === '*' && nx === '/') { inBC = false; i++; } continue; }
      if (inS) { if (ch === '\\') { i++; continue; } if (ch === inS) inS = null; continue; }
      if (inT) { if (ch === '\\') { i++; continue; } if (ch === '`') inT = null; continue; }
      if (ch === '/' && nx === '/') { inLC = true; i++; continue; }
      if (ch === '/' && nx === '*') { inBC = true; i++; continue; }
      if (ch === '"' || ch === "'") { inS = ch; continue; }
      if (ch === '`') { inT = ch; continue; }
      if (ch === openCh) depth++;
      else if (ch === closeCh) { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  function extractRunBody(code) {
    const src = String(code || '');
    // find `run(` or `run:` or `run =` method inside defineComponent
    const re = /\brun\s*(?::\s*)?(?:async\s+)?(?:function\s*)?\(/g;
    let m;
    while ((m = re.exec(src))) {
      const openParen = src.indexOf('(', m.index);
      const closeParen = findMatching(src, openParen, '(', ')');
      if (closeParen < 0) continue;
      let idx = closeParen + 1;
      const arrowMatch = src.slice(idx).match(/^\s*=>\s*/);
      if (arrowMatch) idx += arrowMatch[0].length;
      while (idx < src.length && /\s/.test(src[idx])) idx++;
      if (src[idx] === '{') {
        const closeBrace = findMatching(src, idx, '{', '}');
        if (closeBrace > idx) return { body: src.slice(idx + 1, closeBrace), params: src.slice(openParen + 1, closeParen) };
      } else if (arrowMatch) {
        // expression-bodied arrow: take until newline / closing boundary
        const rest = src.slice(idx);
        const stop = rest.search(/;?\s*\n|;?\s*\}\)/);
        const expr = (stop >= 0 ? rest.slice(0, stop) : rest).replace(/[;,]/g, '').trim();
        if (expr) return { body: 'return (' + expr + ');', params: src.slice(openParen + 1, closeParen) };
      }
    }
    return null;
  }

  function convertPdExpr(expr, ctx) {
    return String(expr).replace(/steps\.([A-Za-z0-9_]+)\.([A-Za-z0-9_$]+(?:\.[A-Za-z0-9_$]+)*)/g, (m, ns, rest) => {
      const nodeName = ns === 'trigger' ? (ctx.triggerNodeName || 'Trigger') : (ctx.nsToNode[ns] || ns);
      let path = rest;
      if (ns === 'trigger') {
        if (path === 'event') path = '';
        else if (path.startsWith('event.')) path = path.slice(6);
      }
      const q = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
      return '$(' + q(nodeName) + ').first().json' + (path ? '.' + path : '');
    });
  }

  function convertTemplatesInString(v, ctx) {
    if (typeof v !== 'string') return v;
    if (!/\{\{[\s\S]*?\}\}/.test(v)) return v;
    const inner = v.replace(/\{\{([\s\S]*?)\}\}/g, (m, expr) => '{{ ' + convertPdExpr(expr.trim(), ctx) + ' }}');
    return '=' + inner;
  }

  function convertValueDeep(v, ctx) {
    if (typeof v === 'string') return convertTemplatesInString(v, ctx);
    if (Array.isArray(v)) return v.map((x) => convertValueDeep(x, ctx));
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v)) o[k] = convertValueDeep(v[k], ctx);
      return o;
    }
    return v;
  }

  function safePropsForCode(step) {
    const p = deepClone(step.props || {});
    return p;
  }

  function buildCodePrelude(ctx, step) {
    const nsMap = JSON.stringify(ctx.nsToNode || {});
    const propsJson = JSON.stringify(safePropsForCode(step));
    const triggerNode = ctx.triggerNodeName || '';
    return [
      '// --- Pipedream compatibility shim (auto-generated by Pipedream → n8n Migration Kit) ---',
      'const __n8nLookup = (name) => { try { const n = $(\'\' + name); if (!n || typeof n.first !== \'function\') return {}; return n.first().json || {}; } catch (e) { return {}; } };',
      'const __pdNsToNode = ' + nsMap + ';',
      'const __pdExports = {};',
      'let __pdResponse = null;',
      'class __PdExit extends Error { constructor(reason) { super(String(reason || \'\')); this.__pdExit = true; } }',
      'const __pd$ = {',
      '  export(name, value) { __pdExports[name] = value; return value; },',
      '  respond(resp) { __pdResponse = resp; return resp; },',
      '  flow: {',
      '    exit(reason) { throw new __PdExit(reason); },',
      '    delay: async (ms) => { await new Promise((r) => setTimeout(r, Math.min(Math.max(Number(ms) || 0, 0), 300000))); },',
      '    suspend: () => { throw new Error(\'TODO: $.flow.suspend() has no direct n8n equivalent — replace it with a Wait node that resumes on webhook. See CHECKLIST.md\'); },',
      '    rerun: () => { throw new Error(\'TODO: $.flow.rerun() needs manual migration. See CHECKLIST.md\'); },',
      '    trigger: async () => { throw new Error(\'TODO: $.flow.trigger() / sub-workflow calls need an Execute Workflow node. See CHECKLIST.md\'); },',
      '  },',
      '  files: { open: async (name) => { throw new Error(\'TODO: Pipedream File Store file "\' + name + \'" is NOT part of the export — download it from Pipedream and use an n8n Binary/S3 node. See CHECKLIST.md\'); } },',
      '};',
      'const __pdProps = ' + propsJson + ';',
      'const __pdTriggerNode = ' + JSON.stringify(triggerNode) + ';',
      'function __pdStepData(ns) {',
      '  if (ns === \'trigger\') {',
      '    const j = __n8nLookup(__pdTriggerNode);',
      '    if (j && (j.headers !== undefined || j.body !== undefined || j.query !== undefined)) {',
      '      return { event: { method: j.method || \'\', path: j.path || \'\', query: j.query || {}, headers: j.headers || {}, body: j.body, url: j.url || \'\' }, ...j };',
      '    }',
      '    return { event: j, ...j };',
      '  }',
      '  const nodeName = __pdNsToNode[ns] || ns;',
      '  return __n8nLookup(nodeName);',
      '}',
      'const steps = new Proxy({}, { get(_, ns) { return new Proxy({}, { get(__, prop) { const d = __pdStepData(String(ns)); if (prop === \'$return_value\') { return Object.prototype.hasOwnProperty.call(d, \'$return_value\') ? d.$return_value : d; } return d[prop]; } }); } });',
      'async function __pdAxios(_unused, cfg) {',
      '  const c = cfg || {}; const method = String(c.method || \'GET\').toUpperCase();',
      '  const headers = Object.assign({}, c.headers || {});',
      '  let url = String(c.url || \'\');',
      '  if (c.params && typeof c.params === \'object\') { const q = new URLSearchParams(); for (const [k, v] of Object.entries(c.params)) { if (v !== undefined && v !== null) q.append(k, String(v)); } url += (url.includes(\'?\') ? \'&\' : \'?\') + q.toString(); }',
      '  let body;',
      '  if (c.data !== undefined && method !== \'GET\' && method !== \'HEAD\') { if (typeof c.data === \'string\') { body = c.data; } else { body = JSON.stringify(c.data); if (!Object.keys(headers).some((h) => h.toLowerCase() === \'content-type\')) headers[\'Content-Type\'] = \'application/json\'; } }',
      '  const res = await fetch(url, { method, headers, body });',
      '  const text = await res.text(); let data; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }',
      '  if (!res.ok) { const err = new Error(\'Request failed with status \' + res.status); err.status = res.status; err.data = data; throw err; }',
      '  if (c.returnResponse) { const h = {}; res.headers.forEach((v, k) => { h[k] = v; }); return { status: res.status, headers: h, data }; }',
      '  return data;',
      '}',
      'const axios = __pdAxios;',
      '// --- end shim ---',
    ].join('\n');
  }

  function convertImportsToRequire(code, ctx) {
    let idx = 0;
    let needsAxios = false;
    let out = code.replace(/^[ \t]*import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?[ \t]*$/gm, (m, clause, pkg) => {
      if (pkg === '@pipedream/platform') { needsAxios = true; return '// [migrated] import from "@pipedream/platform" replaced by built-in fetch shim (axios)'; }
      const tmp = '__pdPkg' + (idx++);
      const cl = clause.trim();
      let lines = [];
      if (cl.startsWith('* as ')) {
        lines.push('const ' + cl.slice(5).trim() + ' = require(' + JSON.stringify(pkg) + ');');
      } else if (cl.startsWith('{')) {
        const named = cl.slice(1, cl.lastIndexOf('}')).split(',').map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/\s+as\s+/, ': '));
        lines.push('const { ' + named.join(', ') + ' } = require(' + JSON.stringify(pkg) + ');');
      } else {
        // default, or default + named
        const braceIdx = cl.indexOf('{');
        const def = (braceIdx >= 0 ? cl.slice(0, braceIdx) : cl).replace(/,\s*$/, '').trim();
        lines.push('const ' + tmp + ' = require(' + JSON.stringify(pkg) + ');');
        if (def) lines.push('const ' + def + ' = ' + tmp + '.default !== undefined ? ' + tmp + '.default : ' + tmp + '; // TODO: npm package in n8n Code node');
        if (braceIdx >= 0) {
          const named = cl.slice(braceIdx + 1, cl.lastIndexOf('}')).split(',').map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/\s+as\s+/, ': '));
          lines.push('const { ' + named.join(', ') + ' } = ' + tmp + ';');
        }
        return lines.join('\n');
      }
      return lines.join('\n');
    });
    out = out.replace(/^[ \t]*import\s+["']([^"']+)["'];?[ \t]*$/gm, (m, pkg) => {
      if (pkg === '@pipedream/platform') { needsAxios = true; return '// [migrated] side-effect import from @pipedream/platform removed'; }
      return 'require(' + JSON.stringify(pkg) + '); // TODO: npm package in n8n Code node';
    });
    return { code: out, needsAxios };
  }

  function translatePipedreamCode(code, step, ctx) {
    const extracted = extractRunBody(code);
    if (!extracted) {
      return { ok: false, reason: 'Could not locate the `run({ steps, $ }) { ... }` body in this Pipedream component.' };
    }
    let body = extracted.body;
    const imports = convertImportsToRequire(body, ctx);
    body = imports.code;
    // this.<prop> -> __pdProps.<prop>
    body = body.replace(/\bthis\./g, '__pdProps.');
    // $. -> __pd$
    body = body.replace(/(^|[^\w$])\$\./g, '$1__pd$.');
    // axios($, ...) -> axios(__pd$, ...)
    body = body.replace(/\baxios\s*\(\s*\$\s*,/g, 'axios(__pd$,');
    body = body.replace(/\baxios\s*\(\s*\$\s*\)/g, 'axios(__pd$)');
    // process.env -> $env
    body = body.replace(/\bprocess\.env\b/g, '$env');
    // pd.* (in case someone kept python-like calls in JS) -> __pd$
    body = body.replace(/(^|[^\w$])pd\.(export|respond|flow|files)\b/g, '$1__pd$.$2');

    const indented = body.split('\n').map((l) => '  ' + l).join('\n');
    const jsCode = buildCodePrelude(ctx, step) + '\n' +
      'const __pdRun = async (steps, __pd$) => {\n' + indented + '\n};\n' +
      'try {\n' +
      '  const __pdReturn = await __pdRun(steps, __pd$);\n' +
      '  const __pdOut = Object.assign({}, __pdExports, { $return_value: __pdReturn === undefined ? null : __pdReturn });\n' +
      '  if (__pdResponse) { return [{ json: Object.assign({}, __pdOut, { __pd_response: __pdResponse }) }]; }\n' +
      '  return [{ json: __pdOut }];\n' +
      '} catch (e) {\n' +
      '  if (e && e.__pdExit) { return []; }\n' +
      '  throw e;\n' +
      '}';
    return { ok: true, jsCode, params: extracted.params };
  }

  function makePlaceholderCodeNode(step, language, originalCode, ctx) {
    const safe = String(originalCode || '').replace(/\*\//g, '* /');
    const msg = 'Pipedream ' + language + ' step "' + (step.namespace || step.name || 'step') + '" needs manual migration — see CHECKLIST.md';
    const jsCode = '// TODO: Pipedream ' + language + ' step "' + (step.namespace || '') + '" — the n8n Code node executes JavaScript.\n' +
      '// Options: (1) port this to JavaScript, (2) run ' + language + ' in an HTTP microservice and call it with HTTP Request, or (3) self-hosted n8n Execute Command.\n' +
      '// Original Pipedream code (secrets were <redacted> in the export):\n/*\n' + safe + '\n*/\n' +
      'throw new Error(' + JSON.stringify(msg) + ');';
    const node = {
      parameters: { jsCode },
      id: uuidFromSeed(ctx.seed + ':node:' + (step.namespace || 'code')),
      name: '',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [0, 0],
      notes: 'TODO placeholder: ' + language + ' step must be ported. Original code preserved in the Code node comment.',
      notesInFlow: true,
    };
    return node;
  }

  function buildCodeNode(step, ctx) {
    const ins = inspectStep(step, ctx.wf);
    const ns = ins.namespace;
    const nodeName = ctx.stepNodeName.get(step) || ctx.nsToNode[ns] || ns;
    if (ins.language !== 'javascript') {
      const node = makePlaceholderCodeNode(step, ins.language, ins.code || '', ctx);
      node.name = nodeName;
      return node;
    }
    const tr = translatePipedreamCode(ins.code || '', step, ctx);
    if (!tr.ok) {
      const node = makePlaceholderCodeNode(step, 'javascript', ins.code || '', ctx);
      node.name = nodeName;
      node.notes = 'TODO: ' + tr.reason + ' Original code kept in the comment.';
      return node;
    }
    const node = {
      parameters: { jsCode: tr.jsCode },
      id: uuidFromSeed(ctx.seed + ':node:' + ns),
      name: nodeName,
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [0, 0],
    };
    if (ins.propsScan.accounts.length || ins.propsScan.redacted.length) {
      node.notes = 'Check __pdProps for <redacted> secrets and reconnect Pipedream accounts with n8n credentials. See CHECKLIST.md.';
    }
    return node;
  }

  // ---- action builders
  function tpl(v, ctx) { return convertTemplatesInString(v, ctx); }

  function paramsSlack(p, ctx) {
    const channelVal = p.channel || p.channelId || p.conversationId || p.channel_id || '';
    const mode = String(channelVal).startsWith('#') ? 'name' : 'id';
    return {
      select: 'channel',
      channel: { __rl: true, mode, value: tpl(channelVal, ctx) },
      text: tpl(p.text !== undefined ? p.text : (p.message !== undefined ? p.message : ''), ctx),
      otherOptions: {},
    };
  }
  function paramsGoogleSheets(p, ctx, key) {
    const k = String(key || '').toLowerCase();
    let operation = 'append';
    if (/update/.test(k)) operation = 'update';
    else if (/get|read|list/.test(k)) operation = 'read';
    else if (/delete|clear/.test(k)) operation = 'clear';
    const sheetVal = p.sheetName || p.worksheetId || p.worksheetName || p.sheet || p.range || '';
    const params = {
      resource: 'sheet',
      operation,
      documentId: { __rl: true, mode: 'id', value: tpl(p.spreadsheetId || p.spreadsheet || p.documentId || '', ctx) },
      sheetName: { __rl: true, mode: 'name', value: tpl(sheetVal, ctx) },
      options: {},
    };
    if (operation === 'append' || operation === 'update') params.columns = { mappingMode: 'defineBelow', value: {} };
    return params;
  }
  function paramsGmail(p, ctx) {
    return {
      resource: 'message',
      operation: 'send',
      sendTo: tpl(p.to !== undefined ? p.to : (p.toEmail || ''), ctx),
      subject: tpl(p.subject !== undefined ? p.subject : '', ctx),
      message: tpl(p.body !== undefined ? p.body : (p.html !== undefined ? p.html : (p.text !== undefined ? p.text : (p.message !== undefined ? p.message : ''))), ctx),
      options: {},
    };
  }
  function paramsHttp(p, ctx) {
    const method = String(p.method || 'GET').toUpperCase();
    const params = { method, url: tpl(p.url || '', ctx), options: {} };
    if (p.headers && typeof p.headers === 'object' && !Array.isArray(p.headers)) {
      params.sendHeaders = true;
      params.headerParameters = { parameters: Object.entries(p.headers).map(([name, value]) => ({ name, value: tpl(String(value), ctx) })) };
    }
    if (p.params && typeof p.params === 'object' && !Array.isArray(p.params)) {
      params.sendQuery = true;
      params.queryParameters = { parameters: Object.entries(p.params).map(([name, value]) => ({ name, value: tpl(String(value), ctx) })) };
    }
    const body = p.data !== undefined ? p.data : p.body;
    if (body !== undefined && method !== 'GET' && method !== 'HEAD') {
      params.sendBody = true;
      params.specifyBody = 'json';
      params.jsonBody = typeof body === 'string' ? tpl(body, ctx) : '={{ ' + JSON.stringify(body) + ' }}';
    }
    if (p.auth !== undefined) {
      params.options = params.options || {};
    }
    return params;
  }
  function paramsAirtable(p, ctx) {
    return {
      resource: 'record',
      operation: 'create',
      base: { __rl: true, mode: 'id', value: tpl(p.baseId || p.base || '', ctx) },
      table: { __rl: true, mode: 'id', value: tpl(p.tableId || p.table || '', ctx) },
      columns: { mappingMode: 'defineBelow', value: {} },
      options: {},
    };
  }
  function paramsOpenAi(p, ctx) {
    const prompt = p.prompt !== undefined ? p.prompt : (p.messages !== undefined ? p.messages : (p.text !== undefined ? p.text : ''));
    return {
      modelId: { __rl: true, mode: 'id', value: String(p.model || p.modelId || 'gpt-4o-mini') },
      messages: { values: [{ content: tpl(typeof prompt === 'string' ? prompt : JSON.stringify(prompt), ctx) }] },
      options: {},
    };
  }
  function paramsTelegram(p, ctx) {
    return {
      resource: 'message',
      operation: 'sendMessage',
      chatId: tpl(p.chatId || p.chat_id || p.channel || '', ctx),
      text: tpl(p.text !== undefined ? p.text : (p.message !== undefined ? p.message : ''), ctx),
      additionalFields: {},
    };
  }
  function paramsDiscord(p, ctx) {
    return {
      resource: 'message',
      operation: 'send',
      guildId: { __rl: true, mode: 'id', value: tpl(p.guildId || '', ctx) },
      channelId: { __rl: true, mode: 'id', value: tpl(p.channelId || '', ctx) },
      content: tpl(p.content !== undefined ? p.content : (p.message !== undefined ? p.message : ''), ctx),
      options: {},
    };
  }
  function paramsEmailSend(p, ctx) {
    return {
      toEmail: tpl(p.to || '', ctx),
      subject: tpl(p.subject || '', ctx),
      message: tpl(p.body !== undefined ? p.body : (p.html !== undefined ? p.html : (p.text !== undefined ? p.text : '')), ctx),
      options: {},
    };
  }
  function paramsTwilio(p, ctx) {
    return {
      resource: 'sms',
      operation: 'send',
      from: tpl(p.from || '', ctx),
      to: tpl(p.to || '', ctx),
      message: tpl(p.body !== undefined ? p.body : (p.message !== undefined ? p.message : ''), ctx),
      options: {},
    };
  }
  function paramsGoogleCalendar(p, ctx) {
    return {
      resource: 'event',
      operation: 'create',
      calendarId: { __rl: true, mode: 'id', value: tpl(p.calendarId || 'primary', ctx) },
      start: tpl(p.start || p.startTime || '', ctx),
      end: tpl(p.end || p.endTime || '', ctx),
      additionalFields: { summary: tpl(p.summary || p.title || '', ctx) },
    };
  }
  function paramsGitHubIssue(p, ctx) {
    return {
      resource: 'issue',
      operation: 'create',
      owner: { __rl: true, mode: 'name', value: tpl(p.owner || '', ctx) },
      repository: { __rl: true, mode: 'name', value: tpl(p.repo || p.repository || '', ctx) },
      title: tpl(p.title || '', ctx),
      body: tpl(p.body || '', ctx),
      labels: [],
      additionalFields: {},
    };
  }
  function paramsRespond(p, ctx) {
    return { respondWith: 'allIncomingItems', options: {} };
  }
  function paramsWait(p, ctx) {
    let amount = 60, unit = 'seconds';
    if (p.duration !== undefined) amount = Number(p.duration) || amount;
    if (p.ms !== undefined) { amount = Math.max(1, Math.ceil(Number(p.ms) / 1000)); unit = 'seconds'; }
    if (p.seconds !== undefined) { amount = Number(p.seconds) || amount; unit = 'seconds'; }
    if (p.minutes !== undefined) { amount = Number(p.minutes) || amount; unit = 'minutes'; }
    if (p.hours !== undefined) { amount = Number(p.hours) || amount; unit = 'hours'; }
    if (p.days !== undefined) { amount = Number(p.days) || amount; unit = 'days'; }
    return { unit, amount, options: {} };
  }

  const ACTION_PARAM_BUILDERS = {
    'slack-send-message': paramsSlack,
    'google-sheets': paramsGoogleSheets,
    'gmail-send-email': paramsGmail,
    'http-request': paramsHttp,
    'airtable': paramsAirtable,
    'openai': paramsOpenAi,
    'telegram-send-message': paramsTelegram,
    'discord-send-message': paramsDiscord,
    'email-send-email': paramsEmailSend,
    'twilio-send-sms': paramsTwilio,
    'google-calendar': paramsGoogleCalendar,
    'github-create-issue': paramsGitHubIssue,
    'respond': paramsRespond,
    'delay': paramsWait,
    'notion': (p, ctx) => ({ resource: 'page', operation: 'create', options: {} }),
    'google-drive': (p, ctx) => ({ resource: 'file', operation: 'upload', options: {} }),
    'hubspot': (p, ctx) => ({ resource: 'contact', operation: 'create', options: {} }),
    'shopify': (p, ctx) => ({ resource: 'product', operation: 'getAll', options: {} }),
    'mysql': (p, ctx) => ({ operation: 'executeQuery', options: {} }),
    'postgres': (p, ctx) => ({ operation: 'executeQuery', options: {} }),
  };

  function buildActionNode(step, ctx) {
    const ins = inspectStep(step, ctx.wf);
    const ns = ins.namespace;
    const nodeName = ctx.stepNodeName.get(step) || ctx.nsToNode[ns] || ns;
    const p = step.props || {};
    const seed = ctx.seed + ':node:' + ns;
    if (ins.canonical === 'filter') return buildFilterNode(step, ins, ctx, nodeName);
    if (ins.canonical && ACTION_MAP_DEFS[ins.canonical] && ins.canonical !== 'end') {
      const def = ACTION_MAP_DEFS[ins.canonical];
      const builder = ACTION_PARAM_BUILDERS[ins.canonical] || (() => ({}));
      const node = {
        parameters: builder(p, ctx, ins.actionKey),
        id: uuidFromSeed(seed),
        name: nodeName,
        type: def.type,
        typeVersion: def.tv,
        position: [0, 0],
      };
      if (ins.canonical === 'respond') node.notes = 'Returns the incoming items as the HTTP response — adjust body/status if the Pipedream step returned custom values.';
      if (['notion', 'google-drive', 'hubspot', 'shopify', 'mysql', 'postgres', 'openai'].includes(ins.canonical)) {
        node.notes = 'Auto-mapped from Pipedream action `' + ins.actionKey + '` — verify operation and field mapping (original props kept below). Original props: ' + truncate(JSON.stringify(p), 500);
      }
      if (ins.propsScan.redacted.length || ins.propsScan.accounts.length) {
        node.notes = (node.notes ? node.notes + '\n' : '') + 'Re-enter redacted props / reconnect the account on this node. See CHECKLIST.md.';
      }
      return node;
    }
    if (ins.canonical === 'end') {
      return {
        parameters: {},
        id: uuidFromSeed(seed),
        name: nodeName,
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        position: [0, 0],
        notes: 'Pipedream end-workflow step — acts as a stop point; nothing is connected after this node.',
      };
    }
    // placeholder HTTP Request node preserving original props
    const note = 'TODO: Pipedream action `' + String(ins.actionKey || 'unknown') + '` has no direct n8n mapping in this converter.\n' +
      'Rebuild it with a native node or set the URL/method/body on this HTTP Request node.\n' +
      'Original configured props (secrets redacted in export):\n' + truncate(JSON.stringify(p || {}), 1200);
    return {
      parameters: {
        method: 'POST',
        url: 'https://example.invalid/TODO-' + slugify(ins.actionKey || 'action'),
        sendBody: false,
        options: {},
      },
      id: uuidFromSeed(seed),
      name: nodeName,
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [0, 0],
      notes: note,
      notesInFlow: true,
    };
  }

  // ---- condition mapping (filters & if/else & switch)
  function normalizeOp(op) {
    const s = String(op || 'eq').toLowerCase().replace(/\s+/g, '');
    if (['eq', '==', '===', 'equals', 'is', 'isequalto', 'equal', '='].includes(s)) return 'equals';
    if (['neq', '!=', '!==', 'notequals', 'isnot', 'notequal', 'isnotequalto', '<>'].includes(s)) return 'notEquals';
    if (['gt', '>', 'greaterthan', 'isgreaterthan'].includes(s)) return 'gt';
    if (['gte', '>=', 'greaterthanorequalto', 'isgreaterthanorequalto'].includes(s)) return 'gte';
    if (['lt', '<', 'lessthan', 'islessthan'].includes(s)) return 'lt';
    if (['lte', '<=', 'lessthanorequalto', 'islessthanorequalto'].includes(s)) return 'lte';
    if (['contains', 'includes', 'contain'].includes(s)) return 'contains';
    if (['notcontains', 'doesnotcontain', 'notincludes'].includes(s)) return 'notContains';
    if (['startswith', 'beginswith'].includes(s)) return 'startsWith';
    if (['endswith'].includes(s)) return 'endsWith';
    if (['isempty', 'empty', 'doesnotexist', 'notexists'].includes(s)) return 'empty';
    if (['isnotempty', 'notempty', 'exists'].includes(s)) return 'notEmpty';
    if (['regex', 'matches'].includes(s)) return 'regex';
    if (['true', 'istrue'].includes(s)) return 'true';
    if (['false', 'isfalse'].includes(s)) return 'false';
    return 'equals';
  }

  function parseRuleObject(r) {
    if (!r || typeof r !== 'object') return null;
    const left = r.left !== undefined ? r.left : (r.a !== undefined ? r.a : (r.lhs !== undefined ? r.lhs : (r.value !== undefined ? r.value : (r.field !== undefined ? r.field : (r.operand1 !== undefined ? r.operand1 : r.input)))));
    const right = r.right !== undefined ? r.right : (r.b !== undefined ? r.b : (r.rhs !== undefined ? r.rhs : (r.compare !== undefined ? r.compare : (r.to !== undefined ? r.to : (r.compareValue !== undefined ? r.compareValue : (r.operand2 !== undefined ? r.operand2 : r.value2))))));
    const op = normalizeOp(r.op !== undefined ? r.op : (r.operator !== undefined ? r.operator : (r.type !== undefined ? r.type : r.comparator)));
    if (left === undefined) return null;
    return { left, right, op };
  }

  function toN8nCondition(rule, ctx) {
    const op = rule.op;
    let leftVal = rule.left;
    let rightVal = rule.right;
    const convertOperand = (v, isLeft) => {
      if (v === undefined || v === null) return '';
      if (typeof v === 'string') {
        if (/\{\{[\s\S]*?\}\}/.test(v)) return convertTemplatesInString(v, ctx);
        const looksNumeric = /^-?\d+(\.\d+)?$/.test(v.trim());
        if (!isLeft && /^true$|^false$/i.test(v.trim())) return v.trim().toLowerCase();
        if (isLeft && (/^steps\./.test(v.trim()) || /^-?\d/.test(v.trim()))) {
          if (/^-?\d/.test(v.trim())) return v.trim();
          return '={{ ' + convertPdExpr(v.trim(), ctx) + ' }}';
        }
        // plain string left operand -> static value
        return v;
      }
      if (typeof v === 'number' || typeof v === 'boolean') return String(v);
      return '={{ ' + JSON.stringify(v) + ' }}';
    };
    leftVal = convertOperand(leftVal, true);
    rightVal = convertOperand(rightVal, false);
    const numericOps = ['gt', 'gte', 'lt', 'lte'];
    let type = 'string';
    if (numericOps.includes(op)) type = 'number';
    else if (op === 'true' || op === 'false') type = 'boolean';
    else if (typeof rightVal === 'string' && /^-?\d+(\.\d+)?$/.test(rightVal.trim()) && /^-?\d+(\.\d+)?$/.test(String(leftVal).replace(/^=\{\{\s*|\s*\}\}$/g, ''))) type = 'number';
    const operator = { type, operation: op };
    if (op === 'empty' || op === 'notEmpty') {
      return { id: uuidFromSeed('cond:' + JSON.stringify(rule)), leftValue: leftVal, rightValue: '', operator };
    }
    return { id: uuidFromSeed('cond:' + JSON.stringify(rule)), leftValue: leftVal, rightValue: rightVal, operator };
  }

  function buildConditionsFromRules(rules, ctx, errs) {
    // rules can be { t:'AND'|'OR', r:[...] }, an array of rules, or a single rule
    let combinator = 'and';
    let list = [];
    if (Array.isArray(rules)) list = rules;
    else if (rules && typeof rules === 'object') {
      if (Array.isArray(rules.r)) {
        if (/or/i.test(String(rules.t || rules.combinator || ''))) combinator = 'or';
        list = rules.r;
      } else if (Array.isArray(rules.rules)) {
        if (/or/i.test(String(rules.t || rules.combinator || ''))) combinator = 'or';
        list = rules.rules;
      } else {
        list = [rules];
      }
    }
    const conds = [];
    for (const item of list) {
      const parsed = parseRuleObject(item);
      if (!parsed) { if (errs) errs.push('Unparsed rule: ' + truncate(JSON.stringify(item), 120)); continue; }
      conds.push(toN8nCondition(parsed, ctx));
    }
    if (!conds.length) {
      if (errs) errs.push('No parsable rule found — placeholder condition `true` inserted; review manually.');
      conds.push({ id: uuidFromSeed('cond:placeholder:' + (errs ? errs.length : 0)), leftValue: '={{ true }}', rightValue: 'true', operator: { type: 'boolean', operation: 'true' } });
    }
    return {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: conds,
        combinator,
      },
      review: conds.length === 0 || !!(errs && errs.length),
    };
  }

  function buildFilterNode(step, ins, ctx, nodeName) {
    const p = step.props || {};
    const left = p.value !== undefined ? p.value : (p.left !== undefined ? p.left : (p.input !== undefined ? p.input : p.field));
    const right = p.compare !== undefined ? p.compare : (p.right !== undefined ? p.right : (p.value2 !== undefined ? p.value2 : p.compareValue));
    const opRaw = p.condition !== undefined ? p.condition : (p.op !== undefined ? p.op : (p.operator !== undefined ? p.operator : 'eq'));
    const exitSemantics = /exit/i.test(String(ins.actionKey || ''));
    const errs = [];
    let conds;
    if (typeof p.rules === 'object' && p.rules) {
      conds = buildConditionsFromRules(p.rules, ctx, errs);
    } else if (left !== undefined) {
      const rule = { left, right, op: normalizeOp(opRaw) };
      conds = buildConditionsFromRules([rule], ctx, errs);
    } else {
      conds = buildConditionsFromRules({}, ctx, errs);
    }
    return {
      parameters: {
        conditions: conds.conditions,
        options: {},
        ...(exitSemantics ? {} : {}),
      },
      id: uuidFromSeed(ctx.seed + ':node:' + ins.namespace),
      name: nodeName,
      type: 'n8n-nodes-base.if',
      typeVersion: 2.2,
      position: [0, 0],
      notes: exitSemantics
        ? 'Pipedream filter (exit workflow on condition): the TRUE output continues, FALSE ends the workflow — swap outputs if your filter exits when the condition holds.'
        : 'Pipedream filter mapped to an If node — verify operator/value.',
    };
  }

  // ---- control-flow builders
  function routeDeploymentId(route) {
    if (!route) return null;
    if (typeof route === 'object') {
      if (route.route && route.route.pipeline && route.route.pipeline.deploymentId) return route.route.pipeline.deploymentId;
      if (route.pipeline && route.pipeline.deploymentId) return route.pipeline.deploymentId;
      if (route.deploymentId) return route.deploymentId;
    }
    return typeof route === 'string' ? route : null;
  }
  function branchStepsFor(wf, route) {
    const depId = routeDeploymentId(route);
    if (depId && wf.deployments && wf.deployments[depId] && Array.isArray(wf.deployments[depId].steps)) return wf.deployments[depId].steps;
    if (route && typeof route === 'object' && Array.isArray(route.steps)) return route.steps;
    return [];
  }

  function buildWorkflow(wf) {
    const ctx = {
      wf,
      seed: wf.id || (wf.name + '|' + wf.filePath),
      nodes: [],
      edges: [],
      names: new Set(),
      nsToNode: {},
      stepNodeName: new Map(),
      triggerNodeName: null,
      triggerNames: new Set(),
      reviewNotes: [],
    };
    const uniqueName = (desired) => {
      let base = String(desired == null ? 'Node' : desired).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'Node';
      let name = base;
      let i = 2;
      while (ctx.names.has(name)) name = base + ' ' + i++;
      ctx.names.add(name);
      return name;
    };

    // pass 1 — name every step (main + deployments) so expressions can be resolved
    const allSteps = collectAllSteps(wf);
    // control-flow steps get their node name from step name/namespace
    for (const s of allSteps) {
      const desired = s.name || s.namespace || 'step';
      const nm = uniqueName(desired);
      ctx.stepNodeName.set(s, nm);
      if (s.namespace) ctx.nsToNode[s.namespace] = nm;
    }

    // triggers
    const needsRespond = workflowUsesRespond(wf);
    const triggerNodes = [];
    const triggerList = (wf.triggers && wf.triggers.length) ? wf.triggers : [{ type: 'manual', disabled: false, props: {} }];
    triggerList.forEach((t, idx) => {
      const tn = buildTriggerNode(t, idx, wf, ctx, uniqueName, needsRespond, triggerNodes.length);
      if (tn) { triggerNodes.push(tn); ctx.nodes.push(tn); }
    });
    if (!triggerNodes.length) {
      const nm = uniqueName('Manual Trigger');
      const tn = { parameters: {}, id: uuidFromSeed(ctx.seed + ':trigger:manual'), name: nm, type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0] };
      triggerNodes.push(tn); ctx.nodes.push(tn);
      ctx.triggerNames.add(nm);
      ctx.triggerNodeName = nm;
    } else {
      ctx.triggerNodeName = triggerNodes[0].name;
      triggerNodes.forEach((n) => ctx.triggerNames.add(n.name));
    }

    const hasHttpTrigger = triggerNodes.some((n) => n.type === 'n8n-nodes-base.webhook');
    const hasExplicitRespond = allSteps.some((s) => {
      const ins = inspectStep(s, wf);
      return (ins.kind === 'action' && ins.canonical === 'respond');
    });

    ctx.connect = (frontier, toNode) => {
      for (const f of frontier) ctx.edges.push({ from: f.from, out: f.out || 0, to: toNode });
    };

    // recursive sequence builder
    function buildSequence(steps, frontier) {
      let cur = frontier;
      const list = Array.isArray(steps) ? steps : [];
      for (const raw of list) {
        let step = raw;
        if (!step || typeof step !== 'object') continue;
        // resolve stub references (only namespace) against main steps / deployments
        if (!step.uses && !step.props && !step.component_key && !step.key && step.namespace) {
          const full = findStepByNamespace(wf, step.namespace);
          if (full && full !== step) step = full;
        }
        if (step.disabled) continue; // skipped (listed in report)
        const ins = inspectStep(step, wf);
        if (ins.kind === 'control') {
          cur = buildControlFlow(step, ins, cur, buildSequence);
          continue;
        }
        let node;
        if (ins.kind === 'code') node = buildCodeNode(step, ctx);
        else if (ins.kind === 'action') node = buildActionNode(step, ctx);
        else {
          const nm = ctx.stepNodeName.get(step) || ctx.nsToNode[step.namespace] || uniqueName(step.namespace || 'placeholder');
          node = {
            parameters: {},
            id: uuidFromSeed(ctx.seed + ':node:' + (step.namespace || nm)),
            name: nm,
            type: 'n8n-nodes-base.httpRequest',
            typeVersion: 4.2,
            position: [0, 0],
            notes: 'TODO: unrecognised Pipedream step `' + (step.namespace || '') + '`. Original step JSON:\n' + truncate(JSON.stringify(step), 1200),
            notesInFlow: true,
          };
        }
        // name must match pass-1 mapping if node uses it
        if (!node.name) node.name = ctx.stepNodeName.get(step) || ctx.nsToNode[step.namespace] || uniqueName(step.namespace || 'node');
        ctx.nodes.push(node);
        ctx.connect(cur, node.name);
        cur = [{ from: node.name, out: 0 }];
      }
      return cur;
    }

    function buildControlFlow(step, ins, frontier, recurse) {
      const cf = (step.props && step.props._controlFlow) || {};
      const baseName = ctx.stepNodeName.get(step) || ctx.nsToNode[step.namespace] || uniqueName(step.namespace || 'Control');
      const type = String(cf.type || '').toLowerCase();

      if (type === 'ifelse') {
        const ifelse = cf.ifelse || cf;
        const ifElses = Array.isArray(ifelse.ifElses) ? ifelse.ifElses : (Array.isArray(ifelse.if_elses) ? ifelse.if_elses : (Array.isArray(ifelse.branches) ? ifelse.branches : []));
        const elseRoute = ifelse._else || ifelse.else || ifelse.default || null;
        function buildChain(index, prevFrontier, nodeNameDesired) {
          if (index >= ifElses.length) {
            const elseSteps = branchStepsFor(wf, elseRoute);
            if (elseSteps.length) return recurse(elseSteps, prevFrontier);
            return prevFrontier;
          }
          const branch = ifElses[index] || {};
          const nm = index === 0 ? nodeNameDesired : uniqueName(baseName + ' (else if ' + (index + 1) + ')');
          const errs = [];
          const conds = buildConditionsFromRules(branch.rules || branch.condition || branch.conditions || {}, ctx, errs);
          if (errs.length) ctx.reviewNotes.push('If node `' + nm + '`: ' + errs.join(' '));
          const ifNode = {
            parameters: { conditions: conds.conditions, options: {} },
            id: uuidFromSeed(ctx.seed + ':if:' + nm),
            name: nm,
            type: 'n8n-nodes-base.if',
            typeVersion: 2.2,
            position: [0, 0],
          };
          if (errs.length) ifNode.notes = 'Review condition: ' + errs.join(' ');
          ctx.nodes.push(ifNode);
          ctx.connect(prevFrontier, nm);
          const trueSteps = branchStepsFor(wf, branch.route || branch);
          const trueEnds = trueSteps.length ? recurse(trueSteps, [{ from: nm, out: 0 }]) : [{ from: nm, out: 0 }];
          const falseEnds = buildChain(index + 1, [{ from: nm, out: 1 }]);
          return trueEnds.concat(falseEnds);
        }
        return buildChain(0, frontier, baseName);
      }

      if (type === 'switch') {
        const sw = cf.switch || cf;
        const cases = Array.isArray(sw.cases) ? sw.cases : (Array.isArray(sw.rules) ? sw.rules : (Array.isArray(sw.branches) ? sw.branches : []));
        const defRoute = sw.default || sw._default || sw._else || sw.else || null;
        const errs = [];
        const values = cases.map((c, i) => {
          const cname = c.n || c.name || c.label || ('case ' + (i + 1));
          const conds = buildConditionsFromRules(c.rules || c.condition || c.conditions || {}, ctx, errs);
          return { cond: conds.conditions, cname, c };
        });
        if (!values.length) {
          // cannot parse switch — placeholder NoOp + flatten branches
          const nm = baseName;
          const node = { parameters: {}, id: uuidFromSeed(ctx.seed + ':sw:' + nm), name: nm, type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [0, 0], notes: 'TODO: switch control flow had no parsable cases — rebuild manually. Original block: ' + truncate(JSON.stringify(cf), 800), notesInFlow: true };
          ctx.nodes.push(node);
          ctx.connect(frontier, nm);
          return [{ from: nm, out: 0 }];
        }
        const nm = baseName;
        const defSteps = branchStepsFor(wf, defRoute);
        const swNode = {
          parameters: {
            rules: {
              values: values.map((v) => ({
                conditions: v.cond,
                renameOutput: true,
                outputKey: String(v.cname).replace(/[^A-Za-z0-9 _-]/g, ' ').trim() || 'case',
              })),
            },
            options: defSteps.length ? { fallbackOutput: 'extra' } : {},
          },
          id: uuidFromSeed(ctx.seed + ':switch:' + nm),
          name: nm,
          type: 'n8n-nodes-base.switch',
          typeVersion: 3.2,
          position: [0, 0],
        };
        if (errs.length) {
          swNode.notes = 'Review switch rules: ' + errs.join(' ');
          ctx.reviewNotes.push('Switch node `' + nm + '`: ' + errs.join(' '));
        }
        ctx.nodes.push(swNode);
        ctx.connect(frontier, nm);
        let ends = [];
        values.forEach((v, i) => {
          const bsteps = branchStepsFor(wf, v.c.route || v.c);
          if (bsteps.length) ends = ends.concat(recurse(bsteps, [{ from: nm, out: i }]));
          else ends.push({ from: nm, out: i });
        });
        if (defSteps.length) ends = ends.concat(recurse(defSteps, [{ from: nm, out: values.length }]));
        return ends;
      }

      if (type === 'parallel') {
        // no native parallel block: placeholder + flattened branches (review)
        const nm = baseName;
        const node = { parameters: {}, id: uuidFromSeed(ctx.seed + ':par:' + nm), name: nm, type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [0, 0], notes: 'TODO: Pipedream parallel branches — n8n has no identical block; recreate as separate branches. Original block: ' + truncate(JSON.stringify(cf), 800), notesInFlow: true };
        ctx.nodes.push(node);
        ctx.connect(frontier, nm);
        ctx.reviewNotes.push('Parallel block `' + nm + '` flattened — rebuild branches manually.');
        let cur = [{ from: nm, out: 0 }];
        const par = cf.parallel || cf;
        if (par && typeof par === 'object' && !Array.isArray(par)) {
          for (const key of Object.keys(par)) {
            const bsteps = branchStepsFor(wf, par[key]);
            if (bsteps.length) cur = recurse(bsteps, cur);
          }
        }
        return cur;
      }

      // unknown control flow -> placeholder node, continue chain
      const nm = baseName;
      const node = { parameters: {}, id: uuidFromSeed(ctx.seed + ':cf:' + nm), name: nm, type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [0, 0], notes: 'TODO: unsupported control flow type `' + String(cf.type || 'unknown') + '` — rebuild manually. Original block: ' + truncate(JSON.stringify(cf), 800), notesInFlow: true };
      ctx.nodes.push(node);
      ctx.connect(frontier, nm);
      ctx.reviewNotes.push('Unsupported control flow `' + String(cf.type || 'unknown') + '` at `' + nm + '` left as placeholder.');
      return [{ from: nm, out: 0 }];
    }

    // build main chain
    const startFrontier = triggerNodes.map((n) => ({ from: n.name, out: 0 }));
    let ends = buildSequence(wf.steps || [], startFrontier);
    // unreferenced deployments: append a placeholder note? collect for review
    const referencedDeps = new Set();
    for (const s of allSteps) {
      const cf = s.props && s.props._controlFlow;
      if (cf) {
        const text = JSON.stringify(cf);
        for (const mm of text.matchAll(/"deploymentId"\s*:\s*"([^"]+)"/g)) referencedDeps.add(mm[1]);
      }
    }
    const orphanDeps = Object.keys(wf.deployments || {}).filter((d) => !referencedDeps.has(d));
    if (orphanDeps.length) ctx.reviewNotes.push('Deployment(s) not referenced by any control-flow step in main steps: ' + orphanDeps.join(', ') + ' — check for nested control flow.');

    // webhook respond node
    if (hasHttpTrigger && needsRespond && !hasExplicitRespond) {
      const nm = uniqueName('Respond to Webhook');
      const respNode = {
        parameters: {
          respondWith: 'json',
          responseBody: '={{ $json.__pd_response ? $json.__pd_response.body : $json }}',
          options: { responseCode: 200 },
        },
        id: uuidFromSeed(ctx.seed + ':respond'),
        name: nm,
        type: 'n8n-nodes-base.respondToWebhook',
        typeVersion: 1.1,
        position: [0, 0],
        notes: 'Pipedream `$.respond()` detected. Status/headers are hard-coded to 200/JSON — adjust if the code returned a dynamic status or custom headers.',
      };
      ctx.nodes.push(respNode);
      // if ends is only the trigger frontier (no steps), still connect
      ctx.connect(ends, nm);
      ends = [{ from: nm, out: 0 }];
    }

    // layout (BFS levels)
    const outgoing = new Map();
    for (const e of ctx.edges) {
      if (!outgoing.has(e.from)) outgoing.set(e.from, []);
      outgoing.get(e.from).push(e.to);
    }
    const level = new Map();
    const queue = [];
    for (const t of triggerNodes) { level.set(t.name, 0); queue.push(t.name); }
    let changed = true, guard = 0;
    while (changed && guard++ < 500) {
      changed = false;
      for (const [from, tos] of outgoing) {
        if (!level.has(from)) continue;
        for (const to of tos) {
          const nl = level.get(from) + 1;
          if (!level.has(to) || level.get(to) < nl) { level.set(to, nl); changed = true; }
        }
      }
    }
    let maxL = 0;
    for (const v of level.values()) maxL = Math.max(maxL, v);
    for (const n of ctx.nodes) if (!level.has(n.name)) level.set(n.name, ++maxL);
    const rowsPerLevel = {};
    for (const n of ctx.nodes) {
      const l = level.get(n.name);
      const row = rowsPerLevel[l] || 0;
      rowsPerLevel[l] = row + 1;
      n.position = [40 + l * 260, 80 + row * 150];
    }

    // connections
    const byFrom = new Map();
    for (const e of ctx.edges) {
      if (!byFrom.has(e.from)) byFrom.set(e.from, new Map());
      const outs = byFrom.get(e.from);
      if (!outs.has(e.out)) outs.set(e.out, []);
      const arr = outs.get(e.out);
      if (!arr.some((x) => x.node === e.to)) arr.push({ node: e.to, type: 'main', index: 0 });
    }
    const connections = {};
    for (const n of ctx.nodes) {
      const m = byFrom.get(n.name);
      if (!m) continue;
      const maxOut = Math.max.apply(null, Array.from(m.keys()));
      const main = [];
      for (let i = 0; i <= maxOut; i++) main.push(m.get(i) || []);
      connections[n.name] = { main };
    }

    // clean undefined notes fields
    const nodes = ctx.nodes.map((n) => {
      const o = {};
      for (const k of Object.keys(n)) if (n[k] !== undefined) o[k] = n[k];
      return o;
    });

    const n8n = {
      name: wf.name || 'Imported workflow',
      nodes,
      connections,
      settings: { executionOrder: 'v1' },
      staticData: null,
      pinData: {},
      meta: { templateCredsSetupCompleted: false },
      active: false,
      versionId: uuidFromSeed(ctx.seed + ':version'),
      tags: [],
    };
    return { workflow: n8n, reviewNotes: ctx.reviewNotes, triggerNames: triggerNodes.map((n) => n.name), nodeCount: nodes.length };
  }

  function buildTriggerNode(t, idx, wf, ctx, uniqueName, needsRespond, existingCount) {
    const type = String(t.type || 'manual').toLowerCase();
    const p = t.props || {};
    const seed = ctx.seed + ':trigger:' + idx;
    const suffix = idx > 0 ? ' ' + (idx + 1) : '';

    const setNote = (n, note) => { if (note) { n.notes = note; n.notesInFlow = true; } return n; };

    if (type === 'http') {
      const nm = uniqueName('Webhook' + suffix);
      const path = sanitizeWebhookPath(p.path || p.url || ('pipedream-' + idx));
      const authRedacted = p.auth !== undefined || p.authentication || p.authProvisionId || p.api_key !== undefined || p.apiKey !== undefined;
      let mode = String(p.method || 'GET').toUpperCase();
      if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(mode)) mode = 'GET';
      const node = {
        parameters: {
          httpMethod: mode,
          path,
          responseMode: needsRespond ? 'responseNode' : 'onReceived',
          options: {},
        },
        id: uuidFromSeed(seed),
        name: nm,
        type: 'n8n-nodes-base.webhook',
        typeVersion: 2,
        position: [0, 0],
        webhookId: uuidFromSeed(ctx.seed + ':webhook:' + idx),
      };
      if (authRedacted) node.notes = 'Pipedream endpoint auth/API key was `<redacted>`. Configure Header Auth or Basic Auth on this Webhook node (Options → Authentication) and update the caller.';
      return node;
    }
    if (type === 'timer' || type === 'schedule') {
      const nm = uniqueName('Schedule Trigger' + suffix);
      const rule = { interval: [] };
      const opts = {};
      if (p.cron) rule.interval.push({ field: 'cronExpression', expression: String(p.cron).trim() });
      else if (p.cron_expression) rule.interval.push({ field: 'cronExpression', expression: String(p.cron_expression).trim() });
      else if (p.interval_seconds !== undefined || p.intervalSeconds !== undefined || p.seconds !== undefined) {
        const sec = Number(p.interval_seconds !== undefined ? p.interval_seconds : (p.intervalSeconds !== undefined ? p.intervalSeconds : p.seconds)) || 60;
        if (sec % 3600 === 0) rule.interval.push({ field: 'hours', hoursInterval: sec / 3600 });
        else if (sec % 60 === 0) rule.interval.push({ field: 'minutes', minutesInterval: sec / 60 });
        else rule.interval.push({ field: 'seconds', secondsInterval: sec });
      } else if (typeof p.interval === 'string') {
        const m = p.interval.match(/^(\d+)\s*([smhd])$/i);
        if (m) {
          const n = Number(m[1]);
          const u = m[2].toLowerCase();
          if (u === 's') rule.interval.push({ field: 'seconds', secondsInterval: n });
          else if (u === 'm') rule.interval.push({ field: 'minutes', minutesInterval: n });
          else if (u === 'h') rule.interval.push({ field: 'hours', hoursInterval: n });
          else if (u === 'd') rule.interval.push({ field: 'days', daysInterval: n });
        } else rule.interval.push({ field: 'hours', hoursInterval: 1 });
      } else rule.interval.push({ field: 'hours', hoursInterval: 1 });
      if (p.timezone) opts.timezone = String(p.timezone);
      const params = { rule };
      if (Object.keys(opts).length) params.options = opts;
      const node = {
        parameters: params,
        id: uuidFromSeed(seed),
        name: nm,
        type: 'n8n-nodes-base.scheduleTrigger',
        typeVersion: 1.2,
        position: [0, 0],
      };
      if (p.timezone) node.notes = 'Timezone from Pipedream: ' + p.timezone;
      return node;
    }
    if (type === 'form') {
      const nm = uniqueName('Form Trigger' + suffix);
      const node = {
        parameters: {
          path: sanitizeWebhookPath(p.path || ('pipedream-form' + (idx ? '-' + idx : ''))),
          formTitle: wf.name || 'Pipedream form',
          formFields: { values: [{ fieldLabel: 'TODO: rebuild Pipedream form field', required: false }] },
          options: {},
        },
        id: uuidFromSeed(seed),
        name: nm,
        type: 'n8n-nodes-base.formTrigger',
        typeVersion: 2.2,
        position: [0, 0],
      };
      return setNote(node, 'Pipedream form fields must be rebuilt here. Original trigger props: ' + truncate(JSON.stringify(p), 600));
    }
    if (type === 'email') {
      const nm = uniqueName('Email Trigger (IMAP)' + suffix);
      const node = {
        parameters: { mailbox: 'INBOX', options: {} },
        id: uuidFromSeed(seed),
        name: nm,
        type: 'n8n-nodes-base.emailReadImap',
        typeVersion: 2,
        position: [0, 0],
      };
      return setNote(node, 'Pipedream gave this workflow an email address. Connect an IMAP credential (or replace with a provider webhook). Original props: ' + truncate(JSON.stringify(p), 500));
    }
    if (type === 'source') {
      const key = triggerComponentKey(t);
      const match = sourceTriggerMatch(key);
      if (match) {
        const nm = uniqueName(match.label + suffix);
        const node = {
          parameters: {},
          id: uuidFromSeed(seed),
          name: nm,
          type: match.type,
          typeVersion: match.tv,
          position: [0, 0],
        };
        return setNote(node, 'Mapped from Pipedream source trigger `' + key + '`. Re-select credential/event after import. Original props: ' + truncate(JSON.stringify(p), 500));
      }
      const nm = uniqueName('Manual Trigger' + suffix);
      const node = {
        parameters: {},
        id: uuidFromSeed(seed),
        name: nm,
        type: 'n8n-nodes-base.manualTrigger',
        typeVersion: 1,
        position: [0, 0],
      };
      return setNote(node, 'TODO: Pipedream source trigger `' + (key || 'unknown') + '` — replace with the app trigger (or Schedule Trigger + polling). Original trigger props: ' + truncate(JSON.stringify(p), 500));
    }
    // manual / unknown
    const nm = uniqueName((type === 'manual' ? 'Manual Trigger' : 'Manual Trigger (placeholder)') + suffix);
    const node = {
      parameters: {},
      id: uuidFromSeed(seed),
      name: nm,
      type: 'n8n-nodes-base.manualTrigger',
      typeVersion: 1,
      position: [0, 0],
    };
    if (type !== 'manual') return setNote(node, 'TODO: Pipedream trigger type `' + type + '` is not auto-mapped — replace this placeholder. Original trigger props: ' + truncate(JSON.stringify(p), 500));
    if (!(wf.triggers || []).length) return setNote(node, 'TODO: no trigger was present in the export (GitHub Sync YAML or partial JSON). Add the real trigger and remove this placeholder.');
    return node;
  }

  function convertWorkflow(wf) {
    const res = buildWorkflow(wf);
    return { workflow: res.workflow, reviewNotes: res.reviewNotes, nodeCount: res.nodeCount };
  }

  // ============================================================================ 7. outputs & reports

  function buildChecklistMd(project, unlocked) {
    const lines = [];
    lines.push('# Pipedream → n8n migration checklist');
    lines.push('');
    lines.push('- Project: `' + project.projectName + '`');
    lines.push('- Workflows in export: ' + project.workflows.length + (project.skipped.length ? ' (+' + project.skipped.length + ' skipped in manifest)' : ''));
    lines.push('- Generated: ' + new Date().toISOString() + ' by Pipedream → n8n Migration Kit (client-side, files never uploaded)');
    lines.push('- Source schema: ' + (project.schema || 'n/a'));
    lines.push('- Independent tool. Not affiliated with Pipedream, Workday, or n8n.');
    lines.push('');
    lines.push('## 0. Do these first');
    lines.push('');
    lines.push('1. **Import the n8n JSON** — n8n editor → Workflows → Import from File, or run the API script:');
    lines.push('   ```bash');
    lines.push('   export N8N_BASE_URL="https://your-instance.app.n8n.cloud"   # or http://localhost:5678');
    lines.push('   export N8N_API_KEY="..."                                    # n8n → Settings → n8n API');
    lines.push('   ./import-to-n8n.sh            # dry run first, then: ./import-to-n8n.sh --execute');
    lines.push('   ```');
    lines.push('2. **Reconnect credentials** — OAuth tokens and API keys are never exported. Create each credential listed below in n8n.');
    lines.push('3. **Re-enter secrets** — every `<redacted>` prop must be filled again (in n8n credentials or node fields).');
    lines.push('4. **Re-point webhooks** — Pipedream\'s `*.m.pipedream.net` URLs die with the service. Update callers to the n8n webhook URL.');
    lines.push('5. **Back up Data Store / File Store now** — these are *not* in the export and are deleted on **2027-04-30**. See section 3.');
    lines.push('6. **Review placeholders** — steps marked TODO (Python/Go/Bash, npm packages, unmapped actions) are preserved as placeholder nodes, never silently dropped.');
    lines.push('7. **Test in n8n** with the real credential, then deactivate the Pipedream workflow (or keep both side by side until cut-over).');
    lines.push('');
    lines.push('> Deadlines from Pipedream\'s public docs: Workflows deprecated 2026-12-17; export tools available until 2027-04-30; Workflows data (including Data Store and File Store) deleted 2027-04-30. Zapier\'s blog says the export deadline is 2027-03-31 — treat March as the safe cutoff.');
    lines.push('');
    lines.push('## 1. Project-level warnings');
    lines.push('');
    if (project.truncated) lines.push('- **Export truncated**: ' + (project.truncatedReason || 'limit reached') + '. Move the rest of the workflows to another project and export again.');
    if (project.skipped.length) {
      lines.push('- Workflows skipped by the export manifest:');
      for (const s of project.skipped) lines.push('  - `' + s.name + '` — ' + s.status + (s.warnings && s.warnings.length ? ' — ' + s.warnings.join('; ') : ''));
    }
    if (project.parseErrors.length) {
      lines.push('- Parse problems:');
      for (const e of project.parseErrors) lines.push('  - `' + e.path + '`: ' + e.error);
    }
    if (!project.truncated && !project.skipped.length && !project.parseErrors.length) lines.push('- None.');
    lines.push('');
    lines.push('## 2. Per-workflow checklists');
    lines.push('');
    for (const wf of project.workflows) {
      const a = wf.analysis || analyzeWorkflow(wf);
      lines.push('### ' + wf.name + ' (`' + wf.filePath + '`)');
      lines.push('');
      lines.push('- Difficulty: **' + a.signal.toUpperCase() + '** — estimated manual effort ' + a.estimate);
      lines.push('- Source: ' + wf.source + (wf.manifestEntry && wf.manifestEntry.hashid ? ' (' + wf.manifestEntry.hashid + ')' : '') + (wf.inactive ? ' · inactive in Pipedream' : ''));
      lines.push('- Converted file: `n8n/' + slugify(project.projectName) + '/' + slugify(wf.name) + '.json`');
      lines.push('');
      if (wf.raw && wf.source !== 'github-sync') {
        // include original steps for manual ports
        lines.push('#### Original Pipedream steps (for manual rebuild)');
        lines.push('');
        const all = collectAllSteps(wf);
        for (const st of all) {
          const ins = inspectStep(st, wf);
          if (ins.kind === 'code' && ins.language !== 'javascript') {
            lines.push('**`' + ins.namespace + '` — ' + ins.language + ' code**');
            lines.push('');
            lines.push('```' + (ins.language === 'python' ? 'python' : ins.language === 'go' ? 'go' : 'bash'));
            lines.push(String(ins.code || '').slice(0, 4000));
            lines.push('```');
            lines.push('');
          } else if (ins.kind === 'action' && !ins.canonical) {
            lines.push('**`' + ins.namespace + '` — unmapped action `' + ins.actionKey + '`**');
            lines.push('');
            lines.push('```json');
            lines.push(JSON.stringify(st.props || {}, null, 2).slice(0, 1500));
            lines.push('```');
            lines.push('');
          }
        }
      }
      lines.push('#### TODO before activating');
      lines.push('');
      if (a.checklist.length) a.checklist.forEach((c, i) => lines.push((i + 1) + '. ' + c));
      else lines.push('1. Review and test — no manual TODOs were detected.');
      lines.push('');
    }
    lines.push('## 3. Data Store / File Store — what the export never contains');
    lines.push('');
    lines.push('Pipedream\'s `project_export` ZIP contains workflow structure and configured props only. **Not included:** Data Store records, File Store files, event history, environment variables, OAuth tokens/secret props, and private multi-file component code.');
    lines.push('');
    lines.push('If any workflow above is marked Data Store / File Store:');
    lines.push('');
    lines.push('1. Log in to Pipedream and open the Data Store used by the workflow → export/download the records now (CSV or copy them out). Rebuild them in **n8n Data Tables** (or Postgres/MySQL/Airtable if you need SQL).');
    lines.push('2. Open the File Store → download the files. Upload them to n8n binary storage, an S3 bucket, or Google Drive.');
    lines.push('3. Re-create environment variables in n8n (Settings → Variables, or instance env) — the converted Code nodes read them via `$env.NAME`.');
    lines.push('4. All Workflows data is **permanently deleted on 2027-04-30**.');
    lines.push('');
    lines.push('Docs: https://pipedream.com/docs/workflows/data-management/file-stores · https://pipedream.com/docs/workflows/export-workflows');
    lines.push('');
    lines.push('## 4. Concept mapping quick reference');
    lines.push('');
    lines.push('| Pipedream | n8n |');
    lines.push('| --- | --- |');
    lines.push('| HTTP trigger (`/path`) | Webhook node (`/webhook/<path>`) + Respond to Webhook when `$.respond` is used |');
    lines.push('| Timer trigger (`cron`, `timezone`) | Schedule Trigger (cron expression; set timezone) |');
    lines.push('| Form trigger | Form Trigger (rebuild fields) |');
    lines.push('| App event source | Native app Trigger node (or Schedule Trigger polling) |');
    lines.push('| If/else, Switch | If, Switch |');
    lines.push('| Filter | If |');
    lines.push('| Delay / wait | Wait |');
    lines.push('| Node.js code step | Code node + Pipedream compatibility shim (`steps.*`, `$.export`, `$.flow.exit`, `$.respond`, `axios($, cfg)`) |');
    lines.push('| `steps.x.$return_value` | `$(\'x\').first().json.$return_value` (shim handles this) |');
    lines.push('| `$.export("k", v)` | returned JSON key `k` (shim) |');
    lines.push('| `$.respond({...})` | Respond to Webhook node (JSON body from `__pd_response.body`) |');
    lines.push('| `process.env.X` | `$env.X` (create the variable in n8n) |');
    lines.push('| Registry action | Native n8n node for ~20 common apps; otherwise HTTP Request placeholder + original props |');
    lines.push('| Data Store (`this.dataStore`) | n8n Data Tables / database — **export omits data** |');
    lines.push('| File Store (`$.files`) | n8n binary storage / S3 — **export omits files** |');
    lines.push('');
    lines.push('---');
    lines.push('Generated by Pipedream → n8n Migration Kit (free, client-side). Not affiliated with Pipedream, Workday, or n8n. Always review and test converted workflows before production use.');
    if (!unlocked) {
      lines.push('');
      lines.push('> This CHECKLIST covers every workflow, but only workflow #1 was converted in the free version. The Full Batch Converter ($9 for 1–10 workflows / $19 for 11–50) unlocks all workflow JSONs + the bulk import script.');
    }
    lines.push('');
    return lines.join('\n');
  }

  function buildReportMd(project) {
    const lines = [];
    lines.push('# Pipedream → n8n migration report');
    lines.push('');
    lines.push('- Project: `' + project.projectName + '`');
    lines.push('- Files read: ' + project.filesCount + ' · Workflows: ' + project.workflows.length + ' · Skipped: ' + project.skipped.length + ' · Parse errors: ' + project.parseErrors.length);
    lines.push('- Manifest schema: ' + (project.schema || 'none (single JSON / YAML input)'));
    lines.push('- Generated: ' + new Date().toISOString() + ' — processed 100% in the browser; nothing was uploaded.');
    lines.push('');
    lines.push('| Workflow | Signal | Estimate | Triggers | Steps | Secrets | Accounts | Data Store | File Store | Placeholders |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const wf of project.workflows) {
      const a = wf.analysis || analyzeWorkflow(wf);
      lines.push('| ' + wf.name.replace(/\|/g, '\\|') + ' | ' + a.signal + ' | ' + a.estimate + ' | ' + (a.rows.filter((r) => r.step.startsWith('trigger')).map((r) => r.target).join(', ') || '—') + ' | ' + a.counts.steps + ' | ' + a.counts.secrets + ' | ' + a.counts.accounts + ' | ' + (a.counts.dataStore ? '⚠ yes' : 'no') + ' | ' + (a.counts.fileStore ? '⚠ yes' : 'no') + ' | ' + (a.rows.filter((r) => r.status === 'placeholder').length) + ' |');
    }
    lines.push('');
    for (const wf of project.workflows) {
      const a = wf.analysis || analyzeWorkflow(wf);
      lines.push('## ' + wf.name + ' — ' + a.signal.toUpperCase() + ' (' + a.estimate + ')');
      lines.push('');
      lines.push('File: `' + wf.filePath + '`' + (wf.description ? ' — ' + wf.description : ''));
      lines.push('');
      lines.push('### Findings');
      const order = { red: 0, yellow: 1, info: 2, green: 3 };
      a.findings.slice().sort((x, y) => order[x.severity] - order[y.severity]).forEach((f) => {
        lines.push('- **[' + f.severity.toUpperCase() + ']** ' + f.title + (f.detail ? ' — ' + f.detail : ''));
      });
      if (!a.findings.length) lines.push('- No issues detected.');
      lines.push('');
      lines.push('### Step mapping preview');
      lines.push('');
      lines.push('| Step | Pipedream | n8n | Status | Note |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const r of a.rows) lines.push('| `' + r.step + '` | ' + r.source.replace(/\|/g, '\\|') + ' | ' + r.target.replace(/\|/g, '\\|') + ' | ' + r.status + ' | ' + (r.note || '').replace(/\|/g, '\\|') + ' |');
      lines.push('');
    }
    lines.push('---');
    lines.push('Independent tool. Not affiliated with Pipedream, Workday, or n8n.');
    lines.push('');
    return lines.join('\n');
  }

  function buildImportScripts() {
    const mjs = `#!/usr/bin/env node
// Bulk import n8n workflow JSON files via the n8n public REST API.
// Usage:
//   export N8N_BASE_URL="https://your-instance.app.n8n.cloud"   (or http://localhost:5678)
//   export N8N_API_KEY="..."                                    (n8n → Settings → n8n API)
//   node import-to-n8n.mjs                 # dry run: list what would be imported
//   node import-to-n8n.mjs --execute       # create the workflows (inactive)
//   node import-to-n8n.mjs --execute --activate
// Never hard-code the API key in this file.

import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const workflowsDir = join(here, 'n8n');
const args = new Set(process.argv.slice(2));
const execute = args.has('--execute');
const activate = args.has('--activate');
const baseUrl = (process.env.N8N_BASE_URL || '').replace(/\\/+$/, '');
const apiKey = process.env.N8N_API_KEY || '';

async function listJson(dir) {
  const out = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const ent of entries) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...await listJson(p));
    else if (ent.name.endsWith('.json')) out.push(p);
  }
  return out;
}

async function main() {
  const files = await listJson(workflowsDir);
  if (!files.length) { console.error('No workflow JSON files found under ' + workflowsDir); process.exit(1); }
  console.log('Found ' + files.length + ' workflow file(s) in ' + workflowsDir);
  if (!execute) {
    for (const f of files) console.log('  [dry-run] ' + f);
    console.log('');
    console.log('Dry run only. Set N8N_BASE_URL and N8N_API_KEY, then re-run with --execute to import.');
    return;
  }
  if (!baseUrl || !apiKey) { console.error('Set N8N_BASE_URL and N8N_API_KEY first.'); process.exit(1); }
  let ok = 0, failed = 0;
  for (const f of files) {
    const wf = JSON.parse(await readFile(f, 'utf8'));
    const body = { name: wf.name, nodes: wf.nodes, connections: wf.connections, settings: wf.settings || { executionOrder: 'v1' } };
    if (activate) body.active = true;
    const res = await fetch(baseUrl + '/api/v1/workflows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-N8N-API-KEY': apiKey },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      failed++;
      console.error('FAILED ' + f + ' → HTTP ' + res.status + ': ' + (await res.text()).slice(0, 400));
    } else {
      const data = await res.json().catch(() => ({}));
      ok++;
      console.log('OK ' + f + ' → id ' + (data.id || '(unknown)'));
    }
  }
  console.log('');
  console.log('Imported ' + ok + ' workflow(s), failed ' + failed + '.');
  if (failed) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
`;

    const sh = `#!/usr/bin/env bash
# Bulk import n8n workflows via the n8n public REST API.
#   export N8N_BASE_URL="https://your-instance.app.n8n.cloud"
#   export N8N_API_KEY="..."
#   ./import-to-n8n.sh                 # dry run
#   ./import-to-n8n.sh --execute       # import (inactive)
#   ./import-to-n8n.sh --execute --activate
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18+ is required (import-to-n8n.mjs uses fetch)." >&2
  exit 1
fi
node "$DIR/import-to-n8n.mjs" "$@"
`;
    return { 'import-to-n8n.mjs': mjs, 'import-to-n8n.sh': sh };
  }

  function buildOutputs(project, opts) {
    opts = opts || {};
    const unlocked = !!opts.unlocked;
    const files = [];
    const projectSlug = slugify(project.projectName || 'pipedream-project');
    const conversions = [];
    const limit = unlocked ? project.workflows.length : Math.min(1, project.workflows.length);
    for (let i = 0; i < project.workflows.length; i++) {
      const wf = project.workflows[i];
      let conv;
      try {
        conv = convertWorkflow(wf);
      } catch (e) {
        conv = { workflow: null, error: e && e.message ? e.message : String(e), reviewNotes: [] };
      }
      conversions.push(conv);
      if (i < limit && conv.workflow) {
        files.push({ path: 'n8n/' + projectSlug + '/' + slugify(wf.name) + '.json', data: JSON.stringify(conv.workflow, null, 2) + '\n' });
      }
    }
    files.push({ path: 'CHECKLIST.md', data: buildChecklistMd(project, unlocked) });
    files.push({ path: 'REPORT.md', data: buildReportMd(project) });
    const scripts = buildImportScripts();
    files.push({ path: 'import-to-n8n.mjs', data: scripts['import-to-n8n.mjs'] });
    files.push({ path: 'import-to-n8n.sh', data: scripts['import-to-n8n.sh'] });
    files.push({
      path: 'README.txt',
      data: 'Pipedream -> n8n Migration Kit output\n\n' +
        '1. Read REPORT.md and CHECKLIST.md first.\n' +
        '2. Import each JSON in n8n/ via the n8n editor (Import from File) or run ./import-to-n8n.sh --execute\n' +
        '   (set N8N_BASE_URL and N8N_API_KEY in your environment).\n' +
        '3. Reconnect credentials, re-enter <redacted> secrets, repoint webhooks, back up Data Store / File Store.\n' +
        '4. Test before production. Not affiliated with Pipedream, Workday, or n8n.\n' +
        (unlocked ? '' : '\nNOTE: Free version — only the first workflow was converted. Full Batch Converter unlocks every workflow.\n'),
    });
    return { files, conversions, limit, convertedCount: Math.min(limit, conversions.filter((c) => c.workflow).length) };
  }

  function makeKitZip(project, opts) {
    const out = buildOutputs(project, opts);
    const zip = writeZip(out.files);
    return { zip, outputs: out };
  }

  // ============================================================================ 8. n8n schema validation

  const TRIGGER_TYPES = new Set([
    'n8n-nodes-base.webhook',
    'n8n-nodes-base.scheduleTrigger',
    'n8n-nodes-base.formTrigger',
    'n8n-nodes-base.manualTrigger',
    'n8n-nodes-base.emailReadImap',
    'n8n-nodes-base.start',
    'n8n-nodes-base.cron',
  ]);

  function isTriggerNode(n) {
    if (!n || typeof n.type !== 'string') return false;
    if (TRIGGER_TYPES.has(n.type)) return true;
    const short = n.type.split('.').pop() || '';
    return /Trigger$/.test(short);
  }

  function validateN8nWorkflow(wf) {
    const errors = [];
    const warnings = [];
    if (!wf || typeof wf !== 'object') return { valid: false, errors: ['Workflow is not an object'], warnings };
    if (typeof wf.name !== 'string' || !wf.name.trim()) errors.push('name must be a non-empty string');
    if (wf.active !== undefined && typeof wf.active !== 'boolean') errors.push('active must be boolean');
    if (!wf.settings || typeof wf.settings !== 'object') warnings.push('settings missing');
    if (!Array.isArray(wf.nodes) || wf.nodes.length === 0) {
      errors.push('nodes must be a non-empty array');
      return { valid: false, errors, warnings };
    }
    const ids = new Set();
    const names = new Set();
    for (const n of wf.nodes) {
      if (!n || typeof n !== 'object') { errors.push('node is not an object'); continue; }
      if (typeof n.id !== 'string' || !n.id) errors.push('node "' + (n.name || '?') + '" missing id');
      else if (ids.has(n.id)) errors.push('duplicate node id: ' + n.id);
      else ids.add(n.id);
      if (typeof n.name !== 'string' || !n.name.trim()) errors.push('node missing name');
      else if (names.has(n.name)) errors.push('duplicate node name: ' + n.name);
      else names.add(n.name);
      if (typeof n.type !== 'string' || !(n.type.startsWith('n8n-nodes-base.') || n.type.startsWith('@n8n/'))) {
        errors.push('node "' + n.name + '" has invalid type: ' + String(n.type));
      }
      if (typeof n.typeVersion !== 'number' || !(n.typeVersion > 0)) errors.push('node "' + n.name + '" missing numeric typeVersion');
      if (!Array.isArray(n.position) || n.position.length !== 2 || typeof n.position[0] !== 'number' || typeof n.position[1] !== 'number') {
        errors.push('node "' + n.name + '" position must be [x, y]');
      }
      if (!n.parameters || typeof n.parameters !== 'object' || Array.isArray(n.parameters)) errors.push('node "' + n.name + '" parameters must be an object');
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (typeof n.id === 'string' && !uuidRe.test(n.id)) warnings.push('node "' + n.name + '" id is not UUID-shaped: ' + n.id);
    }
    if (!wf.connections || typeof wf.connections !== 'object') {
      errors.push('connections must be an object');
    } else {
      const adjacency = new Map();
      for (const [from, conn] of Object.entries(wf.connections)) {
        if (!names.has(from)) errors.push('connection source references missing node: ' + from);
        if (!conn || typeof conn !== 'object') { errors.push('connection for ' + from + ' is not an object'); continue; }
        for (const [ctype, outputs] of Object.entries(conn)) {
          if (ctype !== 'main') { warnings.push('non-main connection type on ' + from + ': ' + ctype); continue; }
          if (!Array.isArray(outputs)) { errors.push('connections.' + from + '.main must be an array'); continue; }
          outputs.forEach((list, outIdx) => {
            if (!Array.isArray(list)) { errors.push('connections.' + from + '.main[' + outIdx + '] must be an array'); return; }
            for (const c of list) {
              if (!c || typeof c !== 'object') { errors.push('bad connection entry on ' + from); continue; }
              if (typeof c.node !== 'string' || !names.has(c.node)) errors.push('connection targets missing node: ' + String(c.node));
              if (c.type !== 'main') errors.push('connection type must be "main" on ' + from + ' → ' + String(c.node));
              if (typeof c.index !== 'number') errors.push('connection index must be numeric on ' + from + ' → ' + String(c.node));
              if (names.has(c.node)) {
                if (!adjacency.has(from)) adjacency.set(from, []);
                adjacency.get(from).push(c.node);
              }
            }
          });
        }
      }
      const triggers = wf.nodes.filter(isTriggerNode);
      if (!triggers.length) errors.push('no trigger node found');
      // reachability from triggers
      const seen = new Set();
      const queue = triggers.map((t) => t.name);
      queue.forEach((q) => seen.add(q));
      while (queue.length) {
        const cur = queue.shift();
        for (const nxt of adjacency.get(cur) || []) if (!seen.has(nxt)) { seen.add(nxt); queue.push(nxt); }
      }
      for (const n of wf.nodes) {
        if (!seen.has(n.name)) errors.push('node unreachable from any trigger: ' + n.name);
      }
    }
    return { valid: errors.length === 0, errors, warnings };
  }

  return {
    version: '1.0.0',
    UNLOCK_HASH,
    verifyUnlock,
    hash32,
    uuidFromSeed,
    slugify,
    normalizePath,
    readZip,
    writeZip,
    parseYaml,
    buildProject,
    analyzeWorkflow,
    inspectStep,
    collectAllSteps,
    convertWorkflow,
    convertPdExpr,
    convertTemplatesInString,
    buildOutputs,
    buildChecklistMd,
    buildReportMd,
    buildImportScripts,
    makeKitZip,
    validateN8nWorkflow,
    ACTION_MAP_DEFS,
    isTriggerNode,
  };
});
