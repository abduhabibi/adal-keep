package main

import (
	"os"
	"strings"
	"testing"
)

// The short pages carry no examples and no "Main PC" / "Companion" words; the switch brings the old ones back.
func TestShortWords(t *testing.T) {
	for name, page := range map[string]string{"connect": connectPageShort, "logout": forgetPageShort} {
		body := page[strings.Index(page, "<body>"):]
		body = body[:strings.Index(body, "<script>")]
		for _, bad := range []string{"e.g.", "Main PC", "main PC", "Companion", "47040"} {
			if strings.Contains(body, bad) {
				t.Errorf("%s page still says %q", name, bad)
			}
		}
	}
	os.Setenv("ADAL_SHORT_WORDS", "0")
	defer os.Unsetenv("ADAL_SHORT_WORDS")
	if shortWordsOn() || words("a", "b") != "b" {
		t.Fatal("ADAL_SHORT_WORDS=0 should bring the old words back")
	}
	os.Unsetenv("ADAL_SHORT_WORDS")
	if !shortWordsOn() || words("a", "b") != "a" {
		t.Fatal("short words should be on by default")
	}
}
