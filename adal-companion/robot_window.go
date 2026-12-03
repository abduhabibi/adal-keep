// robot_window.go — the robot browser is ONE open window on this PC's screen, whoever drives it (the owner, 2026-12-02:
// "just open window … 1 window with 5 tabs in it"). DESKTOP-10RD4GN after b718ae7: the main PC was on, so Adal Robots
// here never connected, and the robot browser adal-companion had started before the update stayed headless.
//
// So adal-companion looks itself: at start and every minute, when the visible window is on (Windows) —
//   - headless and no run has a tab in it (no window.name adal-run-N, Adal Robots here runs nothing): closed cleanly
//     (Browser.close; its profile and sign-ins kept) and started again as the one normal window;
//   - a window out of sight (an old --window-position=-32000,…): put on the screen, normal; nothing closed.
//
// Off: ADAL_ROBOT_WINDOW_VISIBLE=0 (all of it) / ADAL_COMPANION_WINDOW_CHECK=0 (this check only).
package main

import (
	"bufio"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

func windowCheckOn() bool {
	return robotWindowVisible() && os.Getenv("ADAL_COMPANION_WINDOW_CHECK") != "0"
}

// cdpConn: a plain DevTools connection (a WebSocket on 127.0.0.1, small JSON messages).
type cdpConn struct {
	c  net.Conn
	r  *bufio.Reader
	id int
}

func cdpDial(wsURL string) (*cdpConn, error) {
	u, err := url.Parse(wsURL)
	if err != nil {
		return nil, err
	}
	c, err := net.DialTimeout("tcp", u.Host, 3*time.Second)
	if err != nil {
		return nil, err
	}
	k := make([]byte, 16)
	rand.Read(k)
	fmt.Fprintf(c, "GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n",
		u.RequestURI(), u.Host, base64.StdEncoding.EncodeToString(k))
	r := bufio.NewReader(c)
	c.SetDeadline(time.Now().Add(5 * time.Second))
	resp, err := http.ReadResponse(r, nil)
	if err != nil || resp.StatusCode != http.StatusSwitchingProtocols {
		c.Close()
		return nil, fmt.Errorf("no DevTools connection (%v)", err)
	}
	return &cdpConn{c: c, r: r}, nil
}

func (d *cdpConn) Close() { d.c.Close() }

func (d *cdpConn) writeText(b []byte) error {
	h := []byte{0x81}
	switch n := len(b); {
	case n < 126:
		h = append(h, 0x80|byte(n))
	case n < 1<<16:
		h = append(h, 0x80|126, byte(n>>8), byte(n))
	default:
		h = append(h, 0x80|127)
		h = binary.BigEndian.AppendUint64(h, uint64(n))
	}
	m := make([]byte, 4)
	rand.Read(m)
	h = append(h, m...)
	p := make([]byte, len(b))
	for i := range b {
		p[i] = b[i] ^ m[i%4]
	}
	_, err := d.c.Write(append(h, p...))
	return err
}

func (d *cdpConn) readMsg() ([]byte, error) {
	var msg []byte
	for {
		h := make([]byte, 2)
		if _, err := io.ReadFull(d.r, h); err != nil {
			return nil, err
		}
		n := uint64(h[1] & 0x7f)
		switch n {
		case 126:
			b := make([]byte, 2)
			if _, err := io.ReadFull(d.r, b); err != nil {
				return nil, err
			}
			n = uint64(binary.BigEndian.Uint16(b))
		case 127:
			b := make([]byte, 8)
			if _, err := io.ReadFull(d.r, b); err != nil {
				return nil, err
			}
			n = binary.BigEndian.Uint64(b)
		}
		if n > 64<<20 {
			return nil, fmt.Errorf("message too big")
		}
		p := make([]byte, n)
		if _, err := io.ReadFull(d.r, p); err != nil {
			return nil, err
		}
		op := h[0] & 0x0f
		if op == 8 {
			return nil, io.EOF
		}
		if op == 9 || op == 10 {
			continue
		}
		msg = append(msg, p...)
		if h[0]&0x80 != 0 {
			return msg, nil
		}
	}
}

// call: one DevTools command, its answer (events in between are passed over).
func (d *cdpConn) call(method string, params map[string]any, session string) (map[string]any, error) {
	d.id++
	m := map[string]any{"id": d.id, "method": method, "params": params}
	if params == nil {
		m["params"] = map[string]any{}
	}
	if session != "" {
		m["sessionId"] = session
	}
	b, _ := json.Marshal(m)
	d.c.SetDeadline(time.Now().Add(5 * time.Second))
	if err := d.writeText(b); err != nil {
		return nil, err
	}
	for {
		raw, err := d.readMsg()
		if err != nil {
			return nil, err
		}
		var a struct {
			ID     int            `json:"id"`
			Result map[string]any `json:"result"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(raw, &a) != nil || a.ID != d.id {
			continue
		}
		if a.Error != nil {
			return nil, fmt.Errorf("%s: %s", method, a.Error.Message)
		}
		return a.Result, nil
	}
}

var runTabName = regexp.MustCompile(`^adal-run-\d+$`)

// pageTargets: the browser's tabs (target ids).
func pageTargets(d *cdpConn) []string {
	res, err := d.call("Target.getTargets", nil, "")
	if err != nil {
		return nil
	}
	var ids []string
	infos, _ := res["targetInfos"].([]any)
	for _, x := range infos {
		t, _ := x.(map[string]any)
		if t["type"] == "page" {
			if id, ok := t["targetId"].(string); ok {
				ids = append(ids, id)
			}
		}
	}
	return ids
}

// runInBrowser: a run has a tab in it (its tab is named adal-run-N), or a tab could not be read (then: kept, as a run).
func runInBrowser(d *cdpConn, ids []string) bool {
	for _, id := range ids {
		a, err := d.call("Target.attachToTarget", map[string]any{"targetId": id, "flatten": true}, "")
		if err != nil {
			return true
		}
		s, _ := a["sessionId"].(string)
		v, err := d.call("Runtime.evaluate", map[string]any{"expression": "window.name", "returnByValue": true}, s)
		d.call("Target.detachFromTarget", map[string]any{"sessionId": s}, "")
		if err != nil {
			return true
		}
		r, _ := v["result"].(map[string]any)
		if n, _ := r["value"].(string); runTabName.MatchString(n) {
			return true
		}
	}
	return false
}

// robotsRunHere: Adal Robots on this PC runs something now (its /health "running"); not reachable → 0.
var robotsHealthURL = "http://127.0.0.1:4010/health"

// robotsUp: this PC's Adal Robots answers (its /health), whatever it runs.
func robotsUp() bool {
	c := &http.Client{Timeout: 2 * time.Second}
	resp, err := c.Get(robotsHealthURL)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var h struct {
		Ok bool `json:"ok"`
	}
	json.NewDecoder(resp.Body).Decode(&h)
	return h.Ok
}

func robotsRunHere() bool {
	c := &http.Client{Timeout: 2 * time.Second}
	resp, err := c.Get(robotsHealthURL)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var h struct {
		Running float64 `json:"running"`
	}
	json.NewDecoder(resp.Body).Decode(&h)
	return h.Running > 0
}

// offScreen: a window placed out of sight (Windows' -32000).
func offScreen(b map[string]any) bool {
	l, _ := b["left"].(float64)
	t, _ := b["top"].(float64)
	return l <= -10000 || t <= -10000
}

// checkRobotWindow: the one check (see the top). Returns what it did ("" — nothing).
func checkRobotWindow(root string) string {
	if !windowCheckOn() {
		return ""
	}
	v, err := robotVersion()
	if err != nil {
		return "" // closed: it opens as the window when asked
	}
	ws, _ := v["webSocketDebuggerUrl"].(string)
	d, err := cdpDial(ws)
	if err != nil {
		return ""
	}
	defer d.Close()
	ids := pageTargets(d)
	if ua, _ := v["User-Agent"].(string); strings.Contains(ua, "HeadlessChrome") {
		if robotsRunHere() || runInBrowser(d, ids) {
			return "" // a run works in it: kept until it ends (looked at again in a minute)
		}
		robotMu.Lock()
		closingByUs(root) // (our own close: not the person's — closed.go)
		d.call("Browser.close", nil, "")
		gone := false
		for i := 0; i < 40 && !gone; i++ { // its profile let go
			time.Sleep(250 * time.Millisecond)
			_, e := robotVersion()
			gone = e != nil
		}
		robotMu.Unlock()
		if !gone {
			log.Printf("🤖 the robot browser runs without a window and did not close — looked at again in a minute")
			return ""
		}
		time.Sleep(1500 * time.Millisecond)
		log.Printf("🤖 the robot browser ran without a window (no run in it) — closed, started again as the one window (its sign-ins kept)")
		if _, err := ensureRobotBrowser(root, false); err != nil {
			log.Printf("🤖 the window did not start: %v", err)
			return "headless, closed"
		}
		return "headless, restarted as the window"
	}
	moved := 0
	seen := map[float64]bool{}
	for _, id := range ids {
		w, err := d.call("Browser.getWindowForTarget", map[string]any{"targetId": id}, "")
		if err != nil {
			continue
		}
		wid, _ := w["windowId"].(float64)
		b, _ := w["bounds"].(map[string]any)
		if seen[wid] || !offScreen(b) {
			continue
		}
		seen[wid] = true
		d.call("Browser.setWindowBounds", map[string]any{"windowId": wid, "bounds": map[string]any{"windowState": "normal"}}, "")
		ww, wh := 1366, 860
		if os.Getenv("ADAL_FIT_SCREEN") != "0" {
			ww, wh = 1024, 640
		}
		if _, err := d.call("Browser.setWindowBounds", map[string]any{"windowId": wid, "bounds": map[string]any{"left": 40, "top": 20, "width": ww, "height": wh}}, ""); err == nil {
			moved++
			if os.Getenv("ADAL_FIT_SCREEN") != "0" { // the screen's work area (the bottom of a page never under the taskbar)
				d.call("Browser.setWindowBounds", map[string]any{"windowId": wid, "bounds": map[string]any{"windowState": "maximized"}}, "")
			}
		}
	}
	if moved > 0 {
		log.Printf("🤖 the window is open on this PC's screen — %d window(s) brought from out of sight", moved)
		return "moved on screen"
	}
	return ""
}

// watchRobotWindow: at start, then every minute.
func watchRobotWindow(root string) {
	if !windowCheckOn() {
		return
	}
	go func() {
		time.Sleep(5 * time.Second)
		for {
			checkRobotWindow(root)
			time.Sleep(time.Minute)
		}
	}()
}
