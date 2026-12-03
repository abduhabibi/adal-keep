package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// tarGz: an app archive as publish-update makes it (the paths of app_files).
func tarGz(t *testing.T, files map[string]string) []byte {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for rel, c := range files {
		tw.WriteHeader(&tar.Header{Name: rel, Mode: 0o644, Size: int64(len(c)), Typeflag: tar.TypeReg})
		tw.Write([]byte(c))
	}
	tw.Close()
	gz.Close()
	return buf.Bytes()
}

// The main PC gives no file (off, away, not updated): the server here comes from the release's own archive that
// Supabase gave, every file checked against Adal's signed manifest; data, uploads and .env untouched.
func TestServerFromTheArchiveSupabaseGave(t *testing.T) {
	f, pub, priv := lanOffice(t)
	files := serverFiles("from supabase")
	archive := tarGz(t, files)
	f.run(t, priv, strings.Repeat("3", 40), "2026-12-03T10:00:00Z", files, map[string]any{"sha256": sum(archive)})
	f.files = map[string][]byte{} // the main PC hands nothing over
	u, s := lanCompanion(t, pub)
	standby = s
	os.MkdirAll(u.files(), 0o755)
	os.WriteFile(filepath.Join(u.files(), sum(archive)), archive, 0o644) // (selfupdate.go fetched it from Supabase)
	if err := u.fromLan(); err != nil {
		t.Fatal(err)
	}
	sameAs(t, u, files)
	for _, p := range f.asked {
		if strings.Contains(p, "/lan/file/") {
			t.Fatalf("asked the main PC for %s", p)
		}
	}
	if _, err := os.Stat(filepath.Join(u.root, "server.next", "app-"+strings.Repeat("3", 12))); err == nil {
		t.Fatal("the unpacked archive stayed")
	}
}

// A file in the archive that is not what the signed manifest says is never used; off: from the main PC only.
func TestArchiveFileMustMatchTheManifest(t *testing.T) {
	f, pub, priv := lanOffice(t)
	files := serverFiles("signed")
	bad := map[string]string{}
	for k, v := range files {
		bad[k] = v
	}
	bad["adal-keep-backend/src/a.js"] = "export const a = 'not what Adal signed'"
	archive := tarGz(t, bad)
	f.run(t, priv, strings.Repeat("4", 40), "2026-12-03T11:00:00Z", files, map[string]any{"sha256": sum(archive)})
	delete(f.files, sum([]byte(files["adal-keep-backend/src/a.js"]))) // nor does the main PC have it
	u, s := lanCompanion(t, pub)
	standby = s
	os.MkdirAll(u.files(), 0o755)
	os.WriteFile(filepath.Join(u.files(), sum(archive)), archive, 0o644)
	if err := u.fromLan(); err == nil {
		t.Fatal("a file not as signed was put in place")
	}
	if at(u, "server/backend/src/a.js") == bad["adal-keep-backend/src/a.js"] {
		t.Fatal("the unsigned file is in place")
	}
	t.Setenv("ADAL_SERVER_FROM_CLOUD", "0")
	if serverFromCloudOn() {
		t.Fatal("off switch")
	}
}
