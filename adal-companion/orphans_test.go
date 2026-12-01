package main

import (
	"reflect"
	"testing"
)

func TestOrphansOf(t *testing.T) {
	exe := `C:\AdalKeepCompanion\server\runtime\node.exe`
	list := []procInfo{
		{PID: 10336, Parent: 900, Exe: `C:\AdalKeepCompanion\adal-companion.exe`}, // this program
		{PID: 900, Parent: 4, Exe: `C:\Windows\explorer.exe`},
		{PID: 11384, Parent: 5204, Exe: `C:\AdalKeepCompanion\server\runtime\node.exe`}, // the old copy: its parent gone
		{PID: 8480, Parent: 10336, Exe: `C:\AdalKeepCompanion\server\runtime\node.exe`}, // the copy this program runs
		{PID: 7000, Parent: 1, Exe: `C:\Program Files\nodejs\node.exe`},                 // a person's Node
		{PID: 7100, Parent: 6000, Exe: `c:\adalkeepcompanion\SERVER\runtime\node.exe`},  // another old one (other case)
	}
	if got := orphansOf(list, exe, 0); !reflect.DeepEqual(got, []int{11384, 7100}) {
		t.Fatalf("got %v", got)
	}
	if got := orphansOf(list, exe, 11384); !reflect.DeepEqual(got, []int{7100}) {
		t.Fatalf("keep: got %v", got)
	}
}
