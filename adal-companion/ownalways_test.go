package main

import (
	"os"
	"path/filepath"
	"testing"
)

// Always this PC's own copy: there as soon as it is ready, kept through a short silence (a restart), left only after
// a minute of no answer; the off switches.
func TestOwnAlways(t *testing.T) {
	var k ownKeeper
	if k.step(false) {
		t.Fatal("own copy not ready: not used")
	}
	if !k.step(true) {
		t.Fatal("ready: used")
	}
	for i := 1; i < ownLeaveAfter; i++ {
		if !k.step(false) {
			t.Fatalf("a short silence (%d looks) moved the window", i)
		}
	}
	if !k.step(true) {
		t.Fatal("back")
	}
	for i := 1; i < ownLeaveAfter; i++ {
		k.step(false)
	}
	if k.step(false) {
		t.Fatal("silent a minute: the window leaves it")
	}
	if !k.step(true) {
		t.Fatal("ready again: used again")
	}

	root := t.TempDir()
	if !ownAlwaysOn(root) {
		t.Fatal("on by default")
	}
	os.WriteFile(filepath.Join(root, "own-always-off"), nil, 0o600)
	if ownAlwaysOn(root) {
		t.Fatal("off by the file")
	}
	os.Remove(filepath.Join(root, "own-always-off"))
	t.Setenv("ADAL_OWN_ALWAYS", "0")
	if ownAlwaysOn(root) {
		t.Fatal("off by ADAL_OWN_ALWAYS=0")
	}
}
