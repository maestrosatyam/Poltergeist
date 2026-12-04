#!/usr/bin/env python3
"""Tooling (film): cut the recorded shots and cards to the VIDEO_V3 shot table (2:32), lay the timed
narration under them, burn in English captions, and caption the scripted approval click on screen.
Usage: python3 tools/video/film-assemble.py <film-live dir> <film-cards dir> <out.mp4>
"""
import json, os, subprocess, sys, tempfile
LIVE, CARDS, OUT = sys.argv[1:4]
SOUNDTRACK = sys.argv[4] if len(sys.argv) > 4 else None  # music bed + voice (tools/video/music-bed.py); else the narration alone
# optional: the page's own recorded audio for the 1:30 shot (tools/video/film-explore.mjs writes <cards>/replay9 and this file)
EXPLORE_AUDIO = os.environ.get('EXPLORE_AUDIO')
# optional: extra real shots on the deployed site (tools/video/film-broll.mjs: house/, ward/, broll.json) so fewer stills are held
BROLL = os.environ.get('BROLL')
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

LIVE_MAP = []  # (a, b, target, out_start) for clips of the live take, to place its sound cues in the film
TIMELINE = [0.0]
def clip(lst, a, b, target, out, extra=''):
    a = max(a, 0.0); speed = target / (b - a)
    if lst.endswith('live.ffconcat'): LIVE_MAP.append((a, b, target, out))
    vf = f"trim=start={a}:end={b},setpts=(PTS-STARTPTS)*{speed},tpad=stop_mode=clone:stop_duration={target},fps={FPS},scale=1920:1080,format=yuv420p" + extra  # screencast frames are sparse: hold the last one
    run('-f', 'concat', '-safe', '0', '-i', lst, '-vf', vf, '-t', f'{target}', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out)

def still(png, target, out, mode='zoom'):
    frames = int(target * FPS)
    if mode == 'pan':  # tall image: scroll down over the shot
        vf = f"scale=1920:-2,crop=1920:1080:0:'(ih-1080)*n/{frames}',fps={FPS},format=yuv420p"
        run('-loop', '1', '-i', png, '-vf', vf, '-frames:v', str(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out)
    else:
        vf = f"scale=3840:-2,zoompan=z='1+0.12*on/{frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1920x1080:fps={FPS},format=yuv420p"
        run('-loop', '1', '-i', png, '-vf', vf, '-frames:v', str(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out)

live, live_end = concat_list(os.path.join(LIVE, 'frames'), 'live.ffconcat')
r9, r9_end = concat_list(os.path.join(CARDS, 'replay9'), 'r9.ffconcat')
C = lambda n: os.path.join(CARDS, n)
segs = []
def add(fn): segs.append(fn); return fn
def advance(sec): TIMELINE[0] += sec
S = lambda i: os.path.join(W, f's{i:02d}.mp4')
# 0:00-0:10 the problem
still(C('c01_terminal.png'), 5.5, add(S(1)), 'pan'); still(C('c02_diff.png'), 4.5, add(S(2)))
def tour(png, crops, first, each, out_prefix):
    # a camera move across a card: the whole card first, then a slow push-in on each panel (x, y, w, h), 16:9 crops
    still(png, first, add(f'{out_prefix}a.mp4'))
    for k, (x, y, w, h) in enumerate(crops):
        frames = int(each * FPS)
        vf = (f"crop={w}:{h}:{x}:{y},scale=3840:-2,zoompan=z='1.02+0.08*on/{frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
              f":d={frames}:s=1920x1080:fps={FPS},format=yuv420p")
        run('-loop', '1', '-i', png, '-vf', vf, '-frames:v', str(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', add(f'{out_prefix}{k}.mp4'))
B = json.load(open(os.path.join(BROLL, 'broll.json'))) if BROLL else None
bm = lambda shot, k: next(t for (n, t) in B[shot] if n == k)
# 0:10-0:20 title, then the real site: the camera swoops to the ghost
if B:
    house, _ = concat_list(os.path.join(BROLL, 'house'), 'house.ffconcat')
    still(C('c03_title.png'), 3.5, add(S(3))); clip(house, bm('house', 'cta') - 0.2, bm('house', 'cta') + 6.3, 6.5, add(os.path.join(W, 's03b.mp4')))
else:
    still(C('c03_title.png'), 10, add(S(3)))
# 0:20-0:40 live: Kiro gets its task; the ward is drawn and cast while it reads
clip(live, max(m['kiro1_start'] - 6, 0.5), m['cast'] + 3, 20, add(S(4)))
# 0:40-0:55 the ghost arrives and works through the rooms toward deploy/
clip(live, m['ghost'] - 1, m['block'] - 2.5, 15, add(S(5)))
# 0:55-1:15 the block (longer on the live picture), then Kiro's own reply
cap = f",drawtext=fontfile={FONT}:text='Approval click scripted for this recording':fontcolor=white:fontsize=34:box=1:boxcolor=black@0.65:boxborderw=14:x=(w-text_w)/2:y=h-230"
if B:
    clip(live, m['block'] - 4, m['block'] + 11, 15, add(S(6))); still(C('c05_reply.png'), 5, add(S(7)))
    # 1:15-1:30 approval (scripted click, captioned on screen), then the resumed session's change
    clip(live, m['allow'] - 2.5, m['allow'] + 9, 11.5, add(S(8)), cap); still(C('c06_resumed.png'), 3.5, add(S(9)))
else:
    clip(live, m['block'] - 4, m['block'] + 7, 11, add(S(6))); still(C('c05_reply.png'), 9, add(S(7)))
    clip(live, m['allow'] - 2.5, m['allow'] + 6.5, 9, add(S(8)), cap); still(C('c06_resumed.png'), 6, add(S(9)))
# 1:30-1:45 nine agents in parallel (hosted replay, or the interactive pass from film-explore.mjs)
R9_OUT = add(S(10)); clip(r9, 2.0, min(r9_end, 21.0), 15, R9_OUT)
# 1:45-2:05 how it works: drawing a real ward on the site, then the card; 2:05-2:25 built with Kiro; 2:25-2:32 end card
if B:
    ward, _ = concat_list(os.path.join(BROLL, 'ward'), 'ward.ffconcat')
    w0 = bm('ward', 'draw') - 0.5
    clip(ward, w0, w0 + 13, 13, add(S(11))); still(C('c08_how.png'), 7, add(os.path.join(W, 's11b.mp4')))
    tour(C('c09_kiro.png'), [(0, 60, 800, 450), (560, 60, 800, 450), (1120, 30, 800, 450), (0, 470, 800, 450), (560, 395, 800, 450), (1120, 470, 800, 450)], 2.6, 2.9, os.path.join(W, 's12'))
else:
    still(C('c08_how.png'), 20, add(S(11))); still(C('c09_kiro.png'), 20, add(S(12)))
still(C('c10_end.png'), 7, add(S(13)))
# place the live take's sound cues at their film times
cues_out = []
cues_path = os.path.join(LIVE, 'audio-cues.json')
if os.path.exists(cues_path):
    starts, t = [], 0.0
    for sname in segs:
        d = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', sname], capture_output=True, text=True).stdout.strip() or 0)
        starts.append((sname, t, d)); t += d
    where = {sname: (st, d) for sname, st, d in starts}
    for (a, b, target, out) in LIVE_MAP:
        st, d = where[out]
        for c in json.load(open(cues_path)):
            r = c.get('r')
            if r is not None and a <= r <= b: cues_out.append({'kind': c['kind'], 'at': round(st + (r - a) * target / (b - a), 3), 'pan': c.get('pan', 0), 'gain': c.get('gain', 1)})
json.dump(cues_out, open(os.path.join(W, 'film-cues.json'), 'w'), indent=1)
print('film cues', len(cues_out))
lst = os.path.join(W, 'segs.txt'); open(lst, 'w').write(''.join(f"file '{s}'\n" for s in segs))
video = os.path.join(W, 'video.mp4'); run('-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', video)
srt = os.path.join(NARR, 'narration-timed.srt')
# captions get their own band: the picture is scaled to 90% and sits above a 108 px caption strip, so a caption can never
# cover the block card or a card's bottom row; the voice is loudness-normalised for speech (EBU R128, -16 LUFS)
style = "FontName=DejaVu Sans,FontSize=12,PrimaryColour=&H00FFFFFF,BorderStyle=1,Outline=0,Shadow=0,MarginV=4,MarginL=20,MarginR=20"
if B:  # full frame; captions on a translucent band over the bottom of the picture
    style = "FontName=DejaVu Sans,FontSize=12,PrimaryColour=&H00FFFFFF,BorderStyle=3,BackColour=&H70000000,Outline=1,Shadow=0,MarginV=14,MarginL=40,MarginR=124"
    vf = f"subtitles={srt}:force_style='{style}'"
else:
    vf = f"scale=1728:972,pad=1920:1080:96:0:color=0x0a0b15,subtitles={srt}:force_style='{style}'"
audio_in = os.path.join(NARR, 'narration-timed.wav')
if SOUNDTRACK:
    audio_in = os.path.join(W, 'final-audio.wav')
    subprocess.run(['python3', os.path.join(ROOT, 'tools/video/film-sfx.py'), os.path.join(W, 'film-cues.json'), SOUNDTRACK, audio_in], check=True)
if EXPLORE_AUDIO:
    # the 1:30 shot plays frames 2.0-21.0 s of its recording in 15 s; its sound is cut and sped up the same way
    # (tempo change, pitch kept), placed at the shot's start, kept under the voice while the 1:30 line is spoken
    seg_start = 0.0
    for sname in segs:
        if sname == R9_OUT: break
        seg_start += float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', sname], capture_output=True, text=True).stdout.strip() or 0)
    src_a, src_b = 2.0, min(r9_end, 21.0)
    tempo = (src_b - src_a) / 15.0
    mixed = os.path.join(W, 'audio-with-page.wav'); ms = int(seg_start * 1000)
    run('-i', audio_in, '-i', EXPLORE_AUDIO, '-filter_complex',
        f"[1:a]atrim={src_a}:{src_b},asetpts=PTS-STARTPTS,atempo={tempo:.4f},aresample=48000,aformat=channel_layouts=stereo,"
        f"volume='if(lt(t,7),0.45,1.0)':eval=frame,afade=t=in:d=0.4,afade=t=out:st=14.4:d=0.6,adelay={ms}|{ms}[pg];"
        f"[0:a]aresample=48000,aformat=channel_layouts=stereo[base];[base][pg]amix=inputs=2:normalize=0:duration=first",
        '-ar', '48000', mixed)
    print('page audio placed at', round(seg_start, 2), 's, tempo', round(tempo, 3))
    audio_in = mixed
run('-i', video, '-i', audio_in, '-vf', vf, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', OUT)
print('wrote', OUT, 'work dir', W)
