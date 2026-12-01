// userjoin.go — a Companion joins with a username and password, not the 5-digit number
// (2026-12-01, the owner: "the 5 digit code is removed for ever after this we will be using
// username and password").
//
// The person types the agency's username and password once. AdalKeep.exe asks the agency's PCs
// it knows (the saved address, a typed one, the agency's PC list from Supabase, the PCs answering
// on this network) — the one whose /api/login says yes is opened, and the window comes in there
// with the door key and the long-lived sign-in after # (never sent to a server). The sign-in is
// kept next to the program (companion-login.json), so every later window comes in by itself,
// at any address of the PC; only "Log out of this main PC" forgets it.
//
// Off: ADAL_USER_LOGIN=0 (environment or companion.conf) — the 5-digit page again.
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const loginFileName = "companion-login.json"

// userLoginOn: the username page (off: ADAL_USER_LOGIN=0 in the environment or companion.conf).
func userLoginOn(root string) bool {
	if os.Getenv("ADAL_USER_LOGIN") == "0" {
		return false
	}
	if f, err := os.Open(filepath.Join(root, "companion.conf")); err == nil {
		defer f.Close()
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			if k, v, ok := strings.Cut(strings.TrimSpace(sc.Text()), "="); ok && strings.TrimSpace(k) == "ADAL_USER_LOGIN" && strings.TrimSpace(v) == "0" {
				return false
			}
		}
	}
	return true
}

// keptLogin: what the window keeps (lib/userLogin.js, localStorage adal_login).
type keptLogin struct {
	Username string `json:"username"`
	Name     string `json:"name"`
	Token    string `json:"token"`
	At       int64  `json:"at"`
}

type loginAnswer struct {
	Key   string `json:"key"`
	Token string `json:"token"`
	User  struct {
		Username string `json:"username"`
		Name     string `json:"name"`
	} `json:"user"`
	Error string `json:"error"`
}

// loginAt: POST u/api/login. The HTTP status (0: no answer) and the answer.
func loginAt(c *http.Client, u, username, password, name, cid string) (int, loginAnswer) {
	var a loginAnswer
	body, _ := json.Marshal(map[string]string{"username": username, "password": password, "name": name, "cid": cid})
	resp, err := c.Post(strings.TrimRight(u, "/")+"/api/login", "application/json", bytes.NewReader(body))
	if err != nil {
		return 0, a
	}
	defer resp.Body.Close()
	json.NewDecoder(resp.Body).Decode(&a)
	return resp.StatusCode, a
}

// firstLogin: every address at once; the first that lets the person in. Else the most telling
// status: 401 (a PC of the agency answered: the password is wrong) before 429, before none.
func firstLogin(list []string, try func(u string) (int, loginAnswer)) (string, loginAnswer, int) {
	type got struct {
		u      string
		status int
		a      loginAnswer
	}
	ch := make(chan got, len(list))
	for _, u := range list {
		go func(u string) { s, a := try(u); ch <- got{u, s, a} }(u)
	}
	best := 0
	rank := map[int]int{401: 3, 429: 2, 403: 1}
	for range list {
		g := <-ch
		if g.status == 200 && g.a.Token != "" {
			return g.u, g.a, 200
		}
		if rank[g.status] > rank[best] {
			best = g.status
		}
	}
	return "", loginAnswer{}, best
}

// agencyPC: one row of the agency's PC list (Supabase keep_pcs, from the sign-in).
type agencyPC struct {
	PC   string   `json:"pc"`
	Name string   `json:"name"`
	IPs  []string `json:"ips"`
	Port int      `json:"port"`
}

// pcAddresses: "http://ip:port" for each address of each PC.
func pcAddresses(pcs []agencyPC) []string {
	var out []string
	for _, p := range pcs {
		port := p.Port
		if port <= 0 {
			port = 4000
		}
		for _, ip := range p.IPs {
			if ip = strings.TrimSpace(ip); ip != "" && !strings.ContainsAny(ip, "/#?@ ") {
				out = append(out, fmt.Sprintf("http://%s:%d", ip, port))
			}
		}
	}
	return out
}

// saveAgencyPCs / agencyPCs: the agency's PC list, kept for the next search (no internet needed then).
func saveAgencyPCs(root string, pcs []agencyPC) {
	if len(pcs) == 0 {
		return
	}
	if b, err := json.Marshal(pcs); err == nil {
		os.WriteFile(filepath.Join(root, "agency-pcs.json"), b, 0o600)
	}
}
func agencyPCs(root string) []agencyPC {
	var pcs []agencyPC
	if b, err := os.ReadFile(filepath.Join(root, "agency-pcs.json")); err == nil {
		json.Unmarshal(b, &pcs)
	}
	return pcs
}

// saveLogin / savedLogin: the long-lived sign-in next to the program (never the password).
func saveLogin(root string, a loginAnswer) error {
	k := keptLogin{Username: a.User.Username, Name: a.User.Name, Token: a.Token, At: time.Now().UnixMilli()}
	if k.Name == "" {
		k.Name = k.Username
	}
	b, _ := json.Marshal(k)
	return os.WriteFile(filepath.Join(root, loginFileName), b, 0o600)
}
func savedLogin(root string) *keptLogin {
	var k keptLogin
	b, err := os.ReadFile(filepath.Join(root, loginFileName))
	if err != nil || json.Unmarshal(b, &k) != nil || k.Username == "" || k.Token == "" {
		return nil
	}
	return &k
}
func forgetLogin(root string) { os.Remove(filepath.Join(root, loginFileName)) }

// loginHand: "adal_login=…[&adal_key=…][&adal_cid=…]" for the window, "" with no sign-in kept.
func loginHand(k *keptLogin, key, cid string) string {
	if k == nil {
		return ""
	}
	b, _ := json.Marshal(k)
	h := "adal_login=" + url.QueryEscape(string(b))
	if key != "" {
		h += "&adal_key=" + url.QueryEscape(key)
	}
	if cid != "" {
		h += "&adal_cid=" + url.QueryEscape(cid)
	}
	return h
}

// tokenCheck: is the Adal Keep at u a PC of the agency this sign-in belongs to? (It lets nothing in.)
func tokenCheck(c *http.Client, u, token string) bool {
	body, _ := json.Marshal(map[string]string{"token": token})
	resp, err := c.Post(strings.TrimRight(u, "/")+"/api/login/check", "application/json", bytes.NewReader(body))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var a struct {
		OK bool `json:"ok"`
	}
	return resp.StatusCode == 200 && json.NewDecoder(resp.Body).Decode(&a) == nil && a.OK
}
