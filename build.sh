#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist
out="$PWD/dist"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export CGO_ENABLED=0 GOARCH=amd64 GOPROXY=off GOTOOLCHAIN=local GOWORK=off

# Go links Windows resources when building the package, not a single .go file.
cp go.mod "$work/"
cd app
cp launcher.go index.html styles.css analysis.js app.js charts.js parser.js sample-data.js logo.png favicon.ico "$work/"
cd "$work"
printf '1 ICON "favicon.ico"\n' > icon.rc
llvm-rc /no-preprocess /FO icon.res icon.rc
llvm-cvtres /MACHINE:X64 /TIMESTAMP:0 /OUT:icon_windows_amd64.syso icon.res
GOOS=windows go build -trimpath -buildvcs=false -ldflags='-s -w -H=windowsgui' -o "$out/Instagram-Time-Calculator.exe" .
GOOS=linux go build -trimpath -buildvcs=false -ldflags='-s -w' -o "$out/Instagram-Time-Calculator-Linux-x86_64" .
