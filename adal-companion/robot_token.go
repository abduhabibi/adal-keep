// robot_token.go — the robots' key stays the same across this program's starts (2026-12-03, DESKTOP-10RD4GN: after an
// update adal-companion started anew with a new key; its own-copy server and Adal Robots, started before with the old
// one, were refused (404) for ever — no robot window). The key is kept in the own copy's data folder (robot-token, read
// by this PC's user only) and used again; the server and Adal Robots read that file (robotsEverywhere.robotTokenNow),
// so a key that changed anyway heals within seconds. Off: ADAL_ROBOT_TOKEN_KEEP=0 (a new key each start, as before).
package main

import (
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var robotTokenOK = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)

func robotTokenFile(root string) string { return filepath.Join(fullData(root), "robot-token") }

// initRobotToken: the kept key, or this start's written down for the next ones (and for the server and the robots).
func initRobotToken(root string) {
	if os.Getenv("ADAL_ROBOT_TOKEN_KEEP") == "0" || root == "" {
		return
	}
	f := robotTokenFile(root)
	if b, err := os.ReadFile(f); err == nil {
		if t := strings.TrimSpace(string(b)); robotTokenOK.MatchString(t) {
			robotToken = t
			log.Printf("🔑 robots' key: the kept one (%s)", f)
			return
		}
	}
	if err := os.MkdirAll(filepath.Dir(f), 0o700); err != nil {
		log.Printf("🔑 robots' key not kept: %v", err)
		return
	}
	tmp := f + ".new"
	if err := os.WriteFile(tmp, []byte(robotToken), 0o600); err == nil && os.Rename(tmp, f) == nil {
		log.Printf("🔑 robots' key kept for the next starts (%s)", f)
	} else {
		log.Printf("🔑 robots' key not kept: %v", err)
	}
}
