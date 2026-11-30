package main

import "testing"

func TestNpmNote(t *testing.T) {
	for p, want := range map[string]bool{
		`C:\AdalKeepCompanion\server\backend\node_modules\.package-lock.json`: true,
		`C:\AdalKeepCompanion\server\backend\node_modules\knex\package.json`:  false,
		`C:\AdalKeepCompanion\server\backend\node_modules\.bin\knex`:           false,
		`C:\AdalKeepCompanion\server\backend\src\main.js`:                      false,
	} {
		if got := npmNote(p); got != want {
			t.Errorf("%s: %v, want %v", p, got, want)
		}
	}
}
