package main

import (
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"
)

var (
	hostServer = os.Getenv("ADAL_HOST_URL")
	clientName = os.Getenv("ADAL_CLIENT_NAME")
	watchDirs  []string
	httpClient = &http.Client{Timeout: 30 * time.Second}
)

func main() {
	defer reportPanic()
	log.SetFlags(log.LstdFlags)
	log.Printf("🚀 Adal Companion v3.0 — LAN auto-discovery + tray ingest")

	// This PC's permanent id (made once, here: an update is enough), and the
	// office's PCs heard by theirs (presence.go).
	if exe, err := os.Executable(); err == nil {
		startPresence(filepath.Dir(exe))
		initRobotToken(filepath.Dir(exe)) // the robots' key, the same across starts (robot_token.go)
	}

	// Company name first (used in every log line and in the client id).
	if host := hostServer; host != "" {
		log.Printf("🌐 Server from ADAL_HOST_URL: %s", host)
	} else {
		hostServer = resolveHostURL()
	}
	if clientName == "" {
		h, _ := os.Hostname()
		clientName = h
	}

	log.Printf("   Server: %s", hostServer)
	log.Printf("   Client: %s", clientName)
	log.Printf("   Upload: /api/companion/ingest (file tray)")

	// Confirm we reached the right machine, and retry discovery once if not.
	if hostServer != "" && !pingServer() && !signedOut() {
		log.Printf("⚠️ %s did not answer /api/companion/info", hostServer)
		if info := discoverServer(2500 * time.Millisecond); info != nil {
			hostServer = info.URL
			log.Printf("👉 Retrying via %s", hostServer)
			rememberHostURL(info.URL)
			pingServer()
		}
	}
	go keepFindingServer()
	go keepOldProgramsAway()

	// An employee PC (no server here): it updates itself from Supabase and the
	// office network, and helps the other PCs update (selfupdate.go).
	if exe, err := os.Executable(); err == nil && os.Getenv("ADAL_SELFUPDATE") != "0" {
		root := filepath.Dir(exe)
		if _, err := os.Stat(filepath.Join(root, "runtime", "node.exe")); err == nil && os.Getenv("ADAL_SELFUPDATE") != "1" {
			// (Said: on DESKTOP-10RD4GN nothing said why there was no own copy.)
			log.Printf("🗂 %s is here: this is a main PC's install, so no own copy, no copy in waiting and no self-update here", filepath.Join(root, "runtime", "node.exe"))
		}
		if _, err := os.Stat(filepath.Join(root, "runtime", "node.exe")); err != nil || os.Getenv("ADAL_SELFUPDATE") == "1" {
			// It runs whenever the PC is on (no window), and the office can reach it.
			ensureAutostart()
			go ensureFirewall()
			startSelfUpdate(root)
			// A locked copy of the agency's data, backed up from here when the main PC is off (replica.go).
			watchReplica()
			// A full Adal Keep in waiting: it stands in when the main PC is away (standby.go).
			startStandby(root)
			// Double C crops the screen here too: the watcher, sending to the main PC (clipwatch.go).
			startClipWatch(root)
		}
	}

	// Not paid for: stop and show the payment popup on this PC too.
	watchLock()
	// Files that could not be sent before wait in the outbox until delivered.
	watchOutbox()

	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		log.Fatalf("❌ Watcher error: %v", err)
	}
	defer watcher.Close()

	started := time.Now()
	watchFolders(watcher)
	announce(serverReachable(), serverDisplayName+" ("+hostServer+")", watchDirs)
	if len(watchDirs) == 0 {
		log.Printf("⚠️ No folder to watch yet: looking again every %s", sweepEvery)
	}

	// Sending happens apart from watching: a slow upload must not leave change
	// notices waiting, Windows drops them when too many pile up.
	found := make(chan string, 256)
	go func() {
		for p := range found {
			// A scanner writes a file in bursts; never upload it half-way.
			if !waitForStableFile(p, 20*time.Second) {
				log.Printf("⚠️ Still changing after 20s — uploading anyway: %s", filepath.Base(p))
			}
			log.Printf("📄 Detected: %s", filepath.Base(p))
			processAndUpload(p)
		}
	}()

	log.Println("✅ Companion running. Monitoring files...")
	processed := make(map[string]time.Time)
	sweep := time.NewTicker(sweepEvery)
	defer sweep.Stop()

	for {
		select {
		case event, ok := <-watcher.Events:
			if !ok {
				return
			}
			if event.Op&(fsnotify.Create|fsnotify.Write) == 0 || !isRelevant(event.Name) {
				continue
			}
			if last, exists := processed[event.Name]; exists && time.Since(last) < 5*time.Second {
				continue
			}
			// Only files that just arrived. Windows also reports files that were
			// already there when the antivirus or Explorer touches them.
			if at, ok := arrivedAt(event.Name); ok && time.Since(at) > 10*time.Minute {
				continue
			}
			processed[event.Name] = time.Now()
			found <- event.Name

		case <-sweep.C:
			watchFolders(watcher)
			for _, p := range missedFiles(watchDirs, started, processed) {
				log.Printf("🔎 Found in the folder sweep: %s", filepath.Base(p))
				processed[p] = time.Now()
				found <- p
			}

		case err, ok := <-watcher.Errors:
			if !ok {
				return
			}
			log.Printf("⚠️ Error: %v", err) // the next sweep finds what was lost
		}
	}
}

// processAndUpload hands the file to the server's /api/companion/ingest: it
// goes into the file tray (or straight onto a profile field) and the passport
// checks run again.
func processAndUpload(filePath string) {
	if serverLocked() {
		log.Printf("🔒 Not sent yet (%s is locked by Adal): %s", serverDisplayName, filepath.Base(filePath))
		queueForRetry(filePath, filepath.Base(filePath)) // sent once it is unlocked
		showPayPopup(popupOnFileGap)
		return
	}
	uploadToIngest(filePath, filepath.Base(filePath))
}

// wantsStatus: opened from the shortcut (--show), not at Windows login.
func wantsStatus() bool {
	for _, a := range os.Args[1:] {
		if a == "--show" {
			return true
		}
	}
	return false
}

// serverReachable: the Adal Keep server answers right now.
func serverReachable() bool {
	resp, err := httpClient.Get(strings.TrimRight(hostServer, "/") + "/api/health")
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.StatusCode < 500
}
