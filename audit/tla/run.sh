#!/usr/bin/env bash
# Re-run every model in this directory with everystate (npx, no install).
# Prints one line per config: outcome, violated invariant, distinct states, depth.
set -u
cd "$(dirname "$0")"
for cfg in *.cfg; do
  spec="${cfg%%_*}"; spec="${spec%.cfg}"
  out=$(npx -y everystate@0.4.5 -deadlock -workers auto -json -config "$cfg" "$spec.tla" 2>/dev/null)
  printf '%-48s ' "$cfg"
  python3 -I -c 'import json,sys; d=json.loads(sys.stdin.read()); print(d.get("status"), d.get("name",""), "distinct="+str(d.get("distinct")), "depth="+str(d.get("depth")))' <<<"$out"
done
