#!/usr/bin/env python3
"""Strict structural validator for n8n workflow JSON (import-ready schema).

Mirrors the checks in assets/engine.js `validateN8nWorkflow` and adds a few
node-parameter sanity checks. Used by tests/verify.py.
"""
import re

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)

TRIGGER_TYPES = {
    "n8n-nodes-base.webhook",
    "n8n-nodes-base.scheduleTrigger",
    "n8n-nodes-base.formTrigger",
    "n8n-nodes-base.manualTrigger",
    "n8n-nodes-base.emailReadImap",
    "n8n-nodes-base.start",
    "n8n-nodes-base.cron",
}


def is_trigger(node):
    t = node.get("type", "")
    if t in TRIGGER_TYPES:
        return True
    short = t.split(".")[-1]
    return short.endswith("Trigger")


def validate_workflow(wf):
    errors = []
    warnings = []
    if not isinstance(wf, dict):
        return {"valid": False, "errors": ["workflow is not an object"], "warnings": []}
    if not isinstance(wf.get("name"), str) or not wf["name"].strip():
        errors.append("name must be a non-empty string")
    if not isinstance(wf.get("active"), bool):
        errors.append("active must be boolean")
    if not isinstance(wf.get("settings"), dict):
        warnings.append("settings missing")
    nodes = wf.get("nodes")
    if not isinstance(nodes, list) or not nodes:
        return {"valid": False, "errors": errors + ["nodes must be a non-empty array"], "warnings": warnings}
    ids, names = set(), set()
    for n in nodes:
        if not isinstance(n, dict):
            errors.append("node is not an object")
            continue
        nm = n.get("name", "?")
        nid = n.get("id")
        if not isinstance(nid, str) or not nid:
            errors.append(f'node "{nm}" missing id')
        elif nid in ids:
            errors.append(f"duplicate node id: {nid}")
        else:
            ids.add(nid)
        if not isinstance(n.get("name"), str) or not n["name"].strip():
            errors.append("node missing name")
        elif n["name"] in names:
            errors.append(f'duplicate node name: {n["name"]}')
        else:
            names.add(n["name"])
        t = n.get("type")
        if not isinstance(t, str) or not (t.startswith("n8n-nodes-base.") or t.startswith("@n8n/")):
            errors.append(f'node "{nm}" invalid type: {t}')
        tv = n.get("typeVersion")
        if not isinstance(tv, (int, float)) or isinstance(tv, bool) or not tv > 0:
            errors.append(f'node "{nm}" missing numeric typeVersion')
        pos = n.get("position")
        if not (isinstance(pos, list) and len(pos) == 2 and all(isinstance(x, (int, float)) for x in pos)):
            errors.append(f'node "{nm}" position must be [x, y]')
        if not isinstance(n.get("parameters"), dict):
            errors.append(f'node "{nm}" parameters must be an object')
        if isinstance(nid, str) and not UUID_RE.match(nid):
            warnings.append(f'node "{nm}" id is not UUID-shaped: {nid}')

        # --- node-specific sanity checks
        params = n.get("parameters") if isinstance(n.get("parameters"), dict) else {}
        if t == "n8n-nodes-base.webhook":
            if not params.get("path"):
                errors.append(f'webhook "{nm}" missing path')
            if params.get("httpMethod") not in ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"):
                errors.append(f'webhook "{nm}" bad httpMethod: {params.get("httpMethod")}')
            if params.get("responseMode") not in ("onReceived", "responseNode"):
                errors.append(f'webhook "{nm}" bad responseMode')
        if t == "n8n-nodes-base.scheduleTrigger":
            iv = (params.get("rule") or {}).get("interval")
            if not isinstance(iv, list) or not iv:
                errors.append(f'scheduleTrigger "{nm}" missing rule.interval')
        if t == "n8n-nodes-base.if":
            conds = ((params.get("conditions") or {}).get("conditions"))
            if not isinstance(conds, list) or not conds:
                errors.append(f'if node "{nm}" has no conditions')
        if t == "n8n-nodes-base.switch":
            vals = ((params.get("rules") or {}).get("values"))
            if not isinstance(vals, list) or not vals:
                errors.append(f'switch node "{nm}" has no rule values')
        if t == "n8n-nodes-base.code" and not isinstance(params.get("jsCode"), str):
            errors.append(f'code node "{nm}" missing jsCode')

    conns = wf.get("connections")
    if not isinstance(conns, dict):
        errors.append("connections must be an object")
    else:
        adjacency = {}
        for frm, conn in conns.items():
            if frm not in names:
                errors.append(f"connection source references missing node: {frm}")
            if not isinstance(conn, dict):
                errors.append(f"connection for {frm} is not an object")
                continue
            for ctype, outputs in conn.items():
                if ctype != "main":
                    warnings.append(f"non-main connection type on {frm}: {ctype}")
                    continue
                if not isinstance(outputs, list):
                    errors.append(f"connections.{frm}.main must be an array")
                    continue
                for out_idx, lst in enumerate(outputs):
                    if not isinstance(lst, list):
                        errors.append(f"connections.{frm}.main[{out_idx}] must be an array")
                        continue
                    for c in lst:
                        if not isinstance(c, dict):
                            errors.append(f"bad connection entry on {frm}")
                            continue
                        tgt = c.get("node")
                        if not isinstance(tgt, str) or tgt not in names:
                            errors.append(f"connection targets missing node: {tgt}")
                        if c.get("type") != "main":
                            errors.append(f'connection type must be "main" on {frm} -> {tgt}')
                        if not isinstance(c.get("index"), int):
                            errors.append(f"connection index must be numeric on {frm} -> {tgt}")
                        if tgt in names:
                            adjacency.setdefault(frm, []).append(tgt)
        triggers = [n for n in nodes if isinstance(n, dict) and is_trigger(n)]
        if not triggers:
            errors.append("no trigger node found")
        seen = set(n["name"] for n in triggers if isinstance(n.get("name"), str))
        queue = list(seen)
        while queue:
            cur = queue.pop(0)
            for nxt in adjacency.get(cur, []):
                if nxt not in seen:
                    seen.add(nxt)
                    queue.append(nxt)
        for n in nodes:
            if isinstance(n.get("name"), str) and n["name"] not in seen:
                errors.append(f'unreachable node: {n["name"]}')
        # webhook responseMode=responseNode requires a respondToWebhook node
        if any(n.get("type") == "n8n-nodes-base.webhook" and (n.get("parameters") or {}).get("responseMode") == "responseNode" for n in nodes):
            if not any(n.get("type") == "n8n-nodes-base.respondToWebhook" for n in nodes):
                errors.append("webhook responseMode=responseNode but no respondToWebhook node")

    return {"valid": not errors, "errors": errors, "warnings": warnings}
