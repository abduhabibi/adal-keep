package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestResetSiteZoom(t *testing.T) {
	d := t.TempDir()
	os.MkdirAll(filepath.Join(d, "Default"), 0o755)
	f := filepath.Join(d, "Default", "Preferences")
	os.WriteFile(f, []byte(`{"partition":{"per_host_zoom_levels":{"x":{"tawtheeq.musaned.com.sa":{"zoom_level":-2.2}}}},"keep":1}`), 0o644)
	if !resetSiteZoom(d) {
		t.Fatal("not reset")
	}
	b, _ := os.ReadFile(f)
	if strings.Contains(string(b), "musaned") || !strings.Contains(string(b), `"keep":1`) {
		t.Fatalf("got %s", b)
	}
}
