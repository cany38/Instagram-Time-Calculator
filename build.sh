#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist
export CGO_ENABLED=0 GOARCH=amd64 GOPROXY=off GOTOOLCHAIN=local
GOOS=windows go build -trimpath -buildvcs=false -ldflags='-s -w -H=windowsgui' -o dist/Instagram-Time-Calculator.exe launcher.go
GOOS=linux go build -trimpath -buildvcs=false -ldflags='-s -w' -o dist/Instagram-Time-Calculator-Linux-x86_64 launcher.go
