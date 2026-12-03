// The agent page's address (Supabase Edge Function "agent-page", deployed without JWT check: the agent has no account; the secret in
// the link's #fragment — never sent to this function — is the key). It only serves the page with the project's URL and anon key put in;
// everything else the page asks Supabase's two public functions directly (keep-agent-page.sql).
import page from './page.html' with { type: 'text' }
Deno.serve((_req: Request) => {
  const cfg = JSON.stringify({ url: Deno.env.get('SUPABASE_URL'), anon: Deno.env.get('SUPABASE_ANON_KEY') })
  const html = (page as string).replace('<script>', `<script>window.__AGENT_CFG__=${cfg.replace(/</g, '\\u003c')};`)
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', 'content-security-policy': "default-src 'self'; img-src https: data:; connect-src https:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'" } })
})
