#!/usr/bin/env python3
# Bootstrap logger (written by we, not product code). Records Kiro hook events
# from the first build session until Kiro's own collector replaces it.
# Usage (from a .kiro/hooks file): python3 tools/bootstrap-logger/log.py <Trigger>
# Never fails the agent: always exits 0. Stores paths and tool names, not file contents.
import json, os, sys, time
from pathlib import Path

DROP = ("text", "oldStr", "newStr", "content", "file_text")

def main() -> None:
    root = Path(__file__).resolve().parents[2]
    out = root / ".poltergeist" / "events.jsonl"
    raw = sys.stdin.read()
    try:
        ev = json.loads(raw)
    except Exception:
        ev = {"_unparsed": raw[:200]}
    ti = ev.get("tool_input")
    if isinstance(ti, dict):
        ev["tool_input"] = {k: (f"<{len(str(v))} chars>" if k in DROP else v) for k, v in ti.items()}
    tr = ev.get("tool_response")
    if tr is not None:
        s = json.dumps(tr)
        ev["tool_response"] = {"chars": len(s), "exit_hint": s[-40:] if "Exit Code" in s else None}
    for k in ("prompt", "last_assistant_message"):
        if isinstance(ev.get(k), str):
            ev[k] = f"<{len(ev[k])} chars>"  # privacy steering: no prompt text by default
    ev["_trigger"] = sys.argv[1] if len(sys.argv) > 1 else None
    ev["_ts"] = int(time.time() * 1000)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("a") as f:
        f.write(json.dumps(ev) + "\n")

try:
    main()
except Exception as e:  # never block Kiro
    try:
        p = Path(__file__).resolve().parents[2] / ".poltergeist" / "logger-errors.log"
        p.parent.mkdir(parents=True, exist_ok=True)
        p.open("a").write(f"{time.time()} {e!r}\n")
    except Exception:
        pass
sys.exit(0)
