#!/usr/bin/env python3
"""Tooling: a committed, redacted summary of the git-ignored build logs, so the numbers in
docs/poltergeist/release/KIRO_USAGE.md can be checked without publishing raw logs.

Reads  .poltergeist/acp/*.jsonl (Kiro ACP stream-json of each headless run) and .poltergeist/events.jsonl (hook log).
Writes docs/poltergeist/evidence/ledger-summary.json with, per ACP stream: start stamp, session id, model, mode,
metered credits, final status; and per hook-log session: first/last time and event counts by kind and tool op.
No paths, prompts, commands, file contents or replies are copied.
Usage: python3 tools/ledger-summary.py
"""
import collections, glob, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs/poltergeist/evidence/ledger-summary.json")


def acp_stream(path):
    credits, sid, model, mode, status = 0.0, None, None, None, None
    for line in open(path, encoding="utf-8", errors="replace"):
        try:
            e = json.loads(line)
        except Exception:
            continue
        d = e.get("data") or {}
        if sid is None:
            m = re.search(r"sess_[0-9a-f-]{36}", line)
            sid = m.group(0) if m else None
        if e.get("type") == "metadata":
            credits += sum(u.get("value", 0) for u in d.get("meteringUsage", []))
        m = re.search(r'"id":"model"[^{}]*?"currentValue":"([^"]+)"', line)
        model = m.group(1) if m else model
        m = re.search(r'"id":"mode"[^{}]*?"currentValue":"([^"]+)"', line)
        mode = m.group(1) if m else mode
        if e.get("type") == "runFinished":
            status = d.get("status")
        if e.get("type") == "runError":
            status = "error"
    return {"stream": os.path.basename(path), "session": sid, "model": model, "mode": mode,
            "credits": round(credits, 4), "status": status}


def hook_sessions(path):
    sess = collections.defaultdict(lambda: {"first": None, "last": None, "kinds": collections.Counter(), "ops": collections.Counter()})
    lines = 0
    for line in open(path, encoding="utf-8", errors="replace"):
        lines += 1
        try:
            e = json.loads(line)
        except Exception:
            continue
        s = sess[e.get("session") or "?"]
        ts = e.get("ts")
        if isinstance(ts, (int, float)):
            s["first"] = ts if s["first"] is None else min(s["first"], ts)
            s["last"] = ts if s["last"] is None else max(s["last"], ts)
        s["kinds"][e.get("kind") or "?"] += 1
        if e.get("op"):
            s["ops"][e["op"]] += 1
    return lines, {k: {"first_ts": v["first"], "last_ts": v["last"], "kinds": dict(v["kinds"]), "ops": dict(v["ops"])} for k, v in sorted(sess.items())}


streams = [acp_stream(p) for p in sorted(glob.glob(os.path.join(ROOT, ".poltergeist/acp/*.jsonl")))]
lines, sessions = hook_sessions(os.path.join(ROOT, ".poltergeist/events.jsonl"))
summary = {
    "generated_by": "tools/ledger-summary.py",
    "acp_streams": len(streams),
    "acp_credits_total": round(sum(s["credits"] for s in streams), 4),
    "hook_log_lines": lines,
    "hook_log_sessions": len(sessions),
    "ward_blocks": sum(v["kinds"].get("ward_block", 0) for v in sessions.values()),
    "streams": streams,
    "hook_sessions": sessions,
}
with open(OUT, "w") as f:
    json.dump(summary, f, indent=1)
    f.write("\n")
print(f"{OUT}: {len(streams)} streams, {summary['acp_credits_total']} credits, {lines} hook lines, {len(sessions)} sessions, {summary['ward_blocks']} ward blocks")
