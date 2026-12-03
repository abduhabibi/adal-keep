package main

import (
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// DESKTOP-10RD4GN after b718ae7: the robot browser started headless before the update stays headless while the main PC
// drives it. adal-companion closes it (no run in it) and starts it again as the window; a run's tab keeps it.
// (Headless here: the "window" start records its flags, then runs headless — never a window on this PC.)
func TestHeadlessRobotBrowserRestartedAsWindow(t *testing.T) {
	chrome, err := exec.LookPath("google-chrome")
	if err != nil {
		t.Skip("no Chrome")
	}
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	oldPort, oldOS, oldHealth := robotDebugPort, robotGOOS, robotsHealthURL
	robotDebugPort, robotGOOS, robotsHealthURL = port, "windows", "http://127.0.0.1:1/health"
	t.Cleanup(func() { robotDebugPort, robotGOOS, robotsHealthURL = oldPort, oldOS, oldHealth })

	root := t.TempDir()
	os.MkdirAll(filepath.Join(root, "browser"), 0o755)
	argsFile := filepath.Join(root, "args")
	os.WriteFile(filepath.Join(root, "browser", "chrome.exe"), []byte(fmt.Sprintf("#!/bin/sh\necho \"$@\" > %s\nexec %s --headless=new --disable-gpu \"$@\"\n", argsFile, chrome)), 0o755)
	prof := t.TempDir()
	old := exec.Command(chrome, "--headless=new", "--disable-gpu", "--no-first-run", fmt.Sprintf("--remote-debugging-port=%d", port), "--user-data-dir="+prof, "about:blank")
	if err := old.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { old.Process.Kill(); closeRobot() })
	for i := 0; i < 40; i++ {
		if _, err := robotVersion(); err == nil {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	setName := func(name string) {
		v, _ := robotVersion()
		d, err := cdpDial(v["webSocketDebuggerUrl"].(string))
		if err != nil {
			t.Fatal(err)
		}
		defer d.Close()
		for _, id := range pageTargets(d) {
			a, _ := d.call("Target.attachToTarget", map[string]any{"targetId": id, "flatten": true}, "")
			d.call("Runtime.evaluate", map[string]any{"expression": fmt.Sprintf("window.name=%q", name)}, a["sessionId"].(string))
		}
	}

	// A run works in it: kept.
	setName("adal-run-7")
	if got := checkRobotWindow(root); got != "" {
		t.Fatalf("a run's tab: kept, got %q", got)
	}
	if _, err := robotVersion(); err != nil {
		t.Fatal("closed with a run in it")
	}
	// No run: closed and started again as the window.
	setName("")
	if got := checkRobotWindow(root); got != "headless, restarted as the window" {
		t.Fatalf("got %q", got)
	}
	old.Wait()
	b, _ := os.ReadFile(argsFile)
	if a := string(b); strings.Contains(a, "headless") || !strings.Contains(a, "--window-position=40,20") {
		t.Fatalf("started again with %q", a)
	}
	// Off: nothing done.
	t.Setenv("ADAL_COMPANION_WINDOW_CHECK", "0")
	if got := checkRobotWindow(root); got != "" {
		t.Fatalf("off: got %q", got)
	}
}

func closeRobot() {
	if v, err := robotVersion(); err == nil {
		if d, err := cdpDial(v["webSocketDebuggerUrl"].(string)); err == nil {
			d.call("Browser.close", nil, "")
			d.Close()
		}
	}
}

func TestRobotsUpAnnounced(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(`{"ok":true,"running":0}`)) }))
	defer srv.Close()
	old := robotsHealthURL
	t.Cleanup(func() { robotsHealthURL = old })
	robotsHealthURL = srv.URL + "/health"
	if !robotsUp() {
		t.Fatal("Adal Robots answers: up")
	}
	robotsHealthURL = "http://127.0.0.1:1/health"
	if robotsUp() {
		t.Fatal("nothing answers: not up")
	}
}
