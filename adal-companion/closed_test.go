package main

import (
	"os"
	"path/filepath"
	"testing"
)

// Closed by the person → ensureRobotBrowser opens nothing (no browser started), whoever asks; a person's open clears it.
func TestClosedByPersonOpensNothing(t *testing.T) {
	root := t.TempDir()
	os.MkdirAll(fullData(root), 0o755)
	old := robotDebugPort
	robotDebugPort = 1 // nothing answers there
	defer func() { robotDebugPort = old }()
	// The browser this program started ended, nobody here closed it: the person's close.
	robotBrowserEnded(root)
	if !closedByPerson(root) {
		t.Fatal("the person's close was not recorded")
	}
	if _, err := ensureRobotBrowser(root, false); err != errClosedByPerson {
		t.Fatalf("closed: want errClosedByPerson, got %v", err)
	}
	// Adal Keep's own close (the headless check, the self-test) is not the person's.
	os.Remove(filepath.Join(fullData(root), "closed-by-person.json"))
	closingByUs(root)
	robotBrowserEnded(root)
	if closedByPerson(root) {
		t.Fatal("our own close was taken for the person's")
	}
	// Off: as before.
	os.WriteFile(filepath.Join(fullData(root), "closed-by-person.json"), []byte(`{"at":1}`), 0o644)
	t.Setenv("ADAL_CLOSED_REST", "0")
	if closedByPerson(root) {
		t.Fatal("off: never closed")
	}
}
