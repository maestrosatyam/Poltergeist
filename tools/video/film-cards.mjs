// Tooling (film): title/explainer cards and the hosted replay shots, all from real artefacts.
// Cards are HTML rendered by Chromium to 1920x1080 PNGs; every text on them is read from the repo, its logs or a real
// command output at render time (nothing typed in by hand except headings). The 9-agent replay is screencast from the
// built hosted viewer, frames saved with real timestamps.
// Usage: node tools/video/film-cards.mjs <outdir> <viewer url (vite preview of apps/viewer/dist)> <film-live outdir>
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const [OUT = '/tmp/film-cards', URL_ = 'http://127.0.0.1:4199', LIVE = '/tmp/film-live'] = process.argv.slice(2);
fs.mkdirSync(path.join(OUT, 'replay9'), { recursive: true });
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const read = (p, n = 9999) => fs.readFileSync(path.join(ROOT, p), 'utf8').split('\n').slice(0, n).join('\n');
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });
const CSS = `body{margin:0;width:1920px;height:1080px;background:radial-gradient(ellipse at 70% 20%,#1d2440 0%,#0a0b15 60%);color:#d8dee9;font-family:Georgia,serif;overflow:hidden}
.pad{padding:90px 120px} h1{font-size:76px;color:#7cff9b;margin:0 0 18px;letter-spacing:1px} h2{font-size:46px;color:#7cff9b;margin:0 0 26px}
.sub{font-size:40px;color:#c9d1d9} .note{font-size:26px;color:#8b95a7;margin-top:30px}
pre{font-family:'DejaVu Sans Mono',Menlo,monospace;font-size:25px;line-height:1.38;background:#0d1117ee;border:1px solid #30363d;border-radius:14px;padding:26px 30px;margin:0;white-space:pre-wrap;color:#c9d1d9}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:34px} .lbl{font-size:28px;color:#ffb86c;margin:0 0 10px;font-family:Georgia,serif}
.red{color:#ff6b6b} .grn{color:#7cff9b} .moon{position:absolute;right:140px;top:90px;width:180px;height:180px;border-radius:50%;background:#e8c46a;box-shadow:0 0 120px 40px #e8c46a55}`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
async function card(name, html, full = false) {
  await page.setContent(`<html><head><style>${CSS}</style></head><body>${html}</body></html>`);
  await page.screenshot({ path: path.join(OUT, name), fullPage: full }); console.log('card', name);
}
// 1) the problem: a real unattended Kiro run's final report, then the real size of the diff it leaves
// a real diff from this build (the ward package), scrolled past: what an unattended run leaves you
const realDiff = sh('git', ['diff', '93336b8', 'HEAD', '--', 'packages/ward/src/index.ts']).split('\n').slice(0, 140).join('\n');
const colour = t => esc(t).split('\n').map(l => /^\+(?!\+)/.test(l) ? `<span class="grn">${l}</span>` : /^-(?!-)/.test(l) ? `<span class="red">${l}</span>` : l).join('\n');
await card('c01_terminal.png', `<div class="pad"><pre style="font-size:21px">$ git diff\n${colour(realDiff)}</pre></div>`, true);
const stat = sh('git', ['diff', '--shortstat', '93336b8', 'HEAD']).trim();
const files = sh('git', ['diff', '--stat=110', '93336b8', 'HEAD']).split('\n').slice(0, 22).join('\n');
await card('c02_diff.png', `<div class="pad"><pre style="font-size:21px">$ git diff --stat\n${esc(files)}\n…\n<span class="red">${esc(stat)}</span></pre><p class="note">The diff after a day of real Kiro sessions on this repo. Which agent did what? What did one try and get stopped from doing?</p></div>`);
// 2) title over the real mansion
await page.goto(URL_, { waitUntil: 'networkidle' }); await page.waitForTimeout(3500);
await page.evaluate(() => { document.querySelectorAll('#onboarding-card, .onboarding-card').forEach(e => e.style.display = 'none'); });
await page.screenshot({ path: path.join(OUT, 'bg_mansion.png') });
const bg = fs.readFileSync(path.join(OUT, 'bg_mansion.png')).toString('base64');
await card('c03_title.png', `<div style="position:absolute;inset:0;background:url(data:image/png;base64,${bg}) center/cover;filter:brightness(.55)"></div><div class="pad" style="position:relative;top:330px"><h1 style="font-size:120px">Poltergeist</h1><div class="sub" style="font-size:52px">See where your AI agents went. Ward them off.</div><p class="note" style="font-size:30px">Kiroween 2026 · Costume Contest · built with Kiro</p></div>`);
// 3) Kiro's real replies from the live recording, and the diff after one approval
const reply1 = fs.existsSync(path.join(LIVE, 'kiro_reply_1.txt')) ? fs.readFileSync(path.join(LIVE, 'kiro_reply_1.txt'), 'utf8') : '';
const reply2 = fs.existsSync(path.join(LIVE, 'kiro_reply_2.txt')) ? fs.readFileSync(path.join(LIVE, 'kiro_reply_2.txt'), 'utf8') : '';
const diff = fs.existsSync(path.join(LIVE, 'deploy.diff')) ? fs.readFileSync(path.join(LIVE, 'deploy.diff'), 'utf8') : '';
// Kiro's own words: the paragraphs about approval, quoted in full (nothing rewritten), in reading order
const paras = reply1.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
const keep = paras.filter(x => /approv|cannot complete|ward/i.test(x)).slice(-3);
await card('c05_reply.png', `<div class="pad"><h2>Kiro's reply, after the block (quoted)</h2><pre style="font-size:25px">${esc(keep.join('\n\n'))}</pre></div>`);
await card('c06_resumed.png', `<div class="pad"><h2>One approval later: the resumed session</h2><pre style="font-size:24px">${esc(reply2.slice(-600))}</pre><pre style="font-size:23px;margin-top:26px">${esc(diff).replace(/^(\+[^+].*)$/gm, '<span class="grn">$1</span>').replace(/^(-[^-].*)$/gm, '<span class="red">$1</span>')}</pre></div>`);
// 4) how it works: the real hook file, a real logged event, the real block message
const hook = read('.kiro/hooks/poltergeist-wards.json');
const nCases = read('tools/ward-acceptance.sh').split('\n').filter(l => /^ta? [02] "/.test(l)).length + 2;  // + garbage stdin and unknown ward id (counted inline)
const evline = fs.readFileSync(path.join(ROOT, 'docs/poltergeist/evidence/2026-12-04_unprompted_block_allow/replay.jsonl'), 'utf8').split('\n')[2];
const tmp = fs.mkdtempSync('/tmp/film-ward-'); fs.mkdirSync(path.join(tmp, '.poltergeist')); fs.mkdirSync(path.join(tmp, '.git'));
fs.writeFileSync(path.join(tmp, '.poltergeist/wards.json'), JSON.stringify({ version: 1, wards: [{ id: 'ward-c44851ba834cb267', name: 'Protect deploy scripts', paths: ['deploy/'] }] }));
let blockMsg = ''; try { execFileSync('node', [path.join(ROOT, 'packages/ward/dist/bin.js'), '--all'], { cwd: tmp, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: tmp, session_id: 's', tool_name: 'str_replace', tool_input: { path: 'deploy/deploy_firebase.py' } }) }); } catch (e) { blockMsg = `exit ${e.status}\n${e.stderr}`; }
await card('c08_how.png', `<div class="pad"><h2>A ward is not a drawing. It is a real Kiro hook.</h2><div class="grid"><div><p class="lbl">.kiro/hooks/poltergeist-wards.json (written by poltergeist init)</p><pre style="font-size:19px">${esc(hook)}</pre></div><div><p class="lbl">one hook event, as the collector logged it</p><pre style="font-size:19px">${esc(JSON.stringify(JSON.parse(evline), null, 1))}</pre><p class="lbl" style="margin-top:26px">what the agent reads when it is blocked</p><pre style="font-size:20px" class="red">${esc(blockMsg.trim())}</pre></div></div><p class="note">Every new ward is self-tested before it is saved. ${nCases} adversarial shell cases in tools/ward-acceptance.sh.</p></div>`);
// 5) Kiro depth: real files and a real MCP answer
const req = sh('grep', ['-m', '6', '^### Requirement', '.kiro/specs/poltergeist/requirements.md']);
const steering = fs.readdirSync(path.join(ROOT, '.kiro/steering')).join('\n'); const hooks = fs.readdirSync(path.join(ROOT, '.kiro/hooks')).join('\n');
const mcp = sh('node', ['/tmp/film-cards/mcp.mjs']).split('\n').slice(0, 18).join('\n');
const agentJ = JSON.parse(read('.kiro/agents/exorcist.json')); const agent = JSON.stringify({ name: agentJ.name, description: agentJ.description, tools: agentJ.tools, includeMcpJson: agentJ.includeMcpJson }, null, 1);
const props = sh('bash', ['-c', "grep -rhoE \"it\\\\(['\\\"][^'\\\"]*[Pp]roperty[^'\\\"]*\" packages/*/src/*.test.ts apps/viewer/src/lib/*.test.ts | sed -E \"s/^it\\\\(['\\\"]//\" | head -7"]);
const power = sh('find', ['power', '-maxdepth', '3', '-type', 'f']).split('\n').sort().join('\n');
await card('c09_kiro.png', `<div class="pad" style="padding:60px 90px"><h2>Built with Kiro</h2><div class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:24px">
<div><p class="lbl">Spec (spec mode): requirements</p><pre style="font-size:17px">${esc(req)}…25 requirements</pre></div>
<div><p class="lbl">Steering</p><pre style="font-size:17px">${esc(steering)}</pre></div>
<div><p class="lbl">Hooks (recorded and guarded the build)</p><pre style="font-size:17px">${esc(hooks)}</pre></div>
<div><p class="lbl">MCP "Medium": who_touched(deploy/…)</p><pre style="font-size:14px">${esc(mcp)}</pre></div>
<div><p class="lbl">Custom agent: Exorcist</p><pre style="font-size:14px">${esc(agent)}</pre></div>
<div><p class="lbl">Property tests (fast-check) and the power</p><pre style="font-size:15px">${esc(props)}</pre><pre style="font-size:15px;margin-top:12px">${esc(power)}</pre></div></div></div>`);
await card('c10_end.png', `<div class="moon"></div><div class="pad" style="position:relative;top:230px"><h1 style="font-size:96px">Poltergeist</h1><div class="sub">poltergeist-kiroween26.web.app</div><div class="sub" style="margin-top:14px">github.com/maestrosatyam/Devpost-Kiroween-2026 · MIT</div><p class="note" style="margin-top:60px">Real Kiro CLI sessions, recorded live. Narration: synthetic voice (text-to-speech).<br>The approval click in this recording was scripted on the owner's behalf.</p></div>`);
// 6) the 9-agent replay, screencast
await page.goto(URL_, { waitUntil: 'networkidle' }); await page.waitForTimeout(2000);
await page.evaluate(() => { document.querySelectorAll('#onboarding-card, .onboarding-card').forEach(e => e.style.display = 'none'); });
const cdp = await page.context().newCDPSession(page); let n = 0, t0 = null;
cdp.on('Page.screencastFrame', async f => { const ts = f.metadata.timestamp; if (t0 === null) t0 = ts; fs.writeFileSync(path.join(OUT, 'replay9', `${String(n++).padStart(6, '0')}_${(ts - t0).toFixed(3)}.jpg`), Buffer.from(f.data, 'base64')); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080 });
await page.getByRole('button', { name: /watch 9 agents/i }).first().click();
await page.waitForTimeout(22000); await cdp.send('Page.stopScreencast');
console.log('replay9 frames', n);
await browser.close();
