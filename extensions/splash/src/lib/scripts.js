// Both scripts are constant strings on purpose: Muxy remembers a shell-form exec by its exact
// text, so "Allow & remember" grants these lookups and nothing else. Variable input (the ports)
// goes through stdin.

// What is installed: CLI version, Mac memory, agents, suggested models, downloaded models.
export const INFO_SCRIPT = `
bin=$(command -v splash) || exit 127
echo "version $(splash --version 2>/dev/null)"
echo "memory $(/usr/sbin/sysctl -n hw.memsize)"
splash --help 2>/dev/null | sed -n 's/^usage:.*{\\(.*\\)}.*/\\1/p' | tr ',' '\\n' | while read -r name; do
  [ "$name" = serve ] && continue
  if command -v "$name" >/dev/null 2>&1; then echo "agent $name 1"; else echo "agent $name 0"; fi
done
real=$(readlink -f "$bin")
sed -n '/^[^#]/s/^/suggested /p' "\${real%/bin/*}/libexec/install/suggested-models.tsv" 2>/dev/null
data=\${SPLASH_DATA_DIR:-$HOME/Library/Application Support/Splash}
find "$data/models" -mindepth 3 -maxdepth 3 -name model.json 2>/dev/null | while read -r file; do
  dir=\${file%/model.json}
  owner=\${dir%/*}
  echo "installed \${owner##*/}/\${dir##*/}"
done
exit 0
`;

// The state of each port on stdin: Splash's own serve record, then what answers over HTTP.
export const STATUS_SCRIPT = `
run="$HOME/Library/Application Support/Splash/runtime"
while read -r port; do
  case $port in ''|*[!0-9]*) continue ;; esac
  echo "port $port"
  if [ -f "$run/serve-$port.json" ]; then
    record=$(tr -d '\\n' < "$run/serve-$port.json")
    echo "record $record"
    pid=$(printf '%s' "$record" | sed -n 's/.*"pid": *\\([0-9]*\\).*/\\1/p')
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then echo "alive 1"; fi
  fi
  [ -f "$run/serve-$port.lock" ] && echo "lock $(tr -d '\\n' < "$run/serve-$port.lock")"
  body=$(curl -s --noproxy '*' --max-time 2 -w '\\nhttp %{http_code}' "http://127.0.0.1:$port/v1/models" </dev/null)
  echo "http $(printf '%s' "$body" | sed -n '$s/^http //p')"
  echo "body $(printf '%s' "$body" | sed '$d' | tr -d '\\n')"
done
exit 0
`;
