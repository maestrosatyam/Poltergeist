#!/usr/bin/env python3
"""Tooling (film): place each narration line at its shot's start time (docs/poltergeist/release/VIDEO_V3.md)
and write narration-timed.wav (2:32) and narration-timed.srt next to the per-line WAVs made by narrate.py.
Usage: python3 tools/video/narration-timed.py docs/poltergeist/release/video/narration
"""
import os, re, subprocess, sys, wave
D = sys.argv[1]
STARTS = [0, 10, 20, 40, 55, 75, 90, 105, 125, 145]  # seconds; one per shot in VIDEO_V3.md
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'narrate.py')).read()
texts = re.findall(r'^\s*"(.*)",\s*$', src.split('LINES = [')[1].split('\n]')[0], re.M)
assert len(texts) == len(STARTS), (len(texts), len(STARTS))
durs = []
for i in range(len(texts)):
    with wave.open(os.path.join(D, f'line_{i + 1:02}.wav')) as w: durs.append(w.getnframes() / w.getframerate())
for i in range(len(texts) - 1):
    assert STARTS[i] + durs[i] <= STARTS[i + 1] + 0.01, f'line {i + 1} ({durs[i]:.1f}s) overruns its shot'
ins = sum([['-i', os.path.join(D, f'line_{i + 1:02}.wav')] for i in range(len(texts))], [])
filt = ';'.join(f'[{i}]adelay={int(s * 1000)}|{int(s * 1000)}[a{i}]' for i, s in enumerate(STARTS)) + ';' + ''.join(f'[a{i}]' for i in range(len(texts))) + f'amix=inputs={len(texts)}:normalize=0,apad=whole_dur=152[out]'
subprocess.run(['ffmpeg', '-v', 'error', '-y', *ins, '-filter_complex', filt, '-map', '[out]', os.path.join(D, 'narration-timed.wav')], check=True)
ts = lambda x: '%02d:%02d:%06.3f' % (x // 3600, (x % 3600) // 60, x % 60)
with open(os.path.join(D, 'narration-timed.srt'), 'w') as f:
    for i, t in enumerate(texts): f.write(f'{i + 1}\n{ts(STARTS[i]).replace(".", ",")} --> {ts(STARTS[i] + durs[i]).replace(".", ",")}\n{t}\n\n')
print('ok', [round(d, 1) for d in durs])
