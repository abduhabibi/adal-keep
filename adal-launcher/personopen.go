//go:build windows

// personopen.go — a person opens Adal Keep: the robot window opens AT ONCE; a person closes it: it rests for good (the
// owner, 2026-12-03: "if it is closed, rest for good … when I open it, it should immediately open the Chrome. It
// shouldn't wait for anything").
//
//   - A click on the icon (not --background): closed-by-person.json goes, and open-window.json asks Adal Robots for the
//     one window with its 5 site tabs now (siteTabs.js looks every second) — before the server, the queue or the main PC.
//   - Adal Keep's last window closed: closed-by-person.json — nothing opens the robot window until a person opens Adal
//     Keep again (backend services/personClosed.js, adal-companion closed.go).
//
// The files are in this install's backend data and in a Companion's own copy (server\backend\data).
// Off: ADAL_CLOSED_REST=0.
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

func closedRestOn() bool { return os.Getenv("ADAL_CLOSED_REST") != "0" }

func personDataDirs(root string) []string {
	var out []string
	for _, d := range []string{filepath.Join(root, "backend", "data"), filepath.Join(root, "server", "backend", "data")} {
		if fi, err := os.Stat(filepath.Dir(d)); err == nil && fi.IsDir() {
			out = append(out, d)
		}
	}
	return out
}

func writeAt(p string, by string) {
	b, _ := json.Marshal(map[string]any{"at": time.Now().UnixMilli(), "by": by})
	os.MkdirAll(filepath.Dir(p), 0o755)
	os.WriteFile(p+".new", b, 0o644)
	os.Rename(p+".new", p)
}

// personOpens: the rest ends, the window is asked for now.
func personOpens(root string) {
	if !closedRestOn() {
		return
	}
	for _, d := range personDataDirs(root) {
		os.Remove(filepath.Join(d, "closed-by-person.json"))
		writeAt(filepath.Join(d, "open-window.json"), "a person opened Adal Keep")
	}
	logf("a person opened Adal Keep: the robot window opens now")
}

// personClosed: Adal Keep's last window was closed.
func personClosed(root, by string) {
	if !closedRestOn() {
		return
	}
	for _, d := range personDataDirs(root) {
		if _, err := os.Stat(filepath.Join(d, "closed-by-person.json")); err == nil {
			continue
		}
		writeAt(filepath.Join(d, "closed-by-person.json"), by)
	}
	logf("%s — nothing opens the robot window until a person opens Adal Keep", by)
}

// watchLastWindow: Adal Keep's app window seen open, then none for 4 s → the person closed it.
func watchLastWindow(root string) {
	if !closedRestOn() {
		return
	}
	go func() {
		seen, gone := false, 0
		for {
			time.Sleep(2 * time.Second)
			if len(appWindows(root)) > 0 {
				seen, gone = true, 0
				continue
			}
			if seen {
				if gone++; gone >= 2 {
					personClosed(root, "Adal Keep's last window was closed")
					seen, gone = false, 0
				}
			}
		}
	}()
}
