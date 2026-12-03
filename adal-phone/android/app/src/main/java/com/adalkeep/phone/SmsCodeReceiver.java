package com.adalkeep.phone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * LMIS's sign-in codes (an SMS) go to the agency's Adal Keep by themselves
 * (asked on 2026-11-13): only when "Send LMIS codes to Adal Keep" is on in
 * this phone's Settings, and only a message from LMIS (or naming it) with a
 * code in it — any other SMS is never read further, kept or sent. The code
 * goes through the agency's online link (Supabase keep_calls) to the main PC,
 * whose LMIS robot types it in. Works with the app closed.
 */
public class SmsCodeReceiver extends BroadcastReceiver {
    static final String PREFS = "adal-sms";
    private static final Pattern LMIS = Pattern.compile("(?i)lmis|labou?r market|e-?lmis|molsa|mols\\b|ministry of labou?r");
    private static final Pattern CODE = Pattern.compile("(?<![0-9])([0-9]{4,8})(?![0-9])");
    // "This phone receives codes for all agencies" (the Adal number, 2026-12-01): the sites the router knows.
    // Only the site's name and the code leave the phone — never the message itself.
    private static final String[][] SITES = {
        { "lmis", "(?i)lmis|labou?r market|e-?lmis|molsa|mols\\b|ministry of labou?r" },
        { "musaned", "(?i)musaned|مساند|wahid|qiwa" },
        { "tasheer", "(?i)tasheer|tas-?heel|تأشير" },
        { "mofa", "(?i)enjaz|mofa|إنجاز|ministry of foreign" },
        { "wafid", "(?i)wafid|gamca|وافد" },
    };

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
        SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!p.getBoolean("on", false)) return;
        StringBuilder body = new StringBuilder();
        String from = "";
        for (SmsMessage m : Telephony.Sms.Intents.getMessagesFromIntent(intent)) {
            if (m == null) continue;
            if (from.isEmpty() && m.getOriginatingAddress() != null) from = m.getOriginatingAddress();
            body.append(m.getMessageBody());
        }
        final boolean all = p.getBoolean("all", false);
        final String site = all ? siteOf(from, body.toString()) : "lmis";
        final String code = site == null ? null : all ? codeIn(body.toString()) : codeOf(from, body.toString());
        if (code == null) return;   // not a site's code (or no code in it): left alone
        final String sender = from;
        final long at = System.currentTimeMillis();
        // Which SIM got it (two LMIS numbers in one phone): 1 or 2, 0 when Android does not say.
        int slot = intent.getIntExtra("android.telephony.extra.SLOT_INDEX", intent.getIntExtra("slot", intent.getIntExtra("simSlot", intent.getIntExtra("slot_id", -1))));
        final int sim = slot >= 0 && slot <= 1 ? slot + 1 : 0;
        final PendingResult done = goAsync();
        new Thread(() -> {
            try { if (all) route(p, code, site, sender, sim, at); else send(p, code, sender, sim); } catch (Exception ignored) { } finally { done.finish(); }
        }).start();
    }

    /** LMIS's code in this SMS, or null: only a message from LMIS (or naming it) with a 4–8 digit code. */
    static String codeOf(String from, String text) {
        if (from == null) from = "";
        if (text == null) text = "";
        if (!(LMIS.matcher(from).find() || LMIS.matcher(text).find())) return null;
        Matcher c = CODE.matcher(text);
        return c.find() ? c.group(1) : null;
    }

    /** The site a text is from (its sender first, then its words), or null. */
    static String siteOf(String from, String text) {
        if (from == null) from = "";
        if (text == null) text = "";
        for (String[] s : SITES) if (Pattern.compile(s[1]).matcher(from).find()) return s[0];
        for (String[] s : SITES) if (Pattern.compile(s[1]).matcher(text).find()) return s[0];
        return null;
    }
    static String codeIn(String text) {
        Matcher c = CODE.matcher(text == null ? "" : text);
        return c.find() ? c.group(1) : null;
    }

    /**
     * The Adal number: the code to Adal's router (adal_route_code), which gives it to the one agency whose sign-in
     * waits for it. Sent: the code, the site's name, the sender, the SIM slot, its number (this phone's setting), the time.
     */
    static void route(SharedPreferences p, String code, String site, String from, int sim, long at) throws Exception {
        String url = p.getString("url", ""), anon = p.getString("anon", "");
        String email = p.getString("email", ""), password = p.getString("password", "");
        if (url.isEmpty() || anon.isEmpty() || email.isEmpty() || password.isEmpty()) return;
        JSONObject cred = new JSONObject();
        cred.put("email", email);
        cred.put("password", password);
        JSONObject s = new JSONObject(post(url + "/auth/v1/token?grant_type=password", anon, null, cred.toString()));
        String token = s.optString("access_token", "");
        if (token.isEmpty()) return;
        JSONObject body = new JSONObject();
        body.put("p_code", code);
        body.put("p_sender", from == null ? "" : from);
        body.put("p_text", site);
        body.put("p_sim", sim);
        body.put("p_received", new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", java.util.Locale.US).format(new java.util.Date(at)));
        body.put("p_phone", p.getString(sim == 2 ? "sim2" : "sim1", ""));
        post(url + "/rest/v1/rpc/adal_route_code", anon, token, body.toString());
    }

    /** The code to the main PC: this phone's online account, then a call the PC answers. */
    static void send(SharedPreferences p, String code, String from, int sim) throws Exception {
        String url = p.getString("url", ""), anon = p.getString("anon", ""), agency = p.getString("agency", "");
        String email = p.getString("email", ""), password = p.getString("password", "");
        if (url.isEmpty() || anon.isEmpty() || agency.isEmpty() || email.isEmpty() || password.isEmpty()) return;
        JSONObject cred = new JSONObject();
        cred.put("email", email);
        cred.put("password", password);
        JSONObject s = new JSONObject(post(url + "/auth/v1/token?grant_type=password", anon, null, cred.toString()));
        String token = s.optString("access_token", "");
        if (token.isEmpty()) return;
        JSONObject body = new JSONObject();
        body.put("code", code);
        body.put("from", from == null ? "" : from);
        body.put("account", p.getString("account", ""));
        body.put("sim", sim);
        body.put("at", System.currentTimeMillis());
        // Which phone sent it (the agency's codes phone, 2026-12-03): the id of this phone's online account and its model.
        JSONObject who = s.optJSONObject("user");
        body.put("device", who == null ? "" : who.optString("id", ""));
        body.put("device_name", android.os.Build.MODEL);
        JSONObject call = new JSONObject();
        call.put("agency_id", agency);
        call.put("method", "POST");
        call.put("path", "/lmis/sms-code");
        call.put("body", body);
        post(url + "/rest/v1/keep_calls", anon, token, call.toString());
    }

    private static String post(String address, String anon, String token, String json) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(address).openConnection();
        h.setRequestMethod("POST");
        h.setConnectTimeout(15000);
        h.setReadTimeout(20000);
        h.setDoOutput(true);
        h.setRequestProperty("apikey", anon);
        h.setRequestProperty("Content-Type", "application/json");
        h.setRequestProperty("Prefer", "return=minimal");
        if (token != null) h.setRequestProperty("Authorization", "Bearer " + token);
        try (OutputStream o = h.getOutputStream()) { o.write(json.getBytes(StandardCharsets.UTF_8)); }
        int status = h.getResponseCode();
        InputStream in = status < 400 ? h.getInputStream() : h.getErrorStream();
        String out = "";
        if (in != null) {
            java.io.ByteArrayOutputStream all = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) > 0; ) all.write(buf, 0, n);
            in.close();
            out = new String(all.toByteArray(), StandardCharsets.UTF_8);
        }
        h.disconnect();
        if (status >= 400) throw new Exception("HTTP " + status);
        return out.isEmpty() ? "{}" : out;
    }
}
