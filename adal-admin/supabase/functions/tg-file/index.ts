// Supabase Edge Function "tg-file" (see handler.js). Deploy: supabase functions deploy tg-file --project-ref <ref>
// Secret: supabase secrets set TELEGRAM_BOT_TOKEN=… (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are given by Supabase).
// The phone calls it with its own sign-in (verify_jwt stays on).
import { makeHandler } from './handler.js'

const env = { SUPABASE_URL: Deno.env.get('SUPABASE_URL'), SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY'), TELEGRAM_BOT_TOKEN: Deno.env.get('TELEGRAM_BOT_TOKEN') }
Deno.serve(makeHandler({ env }))
