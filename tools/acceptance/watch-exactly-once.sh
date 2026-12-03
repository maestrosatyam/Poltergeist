#!/usr/bin/env bash
# Acceptance (review tooling): BUILT `poltergeist watch` must deliver each appended event exactly once over /ws.
set -u; P="$(cd "$(dirname "$0")/../.." && pwd)"; R=$(mktemp -d /tmp/wx1.XXXX); cd "$R"; git init -q; mkdir -p .poltergeist; : > .poltergeist/events.jsonl
PORT=$((40000 + RANDOM % 20000)); node "$P/packages/cli/dist/index.js" watch --port $PORT >/dev/null 2>&1 & SP=$!; sleep 3
cat > p.mjs <<JS
import WebSocket from '$P/node_modules/ws/index.js'; import fs from 'node:fs';
const base='http://127.0.0.1:$PORT'; const html=await (await fetch(base+'/')).text(); const token=html.match(/poltergeist-token" content="([^"]+)"/)[1];
let n=0; const w=new WebSocket('ws://127.0.0.1:$PORT/ws?token='+token,{headers:{Origin:base}}); await new Promise(r=>w.on('open',r)); w.on('message',()=>n++);
await new Promise(r=>setTimeout(r,500));
const N=+process.argv[2]; for(let i=0;i<N;i++){ fs.appendFileSync('$R/.poltergeist/events.jsonl', JSON.stringify({hook_event_name:'PostToolUse',cwd:'$R',session_id:'s',tool_name:'read_file',tool_input:{path:'f'+i},_ts:1796260000000+i})+'\n'); if(i%97===0) await new Promise(r=>setTimeout(r,5)); }
await new Promise(r=>setTimeout(r,4000)); console.log('appended',N,'received',n); w.close(); process.exit(n===N?0:1);
JS
node p.mjs 50; a=$?; node p.mjs 2000; b=$?; kill $SP; rm -rf "$R"; [ $a = 0 ] && [ $b = 0 ] && echo PASS || { echo FAIL; exit 1; }
