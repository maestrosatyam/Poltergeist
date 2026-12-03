import sys, json, os, time
raw = sys.stdin.read()
try: ev = json.loads(raw)
except Exception: ev = {"_raw": raw}
ev["_argv"] = sys.argv[1:]; ev["_t"] = time.time()
ev["_env"] = {k: v[:120] for k, v in os.environ.items() if any(s in k.upper() for s in ("KIRO","HOOK","AGENT","SESSION","TASK","FILE"))}
with open("/tmp/polt-hooktest/events.jsonl", "a") as f: f.write(json.dumps(ev) + "\n")
