import sys, json
ev = json.loads(sys.stdin.read() or "{}")
s = json.dumps(ev.get("tool_input", {}))
with open("/tmp/polt-hooktest/ward.jsonl", "a") as f: f.write(json.dumps({"seen": ev.get("tool_name"), "input": s[:300]}) + "\n")
if "infra/" in s:
    sys.stderr.write("Blocked by Poltergeist ward 'Protect infra': writes under infra/ are not allowed.\n"); sys.exit(2)
