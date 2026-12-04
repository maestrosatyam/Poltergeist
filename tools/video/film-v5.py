#!/usr/bin/env python3
"""Tooling (film v5, after review): a cut that plays like a trailer, from the same real footage.
Cold open on the real block, the animated logo, the live take with blended frames, slow motion at the lightning and
push-ins, kinetic lines instead of text slides, a Built-with-Kiro montage, hits on the cuts, the page's own sound on the
9-agent shot, and the 8-line narration. No credits in the picture (they are in the YouTube description, README, Devpost).
Usage: python3 tools/video/film-v5.py <take6 dir> <cards dir> <broll dir> <explore dir> <logo.mp4> <narration dir> <out.mp4>
Env: REPO_URL (end card, optional)
"""
import json, os, subprocess, sys, tempfile
LIVE, CARDS, BROLL, EXPL, LOGO, NARR, OUT = sys.argv[1:8]
REPO_URL = os.environ.get('REPO_URL', '')
W = tempfile.mkdtemp(prefix='film-v5-')
FPS = 25
SERIF = '/usr/share/fonts/opentype/urw-base35/P052-Bold.otf'
SANS = '/usr/share/fonts/truetype/lato/Lato-Light.ttf'
m = json.load(open(os.path.join(LIVE, 'marks.json')))
B = json.load(open(os.path.join(BROLL, 'broll.json')))
bm = lambda shot, k: next(t for (n, t) in B[shot] if n == k)
def run(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)
def dur(f): return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], capture_output=True, text=True).stdout.strip() or 0)

def concat_list(frames_dir, name):
    fr = sorted(os.listdir(frames_dir)); ts = [float(f.split('_')[1][:-4]) for f in fr]
    p = os.path.join(W, name)
    with open(p, 'w') as f:
        f.write('ffconcat version 1.0\n')
        for i, fn in enumerate(fr):
            d = (ts[i + 1] - ts[i]) if i + 1 < len(fr) else 0.04
            f.write(f"file '{os.path.join(frames_dir, fn)}'\nduration {max(d, 0.001):.4f}\n")
    return p, ts[-1]
live, _ = concat_list(os.path.join(LIVE, 'frames'), 'live.ffconcat')
house, _ = concat_list(os.path.join(BROLL, 'house'), 'house.ffconcat')
ward, _ = concat_list(os.path.join(BROLL, 'ward'), 'ward.ffconcat')
r9, r9_end = concat_list(os.path.join(EXPL, 'replay9'), 'r9.ffconcat')

def esc(s): return s.replace('\\', '\\\\').replace(':', '\\:').replace("'", "’").replace('%', '\\%')
def text(t, t0, t1, size=96, y='h*0.74', font=SERIF, color='white', box=False):
    # a line that fades in and out between t0 and t1 (clip time)
    a = f"if(lt(t,{t0}+0.25),(t-{t0})/0.25,if(gt(t,{t1}-0.25),({t1}-t)/0.25,1))"
    bx = ':box=1:boxcolor=black@0.55:boxborderw=24' if box else ''
    return (f",drawtext=fontfile={font}:text='{esc(t)}':fontsize={size}:fontcolor={color}:x=(w-text_w)/2:y={y}"
            f":shadowcolor=black@0.8:shadowx=0:shadowy=5{bx}:alpha='{a}':enable='between(t,{t0},{t1})'")

segs = []
def seg(): p = os.path.join(W, f's{len(segs):02d}.mp4'); segs.append(p); return p
def clip(lst, parts, extra='', push=None):
    """parts: [(a, b, target_seconds)] pieces of one recording, joined (speed changes per piece); push: (z0, z1, cx, cy)."""
    pieces = []
    for k, (a, b, tgt) in enumerate(parts):
        ratio = tgt / (b - a); src = min(25.0, 12.0 / ratio)
        smooth = f"fps={src:.3f},minterpolate=fps={FPS}:mi_mode=blend" if src < 24 else f"fps={FPS}"
        p = os.path.join(W, f'p{len(segs):02d}_{k}.mp4')
        run('-f', 'concat', '-safe', '0', '-i', lst, '-vf',
            f"trim=start={a}:end={b},setpts=(PTS-STARTPTS)*{ratio},tpad=stop_mode=clone:stop_duration={tgt},{smooth},scale=1920:1080,format=yuv420p",
            '-t', f'{tgt}', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', p)
        pieces.append(p)
    lst2 = os.path.join(W, f'pl{len(segs):02d}.txt'); open(lst2, 'w').write(''.join(f"file '{x}'\n" for x in pieces))
    total = sum(t for _, _, t in parts); n = int(total * FPS)
    vf = 'null'
    if push:
        z0, z1, cx, cy = push
        vf = (f"scale=3840:-2,zoompan=z='{z0}+({z1}-{z0})*on/{n}':x='iw*{cx}-iw/zoom/2':y='ih*{cy}-ih/zoom/2'"
              f":d=1:s=1920x1080:fps={FPS}")
    out = seg()
    run('-f', 'concat', '-safe', '0', '-i', lst2, '-vf', vf + extra + ',format=yuv420p', '-t', f'{total}', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', out)
    return total
def still(png, secs, crop=None, z=(1.0, 1.08), extra=''):
    n = int(secs * FPS); c = f"crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]}," if crop else ''
    vf = (f"{c}scale=3840:-2,zoompan=z='{z[0]}+({z[1]}-{z[0]})*on/{n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
          f":d={n}:s=1920x1080:fps={FPS}" + extra + ",format=yuv420p")
    run('-loop', '1', '-i', png, '-vf', vf, '-frames:v', str(n), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', seg())
    return secs
def card(secs, extra):
    run('-f', 'lavfi', '-i', f'color=c=0x07070f:s=1920x1080:r={FPS}:d={secs}', '-vf', 'null' + extra + ',format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', seg())
    return secs

T = 0.0; cuts = []; voice = []; hits = []
def at(t): cuts.append(round(t, 3))
flash = 45.75  # the lightning in take 6 (measured: brightness 26 -> 91)
# 1) cold open: the real block, the strike in slow motion, no voice
at(T); T += clip(live, [(m['block'] - 1.2, flash - 0.15, 1.3), (flash - 0.15, flash + 0.65, 1.6), (flash + 0.65, flash + 2.75, 2.1)], push=(1.0, 1.12, 0.45, 0.55))
hits.append(('thunder', 1.3 + 0.15 * 2))
# 2) a one-second flash of the diff: what you get back
at(T); T += still(os.path.join(CARDS, 'c02_diff.png'), 1.0, z=(1.05, 1.2))
# 3) the logo
at(T); run('-i', LOGO, '-t', '7', '-vf', f'fps={FPS},format=yuv420p', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', seg()); hits.append(('thunder', T + 2.78)); T += 7.0
# 4) the real site: the camera swoops to the ghost
at(T); voice.append((1, T + 0.3)); T += clip(house, [(bm('house', 'cta') - 0.2, bm('house', 'cta') + 6.3, 6.5)])
# 5) the ghost arrives (push in on it)
at(T); voice.append((2, T + 0.4)); T += clip(live, [(m['ghost'] - 1, m['ghost'] + 5, 6.0)], push=(1.0, 1.25, 0.47, 0.6))
# 6) the ward is drawn and cast, live
at(T); voice.append((3, T + 0.4)); T += clip(live, [(m['loop_start'] - 0.5, m['cast'] + 2, 8.0)])
# 7) how a ward works: three lines over drawing a ward on the site
w0 = bm('ward', 'draw') - 0.3
at(T); T += clip(ward, [(w0, bm('ward', 'back') + 0.3, 7.5)], extra=text('Draw a circle.', 0.1, 2.3) + text('It becomes a real Kiro hook.', 2.5, 4.8) + text('Tested before it is saved.', 5.0, 7.4))
# 8) the approach and the block: slow motion at the strike, then push onto the banner and the card
at(T); voice.append((4, T + 0.8))
blk0 = T
T += clip(live, [(m['ghost'] + 6, m['block'] - 0.3, 5.0), (m['block'] - 0.3, m['block'] + 1.1, 2.8), (m['block'] + 1.1, m['block'] + 7.0, 5.9)], push=(1.0, 1.15, 0.6, 0.55))
hits.append(('thunder', blk0 + 5.0 + (flash - (m['block'] - 0.3)) * 2)); hits.append(('stinger', blk0 + 5.2))
# 9) the agent's own words, big
at(T); T += card(3.6, text('“The ward prevented me from approving this myself.”', 0.2, 3.5, size=62, y='h*0.42') + text('Kiro, the blocked agent', 0.6, 3.5, size=40, y='h*0.56', font=SANS, color='0xc9b6ff'))
# 10) the approval (scripted click, captioned while it happens), the resumed write
at(T); voice.append((5, T + 0.6))
T += clip(live, [(m['allow'] - 2.5, m['allow'] + 7, 8.0)], extra=text('Approval click scripted', 1.6, 4.4, size=36, y='h-150', font=SANS, box=True))
at(T); T += still(os.path.join(CARDS, 'c06_resumed.png'), 2.5, z=(1.0, 1.12))
hits.append(('chime', T - 2.4))
# 11) nine agents: the interactive pass, with the page's own sound
at(T); voice.append((6, T + 0.8)); x0 = T
T += clip(r9, [(2.0, min(r9_end, 21.0), 13.0)])
# 12) Built with Kiro: one item per cut
at(T); voice.append((7, T + 0.5))
items = [('Spec mode', (0, 60, 800, 450)), ('Steering', (560, 60, 800, 450)), ('Hooks', (1120, 30, 800, 450)), ('MCP server', (0, 470, 800, 450)),
         ('Custom agent', (560, 395, 800, 450)), ('Power', (1120, 630, 800, 450)), ('Property tests', (1120, 470, 800, 450))]
for k, (label, cr) in enumerate(items):
    if k: at(T)
    T += still(os.path.join(CARDS, 'c09_kiro.png'), 1.8, crop=cr, z=(1.0, 1.07), extra=text(label, 0.05, 1.8, size=110, y='h*0.70', box=True))
# 13) end: the logo lock-up, held, with where to find it
at(T); voice.append((8, T + 1.2))
end_extra = text('poltergeist-kiroween26.web.app', 1.0, 8.0, size=46, y='h*0.88', font=SANS, color='0xe8ecff')
if REPO_URL: end_extra += text(REPO_URL, 1.4, 8.0, size=36, y='h*0.93', font=SANS, color='0x9aa0c0')
run('-i', LOGO, '-vf', f"trim=start=4.6,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=6,fps={FPS}{end_extra},format=yuv420p", '-t', '8', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', seg())
T += 8.0
D = round(T, 2)
lst = os.path.join(W, 'segs.txt'); open(lst, 'w').write(''.join(f"file '{s}'\n" for s in segs))
video = os.path.join(W, 'video.mp4'); run('-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', video)

# ---- sound: bed (drone, wind, bells, music box), hits on cuts, thunder and stinger at the strikes, page audio, voice
PARTS = os.path.expanduser('~/film/soundtrack.wav.parts')
SYN = {
  'boom': ("aevalsrc='0.9*sin(2*PI*(46+30*exp(-6*t))*t)*exp(-3.2*t)':s=48000:d=1.4", "lowpass=f=200"),
  'thunder': ("anoisesrc=color=brown:amplitude=1:d=3:r=48000", "lowpass=f=170,afade=t=in:d=0.03,afade=t=out:st=0.4:d=2.6,volume=2.2"),
  'stinger': ("aevalsrc='0.35*(sin(2*PI*110*t)+0.7*sin(2*PI*130.81*t)+0.6*sin(2*PI*155.56*t)+0.4*sin(2*PI*220*t))*(1-exp(-5*t))*exp(-0.7*t)':s=48000:d=3.2", "lowpass=f=1400"),
  'chime': ("aevalsrc='0.25*(sin(2*PI*659.25*t)*exp(-3*t)+sin(2*PI*783.99*max(t-0.12,0))*exp(-3*max(t-0.12,0))*gte(t,0.12)+sin(2*PI*987.77*max(t-0.24,0))*exp(-3*max(t-0.24,0))*gte(t,0.24))':s=48000:d=2", "aecho=0.6:0.4:90:0.3"),
}
ins, flt, k = [], [], 0
def add(src_args, chain):
    global k
    ins.extend(src_args); flt.append(f"[{k}:a]{chain}[a{k}]"); k += 1
add(['-i', os.path.join(PARTS, 'drone.wav')], f"atrim=0:{D},volume=0.9")
add(['-i', os.path.join(PARTS, 'wind.wav')], f"atrim=0:{D},volume=0.8")
add(['-i', os.path.join(PARTS, 'bell.wav')], f"atrim=0:{D},volume=0.6")
add(['-i', os.path.join(PARTS, 'musicbox.wav')], f"atrim=0:{D},volume=0.7")
bed_n = k
flt.append(''.join(f'[a{i}]' for i in range(bed_n)) + f"amix=inputs={bed_n}:normalize=0,afade=t=in:st=6:d=2,afade=t=out:st={D-3}:d=3,loudnorm=I=-30:TP=-8[bed0]")
fx = []
for t in cuts[1:]: fx.append(('boom', t))
fx += hits
for kind, t in fx:
    src, ch = SYN[kind]; ms = int(max(0, t) * 1000)
    add(['-f', 'lavfi', '-i', src], f"{ch},adelay={ms}|{ms},aformat=channel_layouts=stereo")
fx_n = list(range(bed_n, k))
flt.append(''.join(f'[a{i}]' for i in fx_n) + f"amix=inputs={len(fx_n)}:normalize=0,volume=0.55[fx]")
# the page's own audio under the 9-agent shot
ea = os.path.join(EXPL, 'explore-audio.webm'); ms = int(x0 * 1000); tempo = (min(r9_end, 21.0) - 2.0) / 13.0
add(['-i', ea], f"atrim=2.0:{min(r9_end, 21.0)},asetpts=PTS-STARTPTS,atempo={tempo:.4f},aresample=48000,aformat=channel_layouts=stereo,volume='if(lt(t,4.5),0.5,1.1)':eval=frame,afade=t=in:d=0.3,afade=t=out:st=12.4:d=0.6,adelay={ms}|{ms}")
page = k - 1
# voice
vids = []
for n, t in voice:
    ms = int(t * 1000); add(['-i', os.path.join(NARR, f'line_{n:02d}.wav')], f"aresample=48000,aformat=channel_layouts=stereo,adelay={ms}|{ms}"); vids.append(k - 1)
flt.append(''.join(f'[a{i}]' for i in vids) + f"amix=inputs={len(vids)}:normalize=0,apad=whole_dur={D},asplit=2[voice][sc]")
flt.append(f"[bed0][a{page}][fx]amix=inputs=3:normalize=0[music]")
flt.append("[music][sc]sidechaincompress=threshold=0.03:ratio=6:attack=15:release=350[ducked]")
flt.append(f"[ducked][voice]amix=inputs=2:normalize=0,atrim=0:{D},loudnorm=I=-16:TP=-1.5:LRA=11[out]")
audio = os.path.join(W, 'audio.wav')
run(*ins, '-filter_complex', ';'.join(flt), '-map', '[out]', '-ar', '48000', audio)
run('-i', video, '-i', audio, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', OUT)
# captions for YouTube (a separate track; none burned in)
def ts(x): h = int(x // 3600); mi = int(x % 3600 // 60); s = x % 60; return f"{h:02d}:{mi:02d}:{s:06.3f}".replace('.', ',')
lines = [l.strip().strip('",') for l in open(os.path.join(NARR, 'narration.srt')).read().split('\n') if l and not l[0].isdigit() and '-->' not in l]
srt = []
for i, (n, t) in enumerate(voice):
    d = dur(os.path.join(NARR, f'line_{n:02d}.wav'))
    srt.append(f"{i + 1}\n{ts(t)} --> {ts(t + d)}\n{lines[n - 1]}\n")
open(os.path.splitext(OUT)[0] + '.srt', 'w').write('\n'.join(srt))
print('wrote', OUT, 'duration', D, 'cuts', len(cuts), 'work', W)
