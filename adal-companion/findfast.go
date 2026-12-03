package main

// findfast.go — the main PC's address changed: found again within seconds, not minutes.
//
// 2026-12-03, on the KKK Wi-Fi: DESKTOP-1ACAO6S moved from 192.168.1.7 to .10. DESKTOP-RPFQ8LN kept
// http://192.168.1.7:4000 for a long time (no updates, no main PC): the whole-network sweep waits up to
// 30 minutes between tries (steady.go), and an old address whose port opens was taken as "busy".
//
// Now, when the saved address does not answer twice in a row (or for 20 s), three searches start AT ONCE,
// side by side, and the first that finds OUR main PC wins:
//   - the UDP broadcast (discovery.go);
//   - its Windows computer name (DESKTOP-1ACAO6S: NetBIOS / LLMNR / DNS through the system's resolver);
//   - every address of this PC's /24 on the main PC's port, 64 at a time, asking /api/health.
// Ours = the same instance as the main PC had (/api/health "instance", learned while it answered); with none
// learned yet, the number check as before (acceptServer). The new address is used and saved at once and
// logged plainly ("found DESKTOP-1ACAO6S at 192.168.1.10"). Again every 15 s for 2 minutes, then every
// minute, while it is still not found. Off: ADAL_FIND_MAIN_FAST=0 (as before).

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

func findFastOn() bool { return os.Getenv("ADAL_FIND_MAIN_FAST") != "0" }

// Replaced in tests.
var (
	lookupHostFn = func(ctx context.Context, host string) ([]string, error) {
		return net.DefaultResolver.LookupHost(ctx, host)
	}
	broadcastFn = func() *serverInfo { return askByBroadcast(2500 * time.Millisecond) }
	nowFn       = time.Now
)

var fastClient = &http.Client{Timeout: 1500 * time.Millisecond, Transport: &http.Transport{
	Proxy: nil, DisableKeepAlives: true, DialContext: (&net.Dialer{Timeout: 700 * time.Millisecond}).DialContext,
}}

// healthAt: the instance and computer name of the Adal Keep at u ("" when none answers).
func healthAt(u string) (instance, host string) {
	resp, err := fastClient.Get(strings.TrimRight(u, "/") + "/api/health")
	if err != nil {
		return "", ""
	}
	defer resp.Body.Close()
	var h struct {
		Status   string `json:"status"`
		Instance string `json:"instance"`
		Host     string `json:"host"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&h) != nil || h.Status != "ok" {
		return "", ""
	}
	return h.Instance, h.Host
}

// learnInstance: the main PC answered at u — its instance and computer name kept (main-pc.json).
func learnInstance(u string) {
	inst, host := healthAt(u)
	if inst == "" {
		return
	}
	id := loadIdentity()
	if id.Instance == inst && (host == "" || id.Host == host) {
		return
	}
	id.Instance = inst
	if host != "" {
		id.Host = host
	}
	saveIdentity(id)
}

// quickAnswers: an Adal Keep answers at u within 3 s (pingServer waits up to 30 s on a dead address).
func quickAnswers(u string) bool {
	resp, err := (&http.Client{Timeout: 3 * time.Second, Transport: fastClient.Transport}).Get(strings.TrimRight(u, "/") + "/api/companion/info")
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.StatusCode == http.StatusOK && pingServer()
}

// isOurMain: the Adal Keep at u is our main PC.
func isOurMain(u string, id mainIdentity) bool {
	if id.Instance != "" {
		inst, _ := healthAt(u)
		return inst == id.Instance
	}
	return answersAdalKeep(u) && acceptServer(u)
}

// findMainFast: the three searches side by side; the first that finds our main PC (nil: none, in ~8 s).
func findMainFast(old string) *serverInfo {
	id := loadIdentity()
	_, port := hostPort(old)
	if port == 0 {
		port = 4000
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	found := make(chan *serverInfo, 3)
	var wg sync.WaitGroup
	try := func(u, how string) bool {
		u = strings.TrimRight(u, "/")
		if u == "" || u == strings.TrimRight(old, "/") || ctx.Err() != nil || !isOurMain(u, id) {
			return false
		}
		info := infoFromURL(u)
		info.Name = how
		select {
		case found <- info:
		default:
		}
		cancel()
		return true
	}
	run := func(f func()) { wg.Add(1); go func() { defer wg.Done(); f() }() }
	// 0. Where it said it is (its id, presence.go) and its network card (mainid.go): no waiting at all.
	run(func() {
		if u := mainFromPresence(); u != "" && try(u, "id") {
			return
		}
		if u := findByMAC(); u != "" {
			try(u, "network card")
		}
	})
	// 1. The broadcast.
	run(func() {
		if info := broadcastFn(); info != nil {
			try(info.URL, "broadcast")
		}
	})
	// 2. Its computer name.
	if id.Host != "" {
		run(func() {
			ips, _ := lookupHostFn(ctx, id.Host)
			for _, ip := range ips {
				if p := net.ParseIP(ip); p != nil && p.To4() != nil && try("http://"+net.JoinHostPort(ip, itoa(port)), "name") {
					return
				}
			}
		})
	}
	// 3. Every address of this network on its port.
	run(func() {
		jobs := make(chan string)
		var sw sync.WaitGroup
		for w := 0; w < 64; w++ {
			sw.Add(1)
			go func() {
				defer sw.Done()
				for ip := range jobs {
					addr := net.JoinHostPort(ip, itoa(port))
					c, err := (&net.Dialer{Timeout: 700 * time.Millisecond}).DialContext(ctx, "tcp", addr)
					if err != nil {
						continue
					}
					c.Close()
					try("http://"+addr, "network")
				}
			}()
		}
	feed:
		for _, t := range scanTargetsFn() {
			select {
			case jobs <- t:
			case <-ctx.Done():
				break feed
			}
		}
		close(jobs)
		sw.Wait()
	})
	go func() { wg.Wait(); close(found) }()
	info := <-found
	return info
}

// The state of the saved address: failures in a row, since when, when it was last searched.
var heal = struct {
	fails      int
	deadSince  time.Time
	lastSearch time.Time
}{}

// healStep: one look (keepFindingServer, every 5 s). Returns true when it moved to the main PC's new address.
func healStep() bool {
	if !findFastOn() || hostServer == "" || standbyActing() {
		return false
	}
	now := nowFn()
	if quickAnswers(hostServer) {
		heal.fails, heal.deadSince = 0, time.Time{}
		learnInstance(hostServer)
		return false
	}
	heal.fails++
	if heal.deadSince.IsZero() {
		heal.deadSince = now
	}
	if heal.fails < 2 && now.Sub(heal.deadSince) < 20*time.Second {
		return false
	}
	gap := 15 * time.Second
	if now.Sub(heal.deadSince) > 2*time.Minute {
		gap = time.Minute
	}
	if !heal.lastSearch.IsZero() && now.Sub(heal.lastSearch) < gap {
		return false
	}
	heal.lastSearch = now
	old := strings.TrimRight(hostServer, "/")
	info := findMainFast(old)
	if info == nil {
		log.Printf("🔍 The main PC does not answer at %s and was not found on the network yet — looking again soon", old)
		return false
	}
	name := loadIdentity().Host
	if name == "" {
		name = "the main PC"
	}
	log.Printf("✅ found %s at %s (was %s; by its %s)", name, info.IP, old, info.Name)
	hostServer = info.URL
	os.Setenv("ADAL_HOST_URL", info.URL)
	if p := pinnedHostURL(); p != "" && p != info.URL && !strings.HasPrefix(readConfHeader(), autoConfHeader) {
		forgetTypedHostURL()
	}
	rememberHostURL(info.URL)
	heal.fails, heal.deadSince, heal.lastSearch = 0, time.Time{}, time.Time{}
	sweepFound()
	pingServer()
	return true
}
