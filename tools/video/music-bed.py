#!/usr/bin/env python3
"""Tooling (film): an original, procedurally generated Halloween music bed (no samples, no third-party
music, so no licence questions), 152 s, and the final mix with the timed narration.
Layers: a low minor drone (A1/E2 with slow tremolo), wind (filtered noise with a slow swell), a distant bell every
8 s, a music-box motif in A minor, and an organ swell plus a thunder rumble at the block moment (55 s).
The bed sits ~10 dB under the voice and ducks further while a line is spoken. A subtle room echo on the voice (kept low for intelligibility).
Usage: python3 tools/video/music-bed.py <narration dir> <out.wav>
"""
import os, subprocess, sys, wave, re
NARR, OUT = sys.argv[1], sys.argv[2]
D = 152
def ff(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)
tmp = OUT + '.parts'; os.makedirs(tmp, exist_ok=True)
P = lambda n: os.path.join(tmp, n)
# drone: A1 (55 Hz) + E2 (82.41) + A2 (110) with slow tremolo
ff('-f', 'lavfi', '-i', f"aevalsrc='0.22*sin(2*PI*55*t)*(0.75+0.25*sin(2*PI*0.08*t))+0.14*sin(2*PI*82.41*t)*(0.7+0.3*sin(2*PI*0.05*t+1))+0.08*sin(2*PI*110*t)':s=48000:d={D}", '-af', 'lowpass=f=400', P('drone.wav'))
# wind: pink noise, band-limited, slow swells
ff('-f', 'lavfi', '-i', f'anoisesrc=color=pink:amplitude=0.5:d={D}:r=48000', '-af', "highpass=f=200,lowpass=f=1600,volume='0.35*(0.5+0.5*sin(2*PI*t/11))':eval=frame", P('wind.wav'))
# distant bell every 8 s: decaying partials of a low bell
ff('-f', 'lavfi', '-i', f"aevalsrc='0.18*exp(-1.2*mod(t,8))*(sin(2*PI*196*mod(t,8))+0.6*sin(2*PI*392*mod(t,8))+0.35*sin(2*PI*587*mod(t,8)))':s=48000:d={D}", '-af', 'aecho=0.8:0.6:120|240:0.4|0.25', P('bell.wav'))
# music box: A minor arpeggio, one note every 0.5 s, soft
notes = [440, 523.25, 659.25, 523.25, 440, 392, 349.23, 392]
expr = '+'.join(f"0.09*exp(-6*mod(t-{i*0.5},4))*sin(2*PI*{f}*t)*lt(mod(t-{i*0.5},4),0.5)*gte(mod(t-{i*0.5},4),0)" for i, f in enumerate(notes))
ff('-f', 'lavfi', '-i', f"aevalsrc='{expr}':s=48000:d={D}", '-af', 'aecho=0.6:0.5:300:0.3,lowpass=f=3000', P('musicbox.wav'))
# organ swell (A minor chord) and thunder at the block, 55 s -> 70 s
ff('-f', 'lavfi', '-i', f"aevalsrc='between(t,55,70)*0.25*(1-exp(-(t-55)*1.2))*exp(-max(t-64,0)*0.6)*(sin(2*PI*110*t)+0.7*sin(2*PI*130.81*t)+0.6*sin(2*PI*164.81*t)+0.4*sin(2*PI*220*t))':s=48000:d={D}", '-af', 'lowpass=f=1200', P('organ.wav'))
ff('-f', 'lavfi', '-i', f'anoisesrc=color=brown:amplitude=0.9:d={D}:r=48000', '-af', "lowpass=f=180,volume='between(t,55.2,59)*1.4*exp(-(t-55.2)*0.9)':eval=frame", P('thunder.wav'))
ff('-i', P('drone.wav'), '-i', P('wind.wav'), '-i', P('bell.wav'), '-i', P('musicbox.wav'), '-i', P('organ.wav'), '-i', P('thunder.wav'),
   '-filter_complex', 'amix=inputs=6:normalize=0,afade=t=in:d=3,afade=t=out:st=147:d=5,loudnorm=I=-28:TP=-6:LRA=7', P('bed.wav'))
# voice: subtle echo on the first and last line only, then loudness for speech
srt = open(os.path.join(NARR, 'narration-timed.srt')).read()
ff('-i', os.path.join(NARR, 'narration-timed.wav'), '-af', 'aecho=0.8:0.85:45:0.10,aresample=48000', P('voice.wav'))
# duck the bed under the voice (sidechain), mix, normalise to -16 LUFS
ff('-i', P('bed.wav'), '-i', P('voice.wav'), '-filter_complex',
   '[1:a]asplit=2[v][sc];[0:a][sc]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[bd];[bd][v]amix=inputs=2:normalize=0:weights=1 1,loudnorm=I=-16:TP=-1.5:LRA=11',
   '-ar', '48000', OUT)
print('wrote', OUT)
