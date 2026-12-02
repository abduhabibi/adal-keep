// ownalways.go — this PC always works on its own copy (2026-12-02, the owner: "I don't want it to ask me to work on
// this PC or that PC. I need it to work on this PC always, whether that PC is on or off, just update each other on
// updates and files").
//
// With the full copy joined and its server answering, the window works on this PC's own copy, also while the other
// office PC answers: no question, no going back and forth. The copying (sync/engine.js) keeps the PCs the same both
// ways all the time, the documents too; the updates go from PC to PC as before. The window leaves the own copy only
// when its server has not answered for a minute (6 looks in a row): a server restarting after an update is not a
// reason to move the window, which was a reload each time.
// Off: ADAL_OWN_ALWAYS=0, or a file "own-always-off" next to adal-companion.exe — the window follows the main PC as
// before (steady.go).
package main

import (
	"os"
	"path/filepath"
)

const ownLeaveAfter = 6 // looks (10 s apart) with the own server silent before the window leaves it

func ownAlwaysOn(root string) bool {
	if os.Getenv("ADAL_OWN_ALWAYS") == "0" {
		return false
	}
	_, err := os.Stat(filepath.Join(root, "own-always-off"))
	return err != nil
}

// ownKeeper decides, one look after the other, whether the window works on the own copy.
type ownKeeper struct {
	own   bool
	fails int
}

// step: ready = the own copy joined and its server answers now.
func (o *ownKeeper) step(ready bool) bool {
	if ready {
		o.own, o.fails = true, 0
		return true
	}
	if !o.own {
		return false
	}
	o.fails++
	if o.fails >= ownLeaveAfter {
		o.own, o.fails = false, 0
	}
	return o.own
}
