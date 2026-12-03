#!/usr/bin/env bash
# Thermal wrapper for CPU-heavy commands on this laptop (model fits, CV runs, twins, feature
# builds, large test runs). Shares one machine-wide lock with other local heavy jobs. The laptop powers off near 95 C
# (package).
#
# Usage: bash tools/heavy.sh <command> [args...]
#
# - One heavy job at a time across the whole machine: takes the shared machine-wide lock file. A second job waits in the queue.
# - Starts only when the CPU package (thermal_zone1, x86_pkg_temp) is below 75 C.
# - Runs on 2 CPU threads (HEAVY_CPUS, default 0,1) at nice 10, with BLAS/OpenMP thread
#   counts capped to match. n_jobs above 2 gains nothing here.
# - Pauses (SIGSTOP, whole process group) at HEAVY_PAUSE_AT (default 84 C) and resumes
#   below 75 C; checks every second.
# - Exit status is the command's. Start, pause, resume and end lines go to
#   tools/heavy-ledger.log (git-ignored via *.log), times in IST.
# - Do not wrap the command in `timeout`: a pause would eat its clock. Wall times measured
#   under this wrapper include queue and pause time; read "paused=" in the end line.
set -u
[ $# -gt 0 ] || { echo "usage: bash tools/heavy.sh <command> [args...]" >&2; exit 2; }
DIR=$(dirname "$(readlink -f "$0")")
LEDGER=$DIR/heavy-ledger.log
LOCK=${HEAVY_LOCK:-$(cat "$HOME/.config/heavy_lock" 2>/dev/null)}
[ -n "$LOCK" ] && [ -e "$LOCK" ] || LOCK=/tmp/heavy-full-suite.lock
ZONE=/sys/class/thermal/thermal_zone1/temp
CPUS=${HEAVY_CPUS:-0,1}
PAUSE_AT=${HEAVY_PAUSE_AT:-84}
RESUME_BELOW=75
ncpu=$(echo "$CPUS" | tr ',' '\n' | wc -l)
export OMP_NUM_THREADS=$ncpu OPENBLAS_NUM_THREADS=$ncpu MKL_NUM_THREADS=$ncpu NUMEXPR_NUM_THREADS=$ncpu LOKY_MAX_CPU_COUNT=$ncpu
stamp() { TZ=Asia/Kolkata date '+%F %T IST'; }
temp() { echo $(( $(cat "$ZONE") / 1000 )); }
queued=$(date +%s)
exec 9>>"$LOCK"
flock 9
while :; do start_t=$(temp); [ "$start_t" -lt "$RESUME_BELOW" ] && break; sleep 10; done
waited=$(( $(date +%s) - queued ))
cmd=$(printf '%s ' "$@" | cut -c1-160)
echo "heavy.sh: started at ${start_t}C after ${waited}s in the queue" >&2
echo "$(stamp) start ${start_t}C waited=${waited}s cwd=$PWD :: $cmd" >> "$LEDGER"
setsid taskset -c "$CPUS" nice -n 10 "$@" 9>&- &
pid=$!
# Every descendant, including ones that started their own process group (e.g. Playwright's browser).
tree_pids() { local q=$1; echo "$q"; for c in $(pgrep -P "$q"); do tree_pids "$c"; done; }
sig_tree() { for x in $(tree_pids "$pid"); do kill -"$1" "$x" 2>/dev/null; done; }
trap 'sig_tree CONT; kill -CONT -- -"$pid" 2>/dev/null; sig_tree TERM; kill -TERM -- -"$pid" 2>/dev/null' INT TERM
paused=0
pauses=0
paused_s=0
peak=$start_t
while kill -0 "$pid" 2>/dev/null; do
  t=$(temp)
  [ "$t" -gt "$peak" ] && peak=$t
  if [ "$t" -ge "$PAUSE_AT" ] && [ "$paused" -eq 0 ]; then
    sig_tree STOP; kill -STOP -- -"$pid" 2>/dev/null; paused=1; pauses=$((pauses + 1))
    echo "heavy.sh: paused at ${t}C" >&2
    echo "$(stamp) pause ${t}C :: $cmd" >> "$LEDGER"
  elif [ "$paused" -eq 1 ] && [ "$t" -lt "$RESUME_BELOW" ]; then
    sig_tree CONT; kill -CONT -- -"$pid" 2>/dev/null; paused=0
    echo "heavy.sh: resumed at ${t}C" >&2
    echo "$(stamp) resume ${t}C :: $cmd" >> "$LEDGER"
  fi
  [ "$paused" -eq 1 ] && paused_s=$((paused_s + 1))
  sleep 1
done
wait "$pid"
status=$?
echo "$(stamp) end   peak ${peak}C pauses=${pauses} paused=${paused_s}s exit=${status} :: $cmd" >> "$LEDGER"
exit $status
