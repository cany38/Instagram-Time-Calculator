#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export XDG_DATA_HOME="$tmp/data" XDG_CACHE_HOME="$tmp/cache"
mkdir -p "$tmp/bin"
cat > "$tmp/bin/xdg-open" <<'EOF'
#!/bin/sh
test -p "$XDG_CACHE_HOME/opened" || exit 1
printf '%s\n' "$1" > "$XDG_CACHE_HOME/opened"
EOF
chmod +x "$tmp/bin/xdg-open"
app="$tmp/Calculator 100%"
cp dist/Instagram-Time-Calculator-Linux-x86_64 "$app"
chmod +x "$app"
PATH="$tmp/bin" "$app" --install-shortcut
entry="$XDG_DATA_HOME/applications/instatime.desktop"
grep -Fq "\"$tmp/Calculator 100%%\"" "$entry"
grep -Fxq 'Icon=instatime' "$entry"
cmp app/logo.png "$XDG_DATA_HOME/icons/hicolor/512x512/apps/instatime.png"
test ! -d "$XDG_CACHE_HOME/InstaTime"

if command -v gio >/dev/null; then
    mkdir -p "$XDG_CACHE_HOME"
    mkfifo "$XDG_CACHE_HOME/opened"
    gio=$(command -v gio)
    PATH="$tmp/bin" "$gio" launch "$entry"
    page=$(timeout 10 cat "$XDG_CACHE_HOME/opened")
    test "$page" = "file://$XDG_CACHE_HOME/InstaTime/app/index.html"
    cmp app/logo.png "$XDG_CACHE_HOME/InstaTime/app/logo.png"
fi
