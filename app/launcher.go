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
	"strings"
)

// Only the static app belongs in the download. Never embed a project directory.
//
//go:embed index.html styles.css analysis.js app.js charts.js parser.js sample-data.js logo.png favicon.ico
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

func installShortcut() error {
	data := os.Getenv("XDG_DATA_HOME")
	if !filepath.IsAbs(data) {
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		data = filepath.Join(home, ".local", "share")
	}
	app, err := os.Executable()
	if err != nil {
		return err
	}
	if strings.ContainsAny(app, "\n\r") {
		return fmt.Errorf("the application path contains a line break")
	}
	// Desktop entries unescape the value before parsing Exec as a command.
	quote := strings.NewReplacer(`\`, `\\\\`, `"`, `\\"`, "`", "\\\\`", `$`, `\\$`, `%`, `%%`)
	command := `"` + quote.Replace(app) + `"`
	// GIO checks the executable name before expanding %% to a literal %.
	if strings.Contains(app, "%") {
		if strings.Contains(app, "=") {
			return fmt.Errorf("move the file to a path without %% or = before adding a shortcut")
		}
		command = "/usr/bin/env -- " + command
	}
	entry := fmt.Sprintf(`[Desktop Entry]
Type=Application
Name=Instagram Time Calculator
Exec=%s
Icon=instatime
Terminal=false
Categories=Utility;
`, command)
	icon, err := assets.ReadFile("logo.png")
	if err != nil {
		return err
	}
	icons := filepath.Join(data, "icons", "hicolor", "512x512", "apps")
	apps := filepath.Join(data, "applications")
	for _, dir := range []string{icons, apps} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			return err
		}
	}
	if err := os.WriteFile(filepath.Join(icons, "instatime.png"), icon, 0644); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(apps, "instatime.desktop"), []byte(entry), 0644)
}

func run() error {
	if runtime.GOOS == "linux" && len(os.Args) == 2 && os.Args[1] == "--install-shortcut" {
		return installShortcut()
	}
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
