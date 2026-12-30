//go:build windows || linux

package main

import (
	"embed"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

// Only the static app belongs in the download. Never embed a project directory.
//
//go:embed index.html styles.css analysis.js app.js charts.js parser.js sample-data.js
var assets embed.FS

func install(dir string) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	entries, err := assets.ReadDir(".")
	if err != nil {
		return err
	}
	for _, entry := range entries {
		data, err := assets.ReadFile(entry.Name())
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, entry.Name()), data, 0600); err != nil {
			return err
		}
	}
	return nil
}

func openApp(path string) error {
	path = filepath.ToSlash(path)
	if runtime.GOOS == "windows" {
		path = "/" + path
	}
	page := (&url.URL{Scheme: "file", Path: path}).String()
	var browsers []string
	if runtime.GOOS == "windows" {
		for _, base := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
			if root := os.Getenv(base); root != "" {
				browsers = append(browsers, filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
					filepath.Join(root, "Google", "Chrome", "Application", "chrome.exe"))
			}
		}
	} else {
		browsers = []string{"chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "microsoft-edge"}
	}
	for _, name := range browsers {
		if err := exec.Command(name, "--app="+page).Start(); err == nil {
			return nil
		}
	}
	if runtime.GOOS == "windows" {
		return exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", page).Start()
	}
	return exec.Command("xdg-open", page).Run()
}

func run() error {
	root, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	dir := filepath.Join(root, "InstaTime", "app")
	if err := install(dir); err != nil {
		return err
	}
	return openApp(filepath.Join(dir, "index.html"))
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "Could not open InstaTime:", err)
		os.Exit(1)
	}
}
