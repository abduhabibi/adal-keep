package main

import (
	"context"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A fake Adal Keep on ip:port that says its instance and computer name on /api/health.
func fakeHealth(t *testing.T, ip string, port int, instance, host string) (string, func()) {
	t.Helper()
	l, err := net.Listen("tcp", net.JoinHostPort(ip, itoa(port)))
	if err != nil {
		t.Skipf("cannot listen on %s:%d here: %v", ip, port, err)
	}
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/health":
			w.Write([]byte(`{"status":"ok","role":"main","instance":"` + instance + `","host":"` + host + `"}`))
		case "/api/companion/info":
			w.Write([]byte(`{"service":"adal-keep","name":"Test"}`))
		default:
			http.NotFound(w, r)
		}
	})}
	go srv.Serve(l)
	return "http://" + l.Addr().String(), func() { srv.Close() }
}

func freePort(t *testing.T) int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

// The test PC's world: its main-pc.json, no broadcast answer, the network = the given addresses.
func fastWorld(t *testing.T, targets []string, names map[string][]string) {
	t.Helper()
	oldID, oldScan, oldLook, oldB, oldNow, oldAccept := identityPath, scanTargetsFn, lookupHostFn, broadcastFn, nowFn, acceptServer
	idp := filepath.Join(t.TempDir(), "main-pc.json")
	identityPath = func() string { return idp }
	scanTargetsFn = func() []string { return targets }
	lookupHostFn = func(_ context.Context, h string) ([]string, error) { return names[strings.ToUpper(h)], nil }
	broadcastFn = func() *serverInfo { return nil }
	acceptServer = func(string) bool { return true }
	t.Setenv("ADAL_NO_DISCOVERY", "1")
	oldHost := hostServer
	heal.fails, heal.deadSince, heal.lastSearch = 0, time.Time{}, time.Time{}
	t.Cleanup(func() {
		identityPath, scanTargetsFn, lookupHostFn, broadcastFn, nowFn, acceptServer = oldID, oldScan, oldLook, oldB, oldNow, oldAccept
		hostServer = oldHost
	})
}

// 2026-12-03, KKK Wi-Fi: the main PC moved from .7 to .10. Here: from 127.0.0.7 to 127.0.0.10, with another
// agency's Adal Keep (another instance) at 127.0.0.9 on the same port. Healed within 30 s, by looks every 5 s.
func TestMainPCMovedIsFoundWithin30s(t *testing.T) {
	port := freePort(t)
	oldURL, stopOld := fakeHealth(t, "127.0.0.7", port, "2f3fa01bb33fc3ea", "DESKTOP-1ACAO6S")
	_, stopOther := fakeHealth(t, "127.0.0.9", port, "ffffffffffffffff", "OTHER-PC")
	defer stopOther()
	fastWorld(t, []string{"127.0.0.8", "127.0.0.9", "127.0.0.10", "127.0.0.11"}, nil)

	clock := time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)
	nowFn = func() time.Time { return clock }
	hostServer = oldURL
	if healStep() {
		t.Fatal("it answers: nothing to heal")
	}
	if id := loadIdentity(); id.Instance != "2f3fa01bb33fc3ea" || id.Host != "DESKTOP-1ACAO6S" {
		t.Fatalf("its instance and name must be learned while it answers: %+v", id)
	}
	// The router gives it .10.
	stopOld()
	newURL, stopNew := fakeHealth(t, "127.0.0.10", port, "2f3fa01bb33fc3ea", "DESKTOP-1ACAO6S")
	defer stopNew()
	start := clock
	for i := 0; i < 6 && hostServer != newURL; i++ {
		clock = clock.Add(5 * time.Second)
		healStep()
	}
	if hostServer != newURL {
		t.Fatalf("not healed: still %s (want %s)", hostServer, newURL)
	}
	if took := clock.Sub(start); took > 30*time.Second {
		t.Fatalf("healed after %s: more than 30 s", took)
	}
}

// Its Windows computer name finds it on another network part the scan does not cover.
func TestMainPCFoundByItsComputerName(t *testing.T) {
	port := freePort(t)
	fastWorld(t, nil, map[string][]string{"DESKTOP-1ACAO6S": {"127.0.0.12"}})
	saveIdentity(mainIdentity{Instance: "2f3fa01bb33fc3ea", Host: "DESKTOP-1ACAO6S"})
	newURL, stop := fakeHealth(t, "127.0.0.12", port, "2f3fa01bb33fc3ea", "DESKTOP-1ACAO6S")
	defer stop()
	info := findMainFast("http://127.0.0.7:" + itoa(port))
	if info == nil || info.URL != newURL || info.Name != "name" {
		t.Fatalf("want %s by its name, got %+v", newURL, info)
	}
}

// Off: ADAL_FIND_MAIN_FAST=0 — nothing searched here (the old, slower search as before).
func TestFindFastOff(t *testing.T) {
	fastWorld(t, nil, nil)
	t.Setenv("ADAL_FIND_MAIN_FAST", "0")
	hostServer = "http://127.0.0.7:1"
	for i := 0; i < 5; i++ {
		if healStep() {
			t.Fatal("off: must do nothing")
		}
	}
	if heal.fails != 0 {
		t.Fatal("off: nothing counted")
	}
}
