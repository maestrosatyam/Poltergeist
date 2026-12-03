#!/usr/bin/env bash
# Thermal-safe queue (review tooling): wait until no Kiro session is running and the CPU
# package is below 80 C, then start the next Kiro session. One Kiro session at a time.
# Usage: tools/next-kiro.sh <log name> <model> <prompt file> [extra kiro-cli args]
set -u; ROOT="$(cd "$(dirname "$0")/.." && pwd)"; name=$1; model=$2; pf=$3; shift 3
while pgrep -x kiro-cli >/dev/null; do sleep 20; done
while [ $(( $(cat /sys/class/thermal/thermal_zone1/temp) / 1000 )) -ge 80 ]; do sleep 15; done
cd "$ROOT"; exec tools/kiro-run.sh "$model" "$(cat "$pf")" "$@" > ".poltergeist/runs/$name.log" 2>&1
