// closed.go — closed by the person: rests for good (the owner, 2026-12-03: "Chrome just opened by itself and opened the 5
// tabs, after I closed both Adal Keep and the Chrome … if it is closed, rest for good").
//
// <data>/closed-by-person.json (the same file as the server's personClosed.js): while it is there, ensureRobotBrowser
// opens nothing — not for this PC's robots, not for the main PC, not for the window check. It is written when the robot
// browser this program started ends and nobody here closed it (robot-closing.json, 30 s: Adal Keep's own close — the
// headless check, the self-test). Only a person opening Adal Keep (the launcher) or pressing "Open window" removes it.
//
// Off: ADAL_CLOSED_REST=0.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"
)

func closedRestOn() bool { return os.Getenv("ADAL_CLOSED_REST") != "0" }

// closedDirs: the own copy's data folder (a Companion) and an install's backend data (the main PC's install).
func closedDirs(root string) []string {
	return []string{fullData(root), filepath.Join(root, "backend", "data")}
}

func readAt(p string) int64 {
	b, err := os.ReadFile(p)
	if err != nil {
		return 0
	}
	var v struct {
		At int64 `json:"at"`
	}
	if json.Unmarshal(b, &v) != nil {
		return 0
	}
	return v.At
}

// closedByPerson: the robot window was closed by the person and nobody has opened Adal Keep since.
func closedByPerson(root string) bool {
	if !closedRestOn() {
		return false
	}
	for _, d := range closedDirs(root) {
		if readAt(filepath.Join(d, "closed-by-person.json")) > 0 {
			return true
		}
	}
	return false
}

// closingByUs: this program (or Adal Keep) closes the robot browser itself now — not the person's close.
func closingByUs(root string) {
	b, _ := json.Marshal(map[string]int64{"at": time.Now().UnixMilli()})
	os.MkdirAll(fullData(root), 0o755)
	os.WriteFile(filepath.Join(fullData(root), "robot-closing.json"), b, 0o644)
}

func closedByUsLately(root string) bool {
	for _, d := range closedDirs(root) {
		if time.Now().UnixMilli()-readAt(filepath.Join(d, "robot-closing.json")) < 30000 {
			return true
		}
	}
	return false
}

// robotBrowserEnded: the robot browser this program started has ended. Not by us → the person closed it.
func robotBrowserEnded(root string) {
	if !closedRestOn() || closedByUsLately(root) || closedByPerson(root) {
		return
	}
	b, _ := json.Marshal(map[string]any{"at": time.Now().UnixMilli(), "by": "the robot window was closed"})
	os.MkdirAll(fullData(root), 0o755)
	if err := os.WriteFile(filepath.Join(fullData(root), "closed-by-person.json"), b, 0o644); err == nil {
		log.Printf("🤖 the robot window was closed by the person — nothing opens it again until a person opens Adal Keep")
	}
}

var errClosedByPerson = fmt.Errorf("the robot window was closed by the person — Open Adal Keep to continue")
