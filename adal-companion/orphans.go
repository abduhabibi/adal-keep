package main

// orphans.go — an own copy (server\runtime\node.exe server.js) left running by an earlier start of this program is
// stopped before the new one starts (2026-12-01, DESKTOP-RPFQ8LN: after an update the old copy, its parent gone, still
// held port 4140 and the database; the new one could not bind, fought it for the database — "SQLITE_BUSY" — and its
// robots never started). Only a node.exe of this install's own runtime whose parent process is gone: never a person's
// Node, never the copy this program runs now. Off: ADAL_STOP_ORPHANS=0.

import (
	"log"
	"os"
	"path/filepath"
	"strings"
)

type procInfo struct {
	PID    int    `json:"ProcessId"`
	Parent int    `json:"ParentProcessId"`
	Exe    string `json:"ExecutablePath"`
}

// orphansOf: the process numbers to stop. Pure.
func orphansOf(list []procInfo, exe string, keep int) []int {
	alive := map[int]bool{}
	for _, p := range list {
		alive[p.PID] = true
	}
	want := strings.ToLower(filepath.Clean(exe))
	var out []int
	for _, p := range list {
		if p.PID == keep || p.Exe == "" || strings.ToLower(filepath.Clean(p.Exe)) != want {
			continue
		}
		if p.Parent != 0 && alive[p.Parent] {
			continue // its program is still there
		}
		out = append(out, p.PID)
	}
	return out
}

// stopOrphanCopies: before the own copy starts.
func stopOrphanCopies(root string, keep int) {
	if os.Getenv("ADAL_STOP_ORPHANS") == "0" {
		return
	}
	list, err := processList()
	if err != nil || len(list) == 0 {
		return
	}
	for _, pid := range orphansOf(list, serverNode(root), keep) {
		if err := killPID(pid); err == nil {
			log.Printf("🗂 an own copy left by an earlier start (pid %d, its program gone) stopped — it held the port and the database", pid)
		} else {
			log.Printf("🗂 an own copy left by an earlier start (pid %d) could not be stopped: %v", pid, err)
		}
	}
}
