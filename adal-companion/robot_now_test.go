package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The main PC asks how this PC is just before a run; nobody without the token.
func TestRobotNow(t *testing.T) {
	root := t.TempDir()
	mux := http.NewServeMux()
	addRobotRoutes(mux, root)
	r := httptest.NewRequest(http.MethodGet, "/robot/now", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, r)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("without the token: %d", rec.Code)
	}
	r.Header.Set("x-adal-robot", robotToken)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, r)
	var now map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &now); err != nil || rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if now["cores"].(float64) < 1 || now["updating"] != false {
		t.Fatalf("%v", now)
	}
}

// Another PC's work shows nothing here, and each browser keeps a profile of the robots' own.
func TestRobotBrowserOutOfSight(t *testing.T) {
	quiet := strings.Join(robotArgs("p", true), " ")
	if !strings.Contains(quiet, "--headless=new") || strings.Contains(quiet, "--start-") {
		t.Fatal(quiet)
	}
	if strings.Contains(strings.Join(robotArgs("p", false), " "), "--headless") {
		t.Fatal("a person's own browser is on the screen")
	}
	root := t.TempDir()
	own := filepath.Join(root, "browser", "chrome.exe")
	if robotProfile(root, own) != filepath.Join(root, "robot-profile") {
		t.Fatal("Adal Browser's profile")
	}
	if robotProfile(root, filepath.Join(root, "x", "chrome.exe")) == robotProfile(root, own) || robotProfile(root, "msedge.exe") == robotProfile(root, "brave.exe") {
		t.Fatal("one profile each")
	}
	os.MkdirAll(filepath.Dir(own), 0o755)
	os.WriteFile(own, nil, 0o755)
	if robotBrowserExe(root) != own {
		t.Fatal("Adal Browser first")
	}
}

// Windows (2026-12-01, DESKTOP-10RD4GN): the robot browser is a window on the screen — never headless, never off it —
// even when asked quietly; ADAL_ROBOT_WINDOW_VISIBLE=0: headless for another PC's work, as before.
func TestRobotBrowserVisibleWindow(t *testing.T) {
	old := robotGOOS
	robotGOOS = "windows"
	defer func() { robotGOOS = old }()
	t.Setenv("ADAL_ROBOT_WINDOW_VISIBLE", "")
	for _, quiet := range []bool{true, false} {
		a := strings.Join(robotArgs("p", quiet), " ")
		if strings.Contains(a, "--headless") || strings.Contains(a, "-32000") || !strings.Contains(a, "--window-position=40,20") {
			t.Fatalf("quiet=%v: %s", quiet, a)
		}
	}
	t.Setenv("ADAL_ROBOT_WINDOW_VISIBLE", "0")
	if !strings.Contains(strings.Join(robotArgs("p", true), " "), "--headless=new") {
		t.Fatal("off: headless as before")
	}
}

func TestRobotWindowFitsTheScreen(t *testing.T) {
	old := robotGOOS
	t.Cleanup(func() { robotGOOS = old })
	robotGOOS = "windows"
	a := strings.Join(robotArgs("p", false), " ")
	if !strings.Contains(a, "--start-maximized") || strings.Contains(a, "1366,860") {
		t.Fatalf("not fitted to the screen: %s", a)
	}
	t.Setenv("ADAL_FIT_SCREEN", "0")
	if a := strings.Join(robotArgs("p", false), " "); !strings.Contains(a, "1366,860") || strings.Contains(a, "--start-maximized") {
		t.Fatalf("off: the fixed size as before: %s", a)
	}
}
