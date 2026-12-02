package main

// ownfirst.go — a Companion's window opens this PC's own copy first (2026-12-02, the owner: "I need it to work on
// this PC always, whether that PC is on or off"). adal-companion.exe names the own copy at /local/host once it has
// joined and answers (adal-companion ownalways.go); it is opened before any other PC, which stays only the way back
// when the own copy is not there. Off: ADAL_OWN_ALWAYS=0, or a file "own-always-off" in the Companion's folder.

import (
	neturl "net/url"
	"os"
	"path/filepath"
	"strings"
)

func ownAlwaysWindow(root string) bool {
	if os.Getenv("ADAL_OWN_ALWAYS") == "0" {
		return false
	}
	_, err := os.Stat(filepath.Join(root, "own-always-off"))
	return err != nil
}

// ownCopyIn: the entry of list that is this PC's own copy (127.0.0.1 at the own copy's port), "" if none.
func ownCopyIn(list []string, port string) string {
	for _, u := range list {
		p, err := neturl.Parse(strings.TrimRight(u, "/"))
		if err == nil && (p.Hostname() == "127.0.0.1" || p.Hostname() == "localhost") && p.Port() == port {
			return strings.TrimRight(u, "/")
		}
	}
	return ""
}
