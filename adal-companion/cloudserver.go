// cloudserver.go — the server kept here (this PC's own copy) follows a new release straight from Supabase too, not
// only through the main PC (2026-12-03, the owner: updates "with no dependence on DESKTOP-1ACAO6S's slow Wi-Fi stick or
// on the same Wi-Fi"). Until now its files came only from the main PC over the office network (lanupdate.go): with
// that PC off, away or not updated yet, this PC's own copy kept the old server.
//
//   - The release's app archive is already here: selfupdate.go fetches it from Supabase (signed manifest, resumable
//     pieces) with this PC's programs. Its files are taken out of it once (server.next/app-<sha>) and each one is
//     used only when its SHA-256 is the one Adal's signed manifest names (app_files) — exactly as from the main PC.
//   - Files are taken from the archive first, then the main PC (patch or file), as before.
//   - After an update from Supabase, the server here follows at once (followServer: only forward, not while a run
//     works, never while this PC stands in; a server that does not answer goes back to the files before).
//
// Off: ADAL_SERVER_FROM_CLOUD=0 (only from the main PC, as before).
package main

import (
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

func serverFromCloudOn() bool { return os.Getenv("ADAL_SERVER_FROM_CLOUD") != "0" }

var (
	archiveMu     sync.Mutex
	archiveSHA    string
	archiveByHash map[string]string // file SHA-256 → its path in the unpacked archive
)

// useArchive: the files of release m's app archive (when it is here), by their SHA-256, for stageServer.
func (u *updater) useArchive(m *releaseManifest) {
	archiveMu.Lock()
	defer archiveMu.Unlock()
	if !serverFromCloudOn() || m == nil || archiveSHA == m.SHA {
		return
	}
	archiveSHA, archiveByHash = "", nil
	p, ok := appPiece(m)
	if !ok {
		return
	}
	src := u.pieceHere(p)
	if src == "" {
		return
	}
	dir := filepath.Join(u.root, "server.next", "app-"+shortSHA(m.SHA))
	if _, err := os.Stat(filepath.Join(dir, ".whole")); err != nil {
		os.RemoveAll(dir)
		if err := untarGz(src, dir); err != nil {
			log.Printf("update: the release's archive could not be opened (%v): the server's files from the main PC only", err)
			return
		}
		os.WriteFile(filepath.Join(dir, ".whole"), nil, 0o644)
	}
	by := map[string]string{}
	filepath.Walk(dir, func(f string, fi os.FileInfo, err error) error {
		if err == nil && !fi.IsDir() && !strings.HasSuffix(f, ".whole") {
			by[fileSHA(f)] = f
		}
		return nil
	})
	archiveSHA, archiveByHash = m.SHA, by
}

// fromArchive: the file with this SHA-256 from the unpacked archive into dest (checked by the caller too).
func fromArchive(sha, dest string) bool {
	archiveMu.Lock()
	from := archiveByHash[sha]
	archiveMu.Unlock()
	if from == "" {
		return false
	}
	os.MkdirAll(filepath.Dir(dest), 0o755)
	return copyFile(from, dest) == nil && fileSHA(dest) == sha
}

// doneWithArchive: the unpacked archive goes (the release is in place, or another one came).
func doneWithArchive(root string) {
	archiveMu.Lock()
	defer archiveMu.Unlock()
	if archiveSHA != "" {
		os.RemoveAll(filepath.Join(root, "server.next", "app-"+shortSHA(archiveSHA)))
	}
	archiveSHA, archiveByHash = "", nil
}

func shortSHA(s string) string {
	if len(s) > 12 {
		return s[:12]
	}
	return s
}
