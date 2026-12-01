package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The window follows the main PC, and this PC's own copy only once it is switched to it;
// the copy counts as joined only when its server says so (sync-id.json).
func TestFullCopyWindowAndJoined(t *testing.T) {
	root := t.TempDir()
	old := hostServer
	hostServer = "http://192.168.1.4:4000/"
	t.Cleanup(func() { hostServer = old; usingOwn = false })
	if got := windowHost(); got != "http://192.168.1.4:4000" {
		t.Fatalf("window: %q", got)
	}
	usingOwn = true
	if got := windowHost(); got != ownServerURL() {
		t.Fatalf("own copy: %q", got)
	}
	if fullJoined(root) {
		t.Fatal("joined with nothing there")
	}
	data := fullData(root)
	os.MkdirAll(data, 0o755)
	os.WriteFile(filepath.Join(data, "sync-id.json"), []byte(`{"pc_id":"aaaaaaaaaaaa","slot":1}`), 0o600)
	if fullJoined(root) {
		t.Fatal("not joined yet (no joined_main)")
	}
	os.WriteFile(filepath.Join(data, "sync-id.json"), []byte(`{"pc_id":"aaaaaaaaaaaa","slot":2,"joined_main":"bbbbbbbbbbbb"}`), 0o600)
	if !fullJoined(root) {
		t.Fatal("joined")
	}
	// No server kept here: the full copy is not wanted (nothing to run).
	s := &standbyRunner{root: root, peers: map[string]standbyPeer{}}
	if s.fullWanted() {
		t.Fatal("wanted without a server")
	}
}

// A newer server put in place keeps this PC's own data and uploads (its full copy).
func TestSwapServerKeepsDataAndUploads(t *testing.T) {
	root := t.TempDir()
	s := &standbyRunner{root: root, peers: map[string]standbyPeer{}}
	cur, nw := serverDir(root), serverDir(root)+".new"
	for _, p := range []string{"backend/data/data.sqlite", "backend/uploads/12/3/a.pdf", "backend/server.js"} {
		os.MkdirAll(filepath.Dir(filepath.Join(cur, p)), 0o755)
		os.WriteFile(filepath.Join(cur, p), []byte("old "+p), 0o644)
	}
	os.MkdirAll(filepath.Join(nw, "backend"), 0o755)
	os.WriteFile(filepath.Join(nw, "backend", "server.js"), []byte("new"), 0o644)
	t.Setenv("ADAL_LEGACY_SWAP", "1") // (the old swap, kept behind its switch)
	if err := s.swapServer(); err != nil {
		t.Fatal(err)
	}
	for p, want := range map[string]string{"backend/data/data.sqlite": "old backend/data/data.sqlite", "backend/uploads/12/3/a.pdf": "old backend/uploads/12/3/a.pdf", "backend/server.js": "new"} {
		if b, _ := os.ReadFile(filepath.Join(cur, p)); string(b) != want {
			t.Fatalf("%s: %q", p, b)
		}
	}
}

// DESKTOP-10RD4GN, 2026-12-01: an older unsigned server.new is set aside, never put in place and
// never deleted — what it holds (a data folder from a swap cut off half-way) stays; server\ is
// untouched (the signed release brings it up to date, lanupdate.go).
func TestOldServerNewSetAsideNothingDeleted(t *testing.T) {
	root := t.TempDir()
	s := &standbyRunner{root: root, peers: map[string]standbyPeer{}}
	cur, nw := serverDir(root), serverDir(root)+".new"
	files := map[string]string{
		filepath.Join(cur, "backend", "data", "data.sqlite"): "here",
		filepath.Join(cur, "backend", "server.js"):           "current",
		filepath.Join(nw, "backend", "data", "data.sqlite"):  "the half-way one",
		filepath.Join(nw, "backend", "server.js"):            "23 Nov",
	}
	for p, b := range files {
		os.MkdirAll(filepath.Dir(p), 0o755)
		os.WriteFile(p, []byte(b), 0o644)
	}
	if err := s.swapServer(); err != nil {
		t.Fatal(err)
	}
	if dirExists(nw) {
		t.Fatal("server.new still there")
	}
	aside, _ := filepath.Glob(nw + "-aside-*")
	if len(aside) != 1 {
		t.Fatalf("set aside: %v", aside)
	}
	for p, want := range map[string]string{
		filepath.Join(cur, "backend", "data", "data.sqlite"):      "here",
		filepath.Join(cur, "backend", "server.js"):                "current",
		filepath.Join(aside[0], "backend", "data", "data.sqlite"): "the half-way one",
		filepath.Join(aside[0], "backend", "server.js"):           "23 Nov",
	} {
		if b, _ := os.ReadFile(p); string(b) != want {
			t.Fatalf("%s: %q, want %q", p, b, want)
		}
	}
}

// The old swap (ADAL_LEGACY_SWAP=1) never deletes a data folder already in server.new: set aside next to it.
func TestLegacySwapDeletesNoData(t *testing.T) {
	t.Setenv("ADAL_LEGACY_SWAP", "1")
	root := t.TempDir()
	s := &standbyRunner{root: root, peers: map[string]standbyPeer{}}
	cur, nw := serverDir(root), serverDir(root)+".new"
	for p, b := range map[string]string{
		filepath.Join(cur, "backend", "data", "data.sqlite"): "here",
		filepath.Join(nw, "backend", "data", "data.sqlite"):  "the half-way one",
		filepath.Join(nw, "backend", "server.js"):            "new",
	} {
		os.MkdirAll(filepath.Dir(p), 0o755)
		os.WriteFile(p, []byte(b), 0o644)
	}
	if err := s.swapServer(); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(cur, "backend", "data", "data.sqlite")); string(b) != "here" {
		t.Fatalf("data: %q", b)
	}
	kept, _ := filepath.Glob(filepath.Join(cur, "backend", "data-aside-*", "data.sqlite"))
	if len(kept) != 1 {
		t.Fatalf("the half-way data was not kept: %v", kept)
	}
}

// Why the own copy does not run is said; a copy that joined runs without the main PC's number
// (DESKTOP-10RD4GN ran none for a week, saying nothing).
func TestOwnCopyWhyNot(t *testing.T) {
	root := t.TempDir()
	s := &standbyRunner{root: root, peers: map[string]standbyPeer{}}
	t.Setenv("ADAL_PC_NUMBER", "")
	old := identityPath
	identityPath = func() string { return filepath.Join(root, "main-pc.json") }
	t.Cleanup(func() { identityPath = old })
	if why := s.fullWhyNot(); why == "" || !strings.Contains(why, "no server here") {
		t.Fatalf("no server: %q", why)
	}
	for _, p := range []string{serverNode(root), filepath.Join(serverBackend(root), "server.js")} {
		os.MkdirAll(filepath.Dir(p), 0o755)
		os.WriteFile(p, []byte("x"), 0o644)
	}
	if mainNumber() != "" {
		t.Skip("a companion.conf next to the test program gives a number")
	}
	if why := s.fullWhyNot(); !strings.Contains(why, "number") {
		t.Fatalf("not joined, no number: %q", why)
	}
	os.MkdirAll(fullData(root), 0o755)
	os.WriteFile(filepath.Join(fullData(root), "sync-id.json"), []byte(`{"pc_id":"aaaaaaaaaaaa","slot":2,"joined_main":"bbbbbbbbbbbb"}`), 0o600)
	if why := s.fullWhyNot(); why != "" {
		t.Fatalf("joined, no number: it runs — got %q", why)
	}
	t.Setenv("ADAL_OWN_COPY_NEEDS_NUMBER", "1")
	if why := s.fullWhyNot(); !strings.Contains(why, "number") {
		t.Fatalf("switch back: %q", why)
	}
}

// On by default for everyone; off only when the main PC said so (kept) or ADAL_FULL_COPY=0.
func TestFullCopyOnByDefault(t *testing.T) {
	root := t.TempDir()
	old := fullCopyEnv
	t.Cleanup(func() { fullCopyEnv = old })
	fullCopyEnv = ""
	if !fullCopyAllowed(root) {
		t.Fatal("off by default")
	}
	os.WriteFile(filepath.Join(root, "full-copy.json"), []byte(`{"on":false}`), 0o644)
	if fullCopyAllowed(root) {
		t.Fatal("the main PC said off (emergency)")
	}
	os.WriteFile(filepath.Join(root, "full-copy.json"), []byte(`{"on":true}`), 0o644)
	if !fullCopyAllowed(root) {
		t.Fatal("the main PC said on")
	}
	fullCopyEnv = "0"
	if fullCopyAllowed(root) {
		t.Fatal("ADAL_FULL_COPY=0 wins")
	}
}

// A step of the own copy's loop that hangs is named (DESKTOP-10RD4GN said nothing for days).
func TestStuckStepNamed(t *testing.T) {
	fullStep("starting the server: node.exe")
	t.Cleanup(func() { fullStep("") })
	if name, _ := stuckStep(time.Now(), 90*time.Second); name != "" {
		t.Fatalf("not stuck yet: %q", name)
	}
	if name, d := stuckStep(time.Now().Add(2*time.Minute), 90*time.Second); name != "starting the server: node.exe" || d < 90*time.Second {
		t.Fatalf("stuck: %q %s", name, d)
	}
	fullStep("")
	if name, _ := stuckStep(time.Now().Add(time.Hour), 90*time.Second); name != "" {
		t.Fatalf("done: %q", name)
	}
}
