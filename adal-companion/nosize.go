// nosize.go — no other PC sets a size on this PC's robot window (2026-12-03, Yusra's PC at 150 %: the Musaned tab read
// devicePixelRatio 1 and 1920×878 in her 1280×585 window — an override held by a connection that came over /robot/ws —
// and the pre-check's CONTINUE was below her screen). What comes in over /robot/ws is read frame by frame: an
// Emulation/Page.setDeviceMetricsOverride becomes Emulation.clearDeviceMetricsOverride (same id: the caller gets its
// answer). Everything else passes as it is. This PC's own robots connect directly, not through here.
// Off: ADAL_ROBOT_NO_RESIZE=0 (only while the robot window is visible).
package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"io"
	"os"
)

func noResizeOn() bool { return robotWindowVisible() && os.Getenv("ADAL_ROBOT_NO_RESIZE") != "0" }

var sizeMethods = map[string]bool{"Emulation.setDeviceMetricsOverride": true, "Page.setDeviceMetricsOverride": true}

// noSizeMessage: the CDP message with a size override turned into a clear (nil: not one).
func noSizeMessage(p []byte) []byte {
	if !bytes.Contains(p, []byte("etDeviceMetricsOverride")) {
		return nil
	}
	var m map[string]any
	if json.Unmarshal(p, &m) != nil {
		return nil
	}
	if meth, _ := m["method"].(string); !sizeMethods[meth] {
		return nil
	}
	m["method"] = "Emulation.clearDeviceMetricsOverride"
	m["params"] = map[string]any{}
	out, err := json.Marshal(m)
	if err != nil {
		return nil
	}
	return out
}

// copyNoSize: client → browser WebSocket frames, size overrides turned into clears.
func copyNoSize(dst io.Writer, src io.Reader) error {
	for {
		h := make([]byte, 2)
		if _, err := io.ReadFull(src, h); err != nil {
			return err
		}
		raw := append([]byte{}, h...)
		n := uint64(h[1] & 0x7f)
		switch n {
		case 126:
			b := make([]byte, 2)
			if _, err := io.ReadFull(src, b); err != nil {
				return err
			}
			raw = append(raw, b...)
			n = uint64(binary.BigEndian.Uint16(b))
		case 127:
			b := make([]byte, 8)
			if _, err := io.ReadFull(src, b); err != nil {
				return err
			}
			raw = append(raw, b...)
			n = binary.BigEndian.Uint64(b)
		}
		var key []byte
		if h[1]&0x80 != 0 {
			key = make([]byte, 4)
			if _, err := io.ReadFull(src, key); err != nil {
				return err
			}
			raw = append(raw, key...)
		}
		if n > 256<<20 {
			return io.ErrUnexpectedEOF
		}
		p := make([]byte, n)
		if _, err := io.ReadFull(src, p); err != nil {
			return err
		}
		// One whole text frame: looked at.
		if h[0] == 0x81 && n < 1<<20 {
			plain := append([]byte{}, p...)
			for i := range plain {
				if key != nil {
					plain[i] ^= key[i%4]
				}
			}
			if out := noSizeMessage(plain); out != nil {
				if _, err := dst.Write(wsFrame(out, key != nil)); err != nil {
					return err
				}
				continue
			}
		}
		if _, err := dst.Write(append(raw, p...)); err != nil {
			return err
		}
	}
}

// wsFrame: one text frame (masked with a zero key when the client's were masked: the payload as it is).
func wsFrame(p []byte, masked bool) []byte {
	h := []byte{0x81}
	m := byte(0)
	if masked {
		m = 0x80
	}
	switch n := len(p); {
	case n < 126:
		h = append(h, m|byte(n))
	case n < 1<<16:
		h = append(h, m|126, byte(n>>8), byte(n))
	default:
		h = append(h, m|127)
		h = binary.BigEndian.AppendUint64(h, uint64(n))
	}
	if masked {
		h = append(h, 0, 0, 0, 0)
	}
	return append(h, p...)
}
