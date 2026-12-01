package main

import (
	"net"
	"os"
	"strings"
)

// foundHint: the Adal Keep PCs that answer on this network, by name and address, when a typed number matches none
// (2026-12-01, the owner: "offer suggestions"). Never their numbers: the number is what lets a computer in.
// Off: ADAL_NUMBER_HINTS=0.
func foundHint(pcs []map[string]string) string {
	if os.Getenv("ADAL_NUMBER_HINTS") == "0" {
		return ""
	}
	if len(pcs) == 0 {
		return " No Adal Keep PC answers on this network at all."
	}
	var names []string
	for _, p := range pcs {
		host := strings.TrimPrefix(strings.TrimPrefix(p["url"], "http://"), "https://")
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		n := p["pc"]
		if n == "" {
			n = p["name"]
		}
		names = append(names, n+" ("+host+")")
		if len(names) == 6 {
			break
		}
	}
	return " PCs found on this network: " + strings.Join(names, ", ") + ". The number is in Adal Keep → Settings on that PC."
}
