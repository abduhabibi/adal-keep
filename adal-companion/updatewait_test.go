package main

import (
	"testing"
	"time"
)

// An update waits while this PC's own robots have a run working or waiting for a person, however long.
func TestUpdateWaitsOwnRobots(t *testing.T) {
	old := ownRobotsBusy
	defer func() { ownRobotsBusy = old }()
	busyUntil := time.Now().Add(6 * time.Second)
	ownRobotsBusy = func() bool { return time.Now().Before(busyUntil) }
	t0 := time.Now()
	if !waitOwnRobots(nil) || time.Since(t0) < 5*time.Second {
		t.Fatalf("did not wait for the run (%v)", time.Since(t0))
	}
	// Asked to stop while waiting: false, nothing done.
	ownRobotsBusy = func() bool { return true }
	q := make(chan struct{})
	close(q)
	if waitOwnRobots(q) {
		t.Fatal("stopping: must not go on")
	}
	t.Setenv("ADAL_UPDATE_WAITS_ROBOTS", "0")
	if !waitOwnRobots(nil) {
		t.Fatal("off: as before")
	}
}
