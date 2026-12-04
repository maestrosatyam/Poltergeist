#!/usr/bin/env python3
"""Tooling (film): re-create the viewer's sound cues in the film's soundtrack.
A headless screencast has no audio, so film-live.mjs records window.__POLTERGEIST__.audio.log() and the assembler maps
each cue to its time in the edited film. This script synthesises each cue (original, procedural: ffmpeg lavfi only, no
samples) with its pan and gain, mixes them over the music bed + voice, and normalises the result for speech.
Usage: python3 tools/video/film-sfx.py <cues.json> <bed+voice.wav> <out.wav>
cues.json: [{"kind": "whoosh", "at": 23.4, "pan": -0.3, "gain": 0.8}, ...]   (at = seconds in the edited film)
"""
import json, os, subprocess, sys, tempfile
CUES, BASE, OUT = sys.argv[1:4]
D = 152
W = tempfile.mkdtemp(prefix='film-sfx-')
def ff(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)
# one short sound per kind: (lavfi source, extra filters, length s)
SYN = {
  'whoosh':  ("anoisesrc=color=pink:amplitude=0.6:d=0.9", "highpass=f=300,lowpass=f=2500,afade=t=in:d=0.3,afade=t=out:st=0.4:d=0.5"),
  'thunder': ("anoisesrc=color=brown:amplitude=1:d=3", "lowpass=f=160,afade=t=in:d=0.05,afade=t=out:st=0.5:d=2.5,volume=1.8"),
  'stinger': ("aevalsrc='0.3*(sin(2*PI*110*t)+0.7*sin(2*PI*130.81*t)+0.6*sin(2*PI*164.81*t))*exp(-0.8*t)':d=3", "lowpass=f=1500"),
  'bell':    ("aevalsrc='0.35*exp(-2*t)*(sin(2*PI*523*t)+0.5*sin(2*PI*1046*t)+0.3*sin(2*PI*1568*t))':d=2", "aecho=0.8:0.5:90:0.3"),
  'bubble':  ("aevalsrc='0.3*sin(2*PI*(180+600*mod(t,0.18))*t)*lt(mod(t,0.18),0.09)':d=1.2", "lowpass=f=1800,afade=t=out:st=0.8:d=0.4"),
  'rattle':  ("aevalsrc='0.4*(random(0)-0.5)*lt(mod(t,0.07),0.02)':d=0.9", "highpass=f=800,lowpass=f=5000"),
  'squeak':  ("aevalsrc='0.25*sin(2*PI*(2600+900*sin(2*PI*14*t))*t)*exp(-4*t)':d=0.5", ""),
  'cackle':  ("aevalsrc='0.3*sin(2*PI*(520+180*sin(2*PI*9*t))*t)*(0.5+0.5*sin(2*PI*7*t))*exp(-1.1*t)':d=1.6", "aecho=0.7:0.4:70:0.25"),
  'hoot':    ("aevalsrc='0.3*sin(2*PI*380*t)*(lt(t,0.35)+gte(t,0.55)*lt(t,1.1))*exp(-0.6*t)':d=1.2", "lowpass=f=900"),
  'meow':    ("aevalsrc='0.25*sin(2*PI*(500+300*sin(PI*t/0.8))*t)*sin(PI*t/0.8)':d=0.8", ""),
  'creak':   ("aevalsrc='0.25*sin(2*PI*(90+40*t)*t)*(0.6+0.4*(random(0)-0.5))':d=0.8", "bandpass=f=400:width_type=h:w=300"),
  'motif':   ("aevalsrc='0.2*(sin(2*PI*330*t)*lt(t,0.25)+sin(2*PI*392*t)*gte(t,0.25)*lt(t,0.5)+sin(2*PI*311*t)*gte(t,0.5))*exp(-1.5*t)':d=1", "aecho=0.6:0.4:120:0.2"),
}
cues = [c for c in json.load(open(CUES)) if c.get('kind') in SYN and 0 <= c.get('at', -1) < D]
cues = sorted(cues, key=lambda c: c['at'])[:120]
inputs, filt = [], []
for i, c in enumerate(cues):
    src, fx = SYN[c['kind']]
    f = os.path.join(W, f'c{i:03}.wav')
    pan = max(-1.0, min(1.0, float(c.get('pan', 0)))); gain = max(0.05, min(1.5, float(c.get('gain', 1))))
    chain = ','.join(x for x in [fx, f'volume={gain:.2f}', f'stereotools=balance_out={pan:.2f}' if abs(pan) > 0.02 else ''] if x)
    ff('-f', 'lavfi', '-i', src + ':s=48000' if 'aevalsrc' in src else src + ':r=48000', '-af', (chain + ',' if chain else '') + 'aformat=channel_layouts=stereo', f)
    inputs += ['-i', f]; ms = int(c['at'] * 1000)
    filt.append(f'[{i + 1}]adelay={ms}|{ms}[s{i}]')
if not cues:
    ff('-i', BASE, '-c', 'copy', OUT); print('no cues; copied base'); sys.exit(0)
mix = ''.join(f'[s{i}]' for i in range(len(cues)))
graph = ';'.join(filt) + f';{mix}amix=inputs={len(cues)}:normalize=0,volume=0.7[fx];[0:a]aformat=channel_layouts=stereo[base];[base][fx]amix=inputs=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11'
ff('-i', BASE, *inputs, '-filter_complex', graph, '-ar', '48000', OUT)
print('wrote', OUT, len(cues), 'cues')
