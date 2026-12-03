package main

import (
	"bytes"
	"encoding/json"
	"testing"
)

func masked(p []byte, key [4]byte) []byte {
	f := []byte{0x81}
	if len(p) < 126 {
		f = append(f, 0x80|byte(len(p)))
	} else {
		f = append(f, 0x80|126, byte(len(p)>>8), byte(len(p)))
	}
	f = append(f, key[:]...)
	for i, c := range p {
		f = append(f, c^key[i%4])
	}
	return f
}

// The main PC's 1920×878 override on Yusra's window becomes a clear; other messages pass as they are.
func TestNoSizeFromAnotherPC(t *testing.T) {
	set := []byte(`{"id":7,"method":"Emulation.setDeviceMetricsOverride","params":{"width":1920,"height":878,"deviceScaleFactor":1,"mobile":false},"sessionId":"S"}`)
	other := []byte(`{"id":8,"method":"Runtime.evaluate","params":{"expression":"1"},"sessionId":"S"}`)
	var in bytes.Buffer
	in.Write(masked(set, [4]byte{1, 2, 3, 4}))
	in.Write(masked(other, [4]byte{9, 8, 7, 6}))
	var out bytes.Buffer
	copyNoSize(&out, &in)
	b := out.Bytes()
	// Frame 1: masked with a zero key → the payload as it is.
	n, at := int(b[1]&0x7f), 2
	if n == 126 {
		n, at = int(b[2])<<8|int(b[3]), 4
	}
	at += 4
	var m map[string]any
	if err := json.Unmarshal(b[at:at+n], &m); err != nil {
		t.Fatal(err)
	}
	if m["method"] != "Emulation.clearDeviceMetricsOverride" || m["id"].(float64) != 7 || m["sessionId"] != "S" {
		t.Fatalf("got %v", m)
	}
	// Frame 2: unchanged bytes.
	if !bytes.Equal(b[at+n:], masked(other, [4]byte{9, 8, 7, 6})) {
		t.Fatal("other message changed")
	}
}
