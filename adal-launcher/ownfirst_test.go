package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOwnCopyFirst(t *testing.T) {
	list := []string{"http://192.168.1.6:4000", "http://127.0.0.1:4140/", "http://192.168.1.15:4000"}
	if got := ownCopyIn(list, "4140"); got != "http://127.0.0.1:4140" {
		t.Fatalf("own copy: %q", got)
	}
	if got := ownCopyIn([]string{"http://192.168.1.6:4000", "http://127.0.0.1:4000"}, "4140"); got != "" {
		t.Fatalf("no own copy in the list: %q", got)
	}
	root := t.TempDir()
	if !ownAlwaysWindow(root) {
		t.Fatal("on by default")
	}
	os.WriteFile(filepath.Join(root, "own-always-off"), nil, 0o600)
	if ownAlwaysWindow(root) {
		t.Fatal("off by the file")
	}
	os.Remove(filepath.Join(root, "own-always-off"))
	t.Setenv("ADAL_OWN_ALWAYS", "0")
	if ownAlwaysWindow(root) {
		t.Fatal("off by ADAL_OWN_ALWAYS=0")
	}
}
