#!/usr/bin/env python3
"""Build the demo ZIP archives from the sample workflow files."""
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SAMPLES = os.path.join(ROOT, "samples")

WORKFLOW_FILES = [
    "http-code.json",
    "schedule-filter.json",
    "webhook-slack.json",
    "datastore-actions.json",
    "python-warning.json",
    "source-trigger.json",
]


def build_project_export_zip():
    out = os.path.join(SAMPLES, "project_export-demo.zip")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(os.path.join(SAMPLES, "manifest.json"), "manifest.json")
        for name in WORKFLOW_FILES:
            zf.write(os.path.join(SAMPLES, name), name)
    return out


def build_github_sync_zip():
    out = os.path.join(SAMPLES, "github-sync-demo.zip")
    src = os.path.join(SAMPLES, "github-sync-sample")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        for dirpath, _dirs, files in os.walk(src):
            for f in files:
                full = os.path.join(dirpath, f)
                rel = os.path.relpath(full, src).replace(os.sep, "/")
                zf.write(full, "pipedream-sync-sample/" + rel)
    return out


if __name__ == "__main__":
    for p in (build_project_export_zip(), build_github_sync_zip()):
        print("built", p, os.path.getsize(p), "bytes")
