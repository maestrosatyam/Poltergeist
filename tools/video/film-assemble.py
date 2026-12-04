#!/usr/bin/env python3
"""Tooling (film): cut the recorded shots and cards to the VIDEO_V3 shot table (2:32), lay the timed
narration under them, burn in English captions, and caption the scripted approval click on screen.
Usage: python3 tools/video/film-assemble.py <film-live dir> <film-cards dir> <out.mp4>
"""
import json, os, subprocess, sys, tempfile
LIVE, CARDS, OUT = sys.argv[1:4]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
NARR = os.path.join(ROOT, 'docs/poltergeist/release/video/narration')
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
W = tempfile.mkdtemp(prefix='film-asm-')
m = json.load(open(os.path.join(LIVE, 'marks.json')))
FPS = 25
def run(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)

def concat_list(frames_dir, name):
    fr = sorted(os.listdir(frames_dir)); ts = [float(f.split('_')[1][:-4]) for f in fr]
    p = os.path.join(W, name)
    with open(p, 'w') as f:
        f.write('ffconcat version 1.0\n')
        for i, fn in enumerate(fr):
            d = (ts[i + 1] - ts[i]) if i + 1 < len(fr) else 0.04
            f.write(f"file '{os.path.join(frames_dir, fn)}'\nduration {max(d, 0.001):.4f}\n")
    return p, ts[-1]

def clip(lst, a, b, target, out, extra=''):
    a = max(a, 0.0); speed = target / (b - a)
    vf = f"trim=start={a}:end={b},setpts=(PTS-STARTPTS)*{speed},tpad=stop_mode=clone:stop_duration={target},fps={FPS},scale=1920:1080,format=yuv420p" + extra  # screencast frames are sparse: hold the last one
    run('-f', 'concat', '-safe', '0', '-i', lst, '-vf', vf, '-t', f'{target}', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out)

def still(png, target, out, mode='zoom'):
    frames = int(target * FPS)
    if mode == 'pan':  # tall image: scroll down over the shot
        vf = f"scale=1920:-2,crop=1920:1080:0:'(ih-1080)*n/{frames}',fps={FPS},format=yuv420p"
        run('-loop', '1', '-i', png, '-vf', vf, '-frames:v', str(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out)
    else:
        vf = f"scale=3840:-2,zoompan=z='1+0.06*on/{frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1920x1080:fps={FPS},format=yuv420p"
        run('-loop', '1', '-i', png, '-vf', vf, '-frames:v', str(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out)

live, live_end = concat_list(os.path.join(LIVE, 'frames'), 'live.ffconcat')
r9, r9_end = concat_list(os.path.join(CARDS, 'replay9'), 'r9.ffconcat')
C = lambda n: os.path.join(CARDS, n)
segs = []
def add(fn): segs.append(fn); return fn
S = lambda i: os.path.join(W, f's{i:02d}.mp4')
# 0:00-0:10 the problem
still(C('c01_terminal.png'), 5.5, add(S(1)), 'pan'); still(C('c02_diff.png'), 4.5, add(S(2)))
# 0:10-0:20 title
still(C('c03_title.png'), 10, add(S(3)))
# 0:20-0:40 live: Kiro gets its task; the ward is drawn and cast while it reads
clip(live, max(m['kiro1_start'] - 6, 0.5), m['cast'] + 3, 20, add(S(4)))
# 0:40-0:55 the ghost arrives and works through the rooms toward deploy/
clip(live, m['ghost'] - 1, m['block'] - 2.5, 15, add(S(5)))
# 0:55-1:15 the block, then Kiro's own reply
clip(live, m['block'] - 4, m['block'] + 7, 11, add(S(6))); still(C('c05_reply.png'), 9, add(S(7)))
# 1:15-1:30 approval (scripted click, captioned on screen), then the resumed session's change
cap = f",drawtext=fontfile={FONT}:text='Approval click scripted for this recording':fontcolor=white:fontsize=34:box=1:boxcolor=black@0.65:boxborderw=14:x=(w-text_w)/2:y=h-170"
clip(live, m['allow'] - 2.5, m['allow'] + 6.5, 9, add(S(8)), cap); still(C('c06_resumed.png'), 6, add(S(9)))
# 1:30-1:45 nine agents in parallel (hosted replay)
clip(r9, 2.0, min(r9_end, 21.0), 15, add(S(10)))
# 1:45-2:05 how it works; 2:05-2:25 built with Kiro; 2:25-2:32 end card
still(C('c08_how.png'), 20, add(S(11))); still(C('c09_kiro.png'), 20, add(S(12))); still(C('c10_end.png'), 7, add(S(13)))
lst = os.path.join(W, 'segs.txt'); open(lst, 'w').write(''.join(f"file '{s}'\n" for s in segs))
video = os.path.join(W, 'video.mp4'); run('-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', video)
srt = os.path.join(NARR, 'narration-timed.srt')
# captions get their own band: the picture is scaled to 90% and sits above a 108 px caption strip, so a caption can never
# cover the block card or a card's bottom row; the voice is loudness-normalised for speech (EBU R128, -16 LUFS)
style = "FontName=DejaVu Sans,FontSize=12,PrimaryColour=&H00FFFFFF,BorderStyle=1,Outline=0,Shadow=0,MarginV=4,MarginL=20,MarginR=20"
vf = f"scale=1728:972,pad=1920:1080:96:0:color=0x0a0b15,subtitles={srt}:force_style='{style}'"
run('-i', video, '-i', os.path.join(NARR, 'narration-timed.wav'), '-vf', vf, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', OUT)
print('wrote', OUT, 'work dir', W)
