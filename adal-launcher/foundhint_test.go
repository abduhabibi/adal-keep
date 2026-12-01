package main

import (
	"strings"
	"testing"
)

// A typed number none answers: the PCs found by name and address, never a number (2026-12-01).
func TestFoundHintNamesNoNumbers(t *testing.T) {
	h := foundHint([]map[string]string{{"url": "http://192.168.1.12:4000", "name": "Adal Nuzla", "pc": "DESKTOP-1ACAO6S", "number": "47040"}, {"url": "http://192.168.1.4:4000", "name": "Adal Nuzla"}})
	if !strings.Contains(h, "DESKTOP-1ACAO6S (192.168.1.12)") || !strings.Contains(h, "Adal Nuzla (192.168.1.4)") {
		t.Fatalf("names and addresses: %q", h)
	}
	if strings.Contains(h, "47040") {
		t.Fatalf("a number in the hint: %q", h)
	}
	if !strings.Contains(foundHint(nil), "No Adal Keep PC answers") {
		t.Fatal("none found: said")
	}
	t.Setenv("ADAL_NUMBER_HINTS", "0")
	if foundHint(nil) != "" {
		t.Fatal("off")
	}
}
