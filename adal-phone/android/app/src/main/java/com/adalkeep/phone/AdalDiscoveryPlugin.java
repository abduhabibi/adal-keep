package com.adalkeep.phone;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import android.net.DhcpInfo;
import android.net.wifi.WifiManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Set;

/**
 * Finds Adal Keep PCs on this Wi-Fi: the same UDP question Adal Keep PCs ask
 * (backend/src/services/discovery.js):
 *   request  "ADAL_KEEP_DISCOVER_V1"                to port 45454 (broadcast)
 *   response "ADAL_KEEP_SERVER_V1|<port>|<ip>|<name>"
 * find({timeoutMs}) → { servers: [{ url, name }] }
 */
@CapacitorPlugin(name = "AdalDiscovery")
public class AdalDiscoveryPlugin extends Plugin {
    private static final int PORT = 45454;

    @PluginMethod
    public void find(final PluginCall call) {
        final int timeoutMs = call.getInt("timeoutMs", 2500);
        new Thread(() -> {
            JSArray servers = new JSArray();
            Set<String> seen = new LinkedHashSet<>();
            WifiManager.MulticastLock lock = null;
            try (DatagramSocket socket = new DatagramSocket()) {
                WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi != null) {
                    lock = wifi.createMulticastLock("adal-discovery");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }
                socket.setBroadcast(true);
                socket.setSoTimeout(300);
                byte[] ask = "ADAL_KEEP_DISCOVER_V1".getBytes(StandardCharsets.UTF_8);
                Set<InetAddress> targets = new LinkedHashSet<>();
                targets.add(InetAddress.getByName("255.255.255.255"));
                InetAddress subnet = subnetBroadcast(wifi);
                if (subnet != null) targets.add(subnet);

                long end = System.currentTimeMillis() + timeoutMs;
                long nextAsk = 0;
                byte[] buf = new byte[512];
                while (System.currentTimeMillis() < end) {
                    if (System.currentTimeMillis() >= nextAsk) {
                        for (InetAddress t : targets) {
                            try { socket.send(new DatagramPacket(ask, ask.length, t, PORT)); } catch (Exception ignored) {}
                        }
                        nextAsk = System.currentTimeMillis() + 800;
                    }
                    try {
                        DatagramPacket p = new DatagramPacket(buf, buf.length);
                        socket.receive(p);
                        String msg = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).trim();
                        String[] parts = msg.split("\\|");
                        if (parts.length < 2 || !"ADAL_KEEP_SERVER_V1".equals(parts[0])) continue;
                        String port = parts[1];
                        // The address the answer came from is the one this phone can reach.
                        String ip = p.getAddress().getHostAddress();
                        String url = "http://" + ip + ":" + port;
                        if (seen.add(url)) {
                            JSObject s = new JSObject();
                            s.put("url", url);
                            s.put("name", parts.length > 3 ? parts[3] : "Adal Keep");
                            // The PC's own name (servers since 2026-12-01), shown when a typed number matches none. Never a number.
                            if (parts.length > 6) s.put("pc", parts[6]);
                            servers.put(s);
                        }
                    } catch (SocketTimeoutException ignored) {
                    }
                }
            } catch (Exception e) {
                // No Wi-Fi or no socket: nothing found.
            } finally {
                if (lock != null && lock.isHeld()) lock.release();
            }
            JSObject ret = new JSObject();
            ret.put("servers", servers);
            call.resolve(ret);
        }).start();
    }

    /** This app's own version: { versionCode, versionName }. */
    /** A task done on the phone: the portal in Adal Keep's own browser (AdalBrowserActivity). */
    @PluginMethod
    public void openBrowser(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), AdalBrowserActivity.class);
            // Her documents (already downloaded from Adal Keep and opened on
            // this phone) are written to the app's own folder: the portal's
            // "choose a file" then offers them by name. Only their places go
            // to the browser (the pictures themselves are too big for it).
            JSObject data = call.getData();
            org.json.JSONArray docs = data.optJSONArray("docs");
            if (docs != null) {
                File dir = new File(getContext().getCacheDir(), "adal-docs");
                if (dir.exists()) { File[] old = dir.listFiles(); if (old != null) for (File f : old) f.delete(); }
                dir.mkdirs();
                org.json.JSONArray places = new org.json.JSONArray();
                for (int k = 0; k < docs.length(); k++) {
                    org.json.JSONObject d = docs.optJSONObject(k);
                    if (d == null) continue;
                    String name = d.optString("name", "file").replaceAll("[^\\w.\\-]+", "_");
                    File f = new File(dir, k + "_" + name);
                    try (FileOutputStream out = new FileOutputStream(f)) { out.write(android.util.Base64.decode(d.optString("data", ""), android.util.Base64.DEFAULT)); }
                    org.json.JSONObject pl = new org.json.JSONObject();
                    pl.put("label", d.optString("label", name));
                    pl.put("path", f.getAbsolutePath());
                    pl.put("mime", d.optString("mime", ""));
                    places.put(pl);
                }
                data.put("docs", places);
            }
            i.putExtra("options", data.toString());
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    // Pages' window.print() does nothing inside an Android WebView: these open
    // Android's own print screen (a printer, or Save as PDF).
    private WebView printing; // kept: the page must live until Android has read it

    /** printHtml({html}) → prints that page. */
    @PluginMethod
    public void printHtml(final PluginCall call) {
        final String html = call.getString("html", "");
        getActivity().runOnUiThread(() -> {
            WebView w = new WebView(getContext());
            w.setWebViewClient(new WebViewClient() {
                private boolean sent = false;
                @Override public void onPageFinished(WebView view, String url) {
                    if (sent) return;
                    sent = true;
                    PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                    pm.print("Adal Keep", view.createPrintDocumentAdapter("Adal Keep"), new PrintAttributes.Builder().build());
                    call.resolve();
                }
            });
            printing = w;
            w.loadDataWithBaseURL("https://localhost/", html, "text/html", "UTF-8", null);
        });
    }

    /**
     * htmlToPdf({html}) → { base64 }: the page as an A4 PDF made right here,
     * without the print screen (a CV with the office PC off, asked on 2026-11-15).
     */
    // Each PDF being made keeps its page alive until it is written (two at once never cancel each other).
    private final java.util.Set<WebView> making = java.util.Collections.synchronizedSet(new java.util.HashSet<>());

    @PluginMethod
    public void htmlToPdf(final PluginCall call) {
        final String html = call.getString("html", "");
        final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
        getActivity().runOnUiThread(() -> {
            final WebView w = new WebView(getContext());
            final boolean[] settled = { false };
            // The page sits in the window, out of sight (a WebView never attached
            // never finishes loading, nor runs its timers): A4 wide, invisible.
            final android.view.ViewGroup root = (android.view.ViewGroup) getActivity().getWindow().getDecorView();
            final int pw = 794, ph = 1123;
            android.widget.FrameLayout.LayoutParams lp = new android.widget.FrameLayout.LayoutParams(pw, ph);
            w.setLayoutParams(lp);
            w.setTranslationX(-pw * 4f);
            w.setAlpha(0f);
            final Runnable finish = () -> { making.remove(w); try { root.removeView(w); } catch (Throwable ignored) { } try { w.destroy(); } catch (Throwable ignored) { } };
            making.add(w);
            try { root.addView(w); } catch (Throwable ignored) { }
            w.getSettings().setJavaScriptEnabled(true);
            // Never waits forever: after 40 s it answers "too slow" (the app then prints instead).
            main.postDelayed(() -> {
                synchronized (settled) { if (settled[0]) return; settled[0] = true; }
                finish.run();
                call.reject("PDF: too slow");
            }, 40000);
            w.setWebViewClient(new WebViewClient() {
                private boolean sent = false;
                @Override public void onPageFinished(WebView view, String url) {
                    if (sent) return;
                    sent = true;
                    // Its pictures and the page's own fitting (window.adalFit) settle first.
                    main.postDelayed(() -> {
                        try {
                            final File out = File.createTempFile("adal-cv", ".pdf", getContext().getCacheDir());
                            PrintAttributes a4 = new PrintAttributes.Builder()
                                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                .setResolution(new PrintAttributes.Resolution("pdf", "pdf", 300, 300))
                                .setMinMargins(PrintAttributes.Margins.NO_MARGINS).build();
                            android.print.AdalPdf.write(view.createPrintDocumentAdapter("Adal Keep CV"), a4, out, new android.print.AdalPdf.Done() {
                                @Override public void ok(File pdf) {
                                    synchronized (settled) { if (settled[0]) { pdf.delete(); return; } settled[0] = true; }
                                    try {
                                        byte[] bytes = java.nio.file.Files.readAllBytes(pdf.toPath());
                                        pdf.delete();
                                        JSObject r = new JSObject();
                                        r.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                                        call.resolve(r);
                                    } catch (Exception e) { call.reject(e.getMessage()); }
                                    main.post(finish);
                                }
                                @Override public void fail(String why) {
                                    synchronized (settled) { if (settled[0]) return; settled[0] = true; }
                                    main.post(finish);
                                    call.reject("PDF: " + why);
                                }
                            });
                        } catch (Throwable e) {
                            synchronized (settled) { if (settled[0]) return; settled[0] = true; }
                            finish.run();
                            call.reject("PDF: " + e.getMessage());
                        }
                    }, 700);
                }
            });
            w.loadDataWithBaseURL("https://localhost/", html, "text/html", "UTF-8", null);
        });
    }

    /**
     * notices({on, url, anon, email, password, agency}): Adal Keep's
     * notifications come as Android notifications, also with the app closed
     * (AdalNoticeJob). Asks once for notifications.
     */
    @PluginMethod
    public void notices(PluginCall call) {
        Context c = getContext();
        if (Build.VERSION.SDK_INT >= 33 && androidx.core.content.ContextCompat.checkSelfPermission(c, android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            androidx.core.app.ActivityCompat.requestPermissions(getActivity(), new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, 7004);
        }
        AdalNoticeJob.setUp(c, call.getBoolean("on", true), call.getString("url", ""), call.getString("anon", ""),
            call.getString("email", ""), call.getString("password", ""), call.getString("agency", ""));
        call.resolve();
    }

    /** pushToken() → { token }: this phone's Firebase push token ("" without Firebase), for the main PC. */
    @PluginMethod
    public void pushToken(PluginCall call) {
        AdalPushService.token(getContext(), t -> { JSObject r = new JSObject(); r.put("token", t); call.resolve(r); });
    }

    /** noticeState() → { allowed, background }: notifications allowed; Android lets the app wake in the background. */
    @PluginMethod
    public void noticeState(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        r.put("allowed", androidx.core.app.NotificationManagerCompat.from(c).areNotificationsEnabled());
        android.os.PowerManager pm = c.getSystemService(android.os.PowerManager.class);
        r.put("background", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        call.resolve(r);
    }

    /**
     * letRunInBackground({settings}): Android's question "let Adal Keep run in the
     * background?" (its battery saver stops waking it otherwise); settings: true
     * opens the app's own page instead (notifications, battery, auto-start).
     */
    @PluginMethod
    public void letRunInBackground(PluginCall call) {
        Context c = getContext();
        try {
            Intent i;
            android.os.PowerManager pm = c.getSystemService(android.os.PowerManager.class);
            if (!Boolean.TRUE.equals(call.getBoolean("settings", false)) && pm != null && !pm.isIgnoringBatteryOptimizations(c.getPackageName())) {
                i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.getPackageName()));
            } else {
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + c.getPackageName()));
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** clearNotices({all, id}): the bell was cleared — its Android notifications go too. */
    @PluginMethod
    public void clearNotices(PluginCall call) {
        AdalNoticeJob.clear(getContext(), Boolean.TRUE.equals(call.getBoolean("all", false)), call.getInt("id", 0));
        call.resolve();
    }

    /** printPdf({base64, name}) → prints that PDF as it is. */
    @PluginMethod
    public void printPdf(final PluginCall call) {
        final byte[] pdf = Base64.decode(call.getString("base64", ""), Base64.DEFAULT);
        final String name = call.getString("name", "Adal Keep.pdf");
        getActivity().runOnUiThread(() -> {
            PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
            pm.print(name, new PrintDocumentAdapter() {
                @Override public void onLayout(PrintAttributes o, PrintAttributes n, CancellationSignal c, LayoutResultCallback cb, Bundle b) {
                    if (c.isCanceled()) { cb.onLayoutCancelled(); return; }
                    cb.onLayoutFinished(new PrintDocumentInfo.Builder(name).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build(), true);
                }
                @Override public void onWrite(PageRange[] pages, ParcelFileDescriptor out, CancellationSignal c, WriteResultCallback cb) {
                    try (FileOutputStream f = new FileOutputStream(out.getFileDescriptor())) {
                        f.write(pdf);
                        cb.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
                    } catch (Exception e) { cb.onWriteFailed(e.getMessage()); }
                }
            }, new PrintAttributes.Builder().build());
            call.resolve();
        });
    }

    /**
     * saveFile({base64, name, mime, open, share}): a file the pages made (a CV
     * PDF, an Excel list, a picture) — the WebView ignores page downloads —
     * goes to Downloads/Adal Keep and opens (or is shared: WhatsApp, Telegram…).
     */
    @PluginMethod
    public void saveFile(final PluginCall call) {
        try {
            byte[] data = Base64.decode(call.getString("base64", ""), Base64.DEFAULT);
            String name = call.getString("name", "Adal Keep file").replaceAll("[\\/:*?\"<>|]+", "_");
            String mime = call.getString("mime", "application/octet-stream");
            Uri uri;
            if (Build.VERSION.SDK_INT >= 29) {
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS + "/Adal Keep");
                uri = getContext().getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new Exception("Downloads is not writable");
                try (java.io.OutputStream o = getContext().getContentResolver().openOutputStream(uri)) { o.write(data); }
            } else {
                // Older Android: the app's own folder (no storage permission needed), shared through the FileProvider.
                File dir = new File(getContext().getExternalFilesDir(null), "Downloads");
                dir.mkdirs();
                File out = new File(dir, name);
                try (FileOutputStream o = new FileOutputStream(out)) { o.write(data); }
                uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
            }
            boolean share = call.getBoolean("share", false);
            if (share || call.getBoolean("open", true)) {
                Intent i = share ? new Intent(Intent.ACTION_SEND) : new Intent(Intent.ACTION_VIEW);
                if (share) { i.setType(mime); i.putExtra(Intent.EXTRA_STREAM, uri); } else i.setDataAndType(uri, mime);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                try { getActivity().startActivity(Intent.createChooser(i, name)); } catch (Exception ignored) {}
            }
            JSObject r = new JSObject();
            r.put("uri", uri.toString());
            r.put("name", name);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /**
     * smsForward({on, url, anon, email, password, agency}): LMIS's SMS codes
     * go to Adal Keep (SmsCodeReceiver). On asks Android for the SMS
     * permission once; the phone's online account is kept for the receiver.
     * smsForward({}) only says whether it is on: { on, allowed }.
     */
    /**
     * Send one SMS (a girl's status text, Amharic: Unicode, split into parts by Android) with this phone's SIM. Asks for the permission the first time.
     * { to, text } → { ok: true } or rejects with the reason ("permission", "no SIM", Android's own). Never called by itself: the page asks for the next
     * message of the agency's queue and passes it here.
     */
    @PluginMethod
    public void sendSms(PluginCall call) {
        String to = call.getString("to", ""), text = call.getString("text", "");
        if (to.isEmpty() || text.isEmpty()) { call.reject("empty"); return; }
        if (androidx.core.content.ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.SEND_SMS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            androidx.core.app.ActivityCompat.requestPermissions(getActivity(), new String[] { android.Manifest.permission.SEND_SMS }, 7005);
            call.reject("permission");
            return;
        }
        try {
            android.telephony.SmsManager sm = Build.VERSION.SDK_INT >= 31 ? getContext().getSystemService(android.telephony.SmsManager.class) : android.telephony.SmsManager.getDefault();
            java.util.ArrayList<String> parts = sm.divideMessage(text);
            sm.sendMultipartTextMessage(to, null, parts, null, null);
            JSObject r = new JSObject();
            r.put("ok", true);
            r.put("parts", parts.size());
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "could not send" : e.getMessage());
        }
    }

    @PluginMethod
    public void smsForward(PluginCall call) {
        android.content.SharedPreferences p = getContext().getSharedPreferences(SmsCodeReceiver.PREFS, Context.MODE_PRIVATE);
        if (call.getData().has("on")) {
            boolean on = call.getBoolean("on", false);
            android.content.SharedPreferences.Editor e = p.edit().putBoolean("on", on);
            if (on) {
                for (String k : new String[] { "url", "anon", "email", "password", "agency" }) e.putString(k, call.getString(k, ""));
                // The LMIS account(s) whose number is this phone's SIM: named with each code.
                e.putString("account", call.getString("account", ""));
                // The Adal number: codes of every agency go to Adal's router (off by default: an agency's own phone).
                e.putBoolean("all", call.getBoolean("all", false));
                e.putString("sim1", call.getString("sim1", ""));
                e.putString("sim2", call.getString("sim2", ""));
                if (androidx.core.content.ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.RECEIVE_SMS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    androidx.core.app.ActivityCompat.requestPermissions(getActivity(), new String[] { android.Manifest.permission.RECEIVE_SMS }, 7003);
                }
            } else {
                for (String k : new String[] { "url", "anon", "email", "password", "agency" }) e.remove(k);
            }
            e.apply();
        }
        JSObject r = new JSObject();
        r.put("on", p.getBoolean("on", false));
        r.put("account", p.getString("account", ""));
        r.put("all", p.getBoolean("all", false));
        r.put("sim1", p.getString("sim1", ""));
        r.put("sim2", p.getString("sim2", ""));
        r.put("allowed", androidx.core.content.ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.RECEIVE_SMS) == android.content.pm.PackageManager.PERMISSION_GRANTED);
        call.resolve(r);
    }

    private static AdalDiscoveryPlugin live = null;

    @Override
    public void load() { live = this; }

    /** False when the app is not running. */
    static boolean reply(int run, String text) {
        if (live == null) return false;
        com.getcapacitor.JSObject o = new com.getcapacitor.JSObject();
        o.put("run", run);
        o.put("text", text);
        live.notifyListeners("callReply", o, true);
        return true;
    }

    /**
     * Asks once for notifications. The phone does not listen in the background
     * any more (asked on 2026-11-09): no "listening" service, no lasting
     * notification — and one left running from an older version is stopped.
     */
    @PluginMethod
    public void startListening(PluginCall call) {
        Context c = getContext();
        if (Build.VERSION.SDK_INT >= 33 && androidx.core.content.ContextCompat.checkSelfPermission(c, android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            androidx.core.app.ActivityCompat.requestPermissions(getActivity(), new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, 7002);
        }
        c.stopService(new Intent(c, AdalWatchService.class));
        call.resolve();
    }

    @PluginMethod
    public void notifyCall(PluginCall call) {
        org.json.JSONArray choices = null;
        try { choices = call.getArray("choices"); } catch (Exception e) { /* none */ }
        AdalCalls.show(getContext(), call.getInt("run", 0), call.getString("title", "Adal Keep"), call.getString("body", ""),
            call.getString("image"), Boolean.TRUE.equals(call.getBoolean("asks", false)), call.getString("label"), choices,
            AdalCalls.goOf(call.getInt("profile", 0), call.getInt("run", 0)));
        Double at = call.getDouble("at");
        AdalNoticeJob.calledHere(getContext(), call.getInt("run", 0), call.getString("body", ""), at == null ? 0L : at.longValue());
        call.resolve();
    }

    @PluginMethod
    public void cancelCall(PluginCall call) {
        AdalCalls.cancel(getContext(), call.getInt("run", 0));
        call.resolve();
    }

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject r = new JSObject();
            r.put("versionCode", Build.VERSION.SDK_INT >= 28 ? (int) pi.getLongVersionCode() : pi.versionCode);
            r.put("versionName", pi.versionName);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /**
     * Update this app: download the newer APK from the PC and open Android's
     * installer ("Update?"). The first time, Android asks to allow installing
     * apps from Adal Keep. installUpdate({url}) → { started: true }
     */
    @PluginMethod
    public void installUpdate(final PluginCall call) {
        final String url = call.getString("url");
        if (url == null) { call.reject("no url"); return; }
        new Thread(() -> {
            try {
                Context ctx = getContext();
                if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
                    Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
                    allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(allow);
                    JSObject r = new JSObject();
                    r.put("started", false);
                    r.put("needsPermission", true);
                    call.resolve(r);
                    return;
                }
                File dir = new File(ctx.getExternalCacheDir(), "updates");
                dir.mkdirs();
                File apk = new File(dir, "adal-keep.apk");
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(60000);
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(install);
                JSObject r = new JSObject();
                r.put("started", true);
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        }).start();
    }

    private static InetAddress subnetBroadcast(WifiManager wifi) {
        try {
            if (wifi == null) return null;
            DhcpInfo d = wifi.getDhcpInfo();
            if (d == null || d.ipAddress == 0) return null;
            int mask = d.netmask != 0 ? d.netmask : 0x00FFFFFF;
            int bc = (d.ipAddress & mask) | ~mask;
            byte[] q = new byte[4];
            for (int k = 0; k < 4; k++) q[k] = (byte) ((bc >> (k * 8)) & 0xFF);
            return InetAddress.getByAddress(q);
        } catch (Exception e) {
            return null;
        }
    }
}
