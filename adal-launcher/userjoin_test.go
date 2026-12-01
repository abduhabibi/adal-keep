package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A pretend agency PC: /api/login as routes/userLogin.js answers it.
func fakePC(t *testing.T, user, pass string) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/login/check" {
			var in map[string]string
			json.NewDecoder(r.Body).Decode(&in)
			json.NewEncoder(w).Encode(map[string]bool{"ok": in["token"] == "tok.mac" && user == "hana"})
			return
		}
		if r.URL.Path != "/api/login" || r.Method != http.MethodPost {
			http.NotFound(w, r)
			return
		}
		var in map[string]string
		json.NewDecoder(r.Body).Decode(&in)
		if strings.ToLower(in["username"]) != user || in["password"] != pass {
			w.WriteHeader(401)
			w.Write([]byte(`{"error":"Wrong username or password"}`))
			return
		}
		w.Write([]byte(`{"ok":true,"user":{"username":"Hana","name":"Hana"},"token":"tok.mac","key":"door-key"}`))
	}))
}

func TestFirstLoginPicksThePCThatSaysYes(t *testing.T) {
	good := fakePC(t, "hana", "pw-1")
	defer good.Close()
	other := fakePC(t, "someone", "else") // another agency's PC on the same network
	defer other.Close()
	c := &http.Client{Timeout: 3 * time.Second}
	try := func(u string) (int, loginAnswer) { return loginAt(c, u, "Hana", "pw-1", "Desk 2", "cid") }
	u, a, st := firstLogin([]string{"http://127.0.0.1:1", other.URL, good.URL}, try)
	if st != 200 || u != good.URL || a.Key != "door-key" || a.Token != "tok.mac" {
		t.Fatalf("got %q %+v %d", u, a, st)
	}
}

func TestTokenCheckKnowsItsAgency(t *testing.T) {
	ours, theirs := fakePC(t, "hana", "pw-1"), fakePC(t, "zed", "z")
	defer ours.Close()
	defer theirs.Close()
	c := &http.Client{Timeout: 3 * time.Second}
	if !tokenCheck(c, ours.URL, "tok.mac") || tokenCheck(c, theirs.URL, "tok.mac") || tokenCheck(c, "http://127.0.0.1:1", "tok.mac") {
		t.Fatal("only our agency's PC says yes")
	}
}

func TestFirstLoginWrongPasswordSaysSo(t *testing.T) {
	pc := fakePC(t, "hana", "pw-1")
	defer pc.Close()
	c := &http.Client{Timeout: 3 * time.Second}
	u, _, st := firstLogin([]string{"http://127.0.0.1:1", pc.URL}, func(u string) (int, loginAnswer) { return loginAt(c, u, "hana", "nope", "", "") })
	if u != "" || st != 401 {
		t.Fatalf("got %q %d, want a 401", u, st)
	}
	if _, _, st := firstLogin([]string{"http://127.0.0.1:1"}, func(u string) (int, loginAnswer) { return loginAt(c, u, "hana", "pw-1", "", "") }); st != 0 {
		t.Fatalf("no PC answering: %d", st)
	}
}

func TestAgencyPCAddresses(t *testing.T) {
	got := pcAddresses([]agencyPC{{PC: "MAIN", IPs: []string{"192.168.1.5", " 10.0.0.2 ", "", "x/y"}, Port: 4000}, {PC: "B", IPs: []string{"192.168.1.9"}}})
	want := []string{"http://192.168.1.5:4000", "http://10.0.0.2:4000", "http://192.168.1.9:4000"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("got %v", got)
	}
	root := t.TempDir()
	saveAgencyPCs(root, []agencyPC{{PC: "MAIN", IPs: []string{"192.168.1.5"}, Port: 4100}})
	if p := agencyPCs(root); len(p) != 1 || p[0].Port != 4100 {
		t.Fatalf("kept list: %+v", p)
	}
}

func TestKeptSignInAndHand(t *testing.T) {
	root := t.TempDir()
	if savedLogin(root) != nil || loginHand(nil, "k", "c") != "" {
		t.Fatal("nothing kept yet")
	}
	var a loginAnswer
	a.User.Username, a.Token = "Hana", "tok.mac"
	if err := saveLogin(root, a); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(root, loginFileName))
	if strings.Contains(string(b), "pw-1") || !strings.Contains(string(b), "tok.mac") {
		t.Fatalf("kept: %s", b)
	}
	k := savedLogin(root)
	h, err := url.ParseQuery(loginHand(k, "door key", "cid1"))
	if err != nil || h.Get("adal_key") != "door key" || h.Get("adal_cid") != "cid1" {
		t.Fatalf("hand: %v %v", h, err)
	}
	var back keptLogin
	if json.Unmarshal([]byte(h.Get("adal_login")), &back) != nil || back.Username != "Hana" || back.Token != "tok.mac" || back.Name != "Hana" {
		t.Fatalf("login in the hand: %+v", back)
	}
	forgetLogin(root)
	if savedLogin(root) != nil {
		t.Fatal("Log out forgets it")
	}
}

func TestUserLoginSwitch(t *testing.T) {
	root := t.TempDir()
	if !userLoginOn(root) {
		t.Fatal("on by default")
	}
	os.WriteFile(filepath.Join(root, "companion.conf"), []byte("ADAL_HOST_URL=http://x:4000\r\nADAL_USER_LOGIN=0\r\n"), 0o644)
	if userLoginOn(root) {
		t.Fatal("companion.conf ADAL_USER_LOGIN=0: off")
	}
	t.Setenv("ADAL_USER_LOGIN", "0")
	if userLoginOn(t.TempDir()) {
		t.Fatal("environment ADAL_USER_LOGIN=0: off")
	}
}
