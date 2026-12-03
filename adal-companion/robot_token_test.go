package main

import (
	"os"
	"path/filepath"
	"testing"
)

// The robots' key is the same after a restart (a new start reads the kept one), and the file is the user's only.
func TestRobotTokenKeptAcrossStarts(t *testing.T) {
	root := t.TempDir()
	old := robotToken
	t.Cleanup(func() { robotToken = old })
	robotToken = newRobotToken()
	first := robotToken
	initRobotToken(root)
	b, err := os.ReadFile(robotTokenFile(root))
	if err != nil || string(b) != first {
		t.Fatalf("not kept: %q %v", b, err)
	}
	if fi, _ := os.Stat(robotTokenFile(root)); fi != nil && fi.Mode().Perm()&0o077 != 0 && filepath.Separator == '/' {
		t.Fatalf("readable by others: %v", fi.Mode())
	}
	robotToken = newRobotToken() // the next start
	initRobotToken(root)
	if robotToken != first {
		t.Fatal("a restart made a new key")
	}
	t.Setenv("ADAL_ROBOT_TOKEN_KEEP", "0")
	robotToken = newRobotToken()
	initRobotToken(root)
	if robotToken == first {
		t.Fatal("off: a new key each start")
	}
}
