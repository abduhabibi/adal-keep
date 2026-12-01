// shortwords.go — the connect and log-out pages with only the words a person
// needs (the owner, 2026-12-01): short labels, no examples, the rest behind a
// small ⓘ. Off: ADAL_SHORT_WORDS=0 (the pages as they were).
package main

import "os"

func shortWordsOn() bool { return os.Getenv("ADAL_SHORT_WORDS") != "0" }

// words: the short text, or the old one with the switch off.
func words(short, long string) string {
	if shortWordsOn() {
		return short
	}
	return long
}

const connectPageShort = `<!doctype html><html><head><meta charset="utf-8"><title>Adal Keep</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#f8fafc;--card:#fff;--ink:#0f172a;--mute:#64748b;--line:#cbd5e1;--brand:#0d9488;--bad:#dc2626;--ok:#047857}
@media (prefers-color-scheme:dark){:root{--bg:#0f172a;--card:#1e293b;--ink:#f1f5f9;--mute:#94a3b8;--line:#475569;--bad:#f87171;--ok:#6ee7b7}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,Segoe UI,sans-serif;display:grid;place-items:center;min-height:100vh}
.c{background:var(--card);width:min(360px,calc(100vw - 32px));box-sizing:border-box;padding:28px;border-radius:16px;box-shadow:0 4px 24px #0002}
h1{font-size:20px;margin:0;display:flex;align-items:center;gap:8px}p{color:var(--mute);margin:8px 0}
.i{display:inline}.i summary{list-style:none;cursor:pointer;color:var(--mute);font-size:15px;font-weight:400}.i summary::-webkit-details-marker{display:none}
.i p{font-size:13px;font-weight:400}
form{display:grid;gap:10px;margin-top:14px}input{min-width:0;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;background:transparent;color:inherit}
#number{font:700 28px ui-monospace,monospace;letter-spacing:.4em;text-align:center}
button{padding:10px 16px;border:0;border-radius:10px;background:var(--brand);color:#fff;font:inherit;font-weight:600;cursor:pointer}
#err{color:var(--bad)}#left{color:var(--ok)}details.a{color:var(--mute);font-size:14px}details.a summary{cursor:pointer}
</style></head><body><div class="c">
<p id="left" hidden></p>
<h1>PC number <details class="i"><summary aria-label="Help">ⓘ</summary><p>On the other PC: Settings → Agency, the 5-digit number.</p></details></h1>
<form id="f"><input id="number" name="number" inputmode="numeric" maxlength="6" placeholder="•••••" aria-label="PC number" autofocus required>
<details class="a"><summary>Address</summary><input name="address" placeholder="IP address" aria-label="Address"></details>
<button>Connect</button></form>
<p id="err"></p>
</div><script>
const q=new URLSearchParams(location.search), err=document.getElementById('err');
if(q.has('left')){const l=document.getElementById('left');l.hidden=false;l.textContent='Logged out'+(q.get('left')?' of '+q.get('left'):'')}
const n=document.getElementById('number');n.oninput=()=>{n.value=n.value.replace(/\D/g,'').slice(0,6)};
document.getElementById('f').onsubmit=async e=>{e.preventDefault();err.textContent='Searching…';
try{const r=await (await fetch('/set',{method:'POST',headers:{'X-Adal':'1'},body:new URLSearchParams(new FormData(e.target))})).json();
if(r.url){err.textContent='';location.href=r.url}else err.textContent=r.error}catch(x){err.textContent=String(x)}};
</script></body></html>`

const forgetPageShort = `<!doctype html><html><head><meta charset="utf-8"><title>Adal Keep</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#f8fafc;--card:#fff;--ink:#0f172a;--mute:#64748b;--brand:#0d9488;--bad:#dc2626}
@media (prefers-color-scheme:dark){:root{--bg:#0f172a;--card:#1e293b;--ink:#f1f5f9;--mute:#94a3b8;--bad:#f87171}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,Segoe UI,sans-serif;display:grid;place-items:center;min-height:100vh}
.c{background:var(--card);width:min(360px,calc(100vw - 32px));box-sizing:border-box;padding:28px;border-radius:16px;box-shadow:0 4px 24px #0002}
h1{font-size:20px;margin:0 0 16px}
button{padding:10px 16px;border:0;border-radius:10px;background:var(--brand);color:#fff;font:inherit;font-weight:600;cursor:pointer;margin-right:8px}
button.no{background:transparent;color:var(--ink);border:1px solid var(--mute)}#err{color:var(--bad)}
</style></head><body><div class="c">
<h1 id="h">Log out?</h1>
<div id="ask" hidden><button id="yes">Log out</button><button class="no" id="no">Cancel</button></div>
<p id="err"></p>
</div><script>
const AUTO = __AUTO__
const q = new URLSearchParams(location.search)
async function run() {
  document.getElementById('ask').hidden = true
  document.getElementById('h').textContent = 'Logging out…'
  let device = ''
  try { device = JSON.parse(localStorage.getItem('adal-pc') || 'null')?.cloud?.device || '' } catch (e) {}
  try {
    const r = await (await fetch('/forget', { method: 'POST', headers: { 'X-Adal': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ from: q.get('from') || '', device }) })).json()
    // The online account and the online copy this window kept go too.
    try { localStorage.clear() } catch (e) {}
    try { for (const d of (await indexedDB.databases?.()) || []) if (d.name) indexedDB.deleteDatabase(d.name) } catch (e) {}
    try { for (const k of await caches.keys()) await caches.delete(k) } catch (e) {}
    location.replace(r.next + '?left=' + encodeURIComponent(r.main || '') + '&revoked=' + (r.revoked ? 1 : 0))
  } catch (e) { document.getElementById('err').textContent = 'Could not log out: ' + e }
}
document.getElementById('yes').onclick = run
document.getElementById('no').onclick = () => history.length > 1 ? history.back() : location.replace('/')
if (AUTO) run(); else document.getElementById('ask').hidden = false
</script></body></html>`
