// Tooling (film): render tools/video/logo/logo.html frame by frame (window.render(t)) to <out>.mp4.
// Usage: node tools/video/logo/logo-render.mjs <out.mp4> [seconds=7] [fps=30]
import { chromium } from 'playwright';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const OUT = path.resolve(process.argv[2] || '/tmp/logo.mp4'); const SEC = +(process.argv[3] || 7); const FPS = +(process.argv[4] || 30);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logo-'));
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto('file://' + path.join(path.dirname(new URL(import.meta.url).pathname), 'logo.html')); await p.waitForTimeout(500);
for (let i = 0; i < SEC * FPS; i++) {
  await p.evaluate(t => window.render(t), i / FPS);
  await p.screenshot({ path: path.join(dir, `f${String(i).padStart(4, '0')}.png`) });
}
await b.close();
execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', path.join(dir, 'f%04d.png'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', OUT]);
fs.rmSync(dir, { recursive: true, force: true });
console.log('wrote', OUT);
