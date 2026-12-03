// zoom.go — the robot browser's sites at 100 % at its start: a site zoomed once (Ctrl −) stays so in the profile, and a
// Musaned page at 67 % read 1920×878 in Yusra's 1280×585 window (2026-12-03). Only before the browser starts (it writes
// its Preferences while open). Off: ADAL_FREE_VIEWPORT=0.
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
)

func resetSiteZoom(profile string) bool {
	if os.Getenv("ADAL_FREE_VIEWPORT") == "0" {
		return false
	}
	f := filepath.Join(profile, "Default", "Preferences")
	b, err := os.ReadFile(f)
	if err != nil {
		return false
	}
	var p map[string]any
	if json.Unmarshal(b, &p) != nil {
		return false
	}
	part, _ := p["partition"].(map[string]any)
	if part == nil || part["per_host_zoom_levels"] == nil {
		return false
	}
	delete(part, "per_host_zoom_levels")
	out, err := json.Marshal(p)
	if err != nil {
		return false
	}
	return os.WriteFile(f, out, 0o644) == nil
}
