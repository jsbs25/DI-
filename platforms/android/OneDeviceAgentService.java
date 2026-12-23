package com.earthone.app.deviceagent;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import androidx.core.app.NotificationCompat;

import com.earthone.app.MainActivity;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/**
 * Outbound-only Android device companion. It exposes only app launch,
 * browser navigation/search and non-sensitive device information.
 * Accessibility/global input is intentionally not implemented here.
 */
public final class OneDeviceAgentService extends Service {
    public static final String PREFS = "one_device_agent";
    public static final String ACTION_START = "com.earthone.app.deviceagent.START";
    public static final String ACTION_STOP = "com.earthone.app.deviceagent.STOP";
    public static final String EXTRA_CHALLENGE = "pairing_challenge";
    public static final String EXTRA_ORIGIN = "server_origin";
    public static final String EXTRA_DEVICE_NAME = "device_name";

    private static final String CHANNEL_ID = "one_device_agent";
    private static final int NOTIFICATION_ID = 27041;
    private static final String KEY_ALIAS = "one_device_agent_aes_v1";
    private static final String WS_PATH = "/ws/one-device-agent";
    private static final long HEARTBEAT_MS = 20_000L;
    private static final long RECONNECT_MS = 3_000L;
    private static final long COMMAND_MAX_TTL_MS = 15 * 60 * 1000L;
    private static final int MAX_RECEIPTS = 500;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private OkHttpClient client;
    private WebSocket socket;
    private String origin = "";
    private String challenge = "";
    private String deviceId = "";
    private String deviceName = "";
    private String credential = "";
    private boolean stopped = false;
    private boolean pairedThisRun = false;

    private final Runnable heartbeat = new Runnable() {
        @Override public void run() {
            if (stopped) return;
            if (socket != null) {
                JSONObject ping = new JSONObject();
                try {
                    ping.put("type", "device_heartbeat");
                    ping.put("deviceId", deviceId);
                    ping.put("sentAt", isoNow());
                    ping.put("health", "healthy");
                    ping.put("activeTaskIds", new JSONArray());
                    socket.send(ping.toString());
                } catch (JSONException ignored) { }
            }
            handler.postDelayed(this, HEARTBEAT_MS);
        }
    };

    private final Runnable reconnect = new Runnable() {
        @Override public void run() {
            if (!stopped) connect();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        client = new OkHttpClient.Builder()
                .pingInterval(20, TimeUnit.SECONDS)
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS)
                .build();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopAgent();
            return START_NOT_STICKY;
        }

        startForeground(NOTIFICATION_ID, buildNotification("正在准备连接…"));
        stopped = false;
        android.content.SharedPreferences prefs = prefs();

        if (intent != null) {
            String incomingOrigin = intent.getStringExtra(EXTRA_ORIGIN);
            if (incomingOrigin != null && !incomingOrigin.trim().isEmpty()) {
                origin = normalizeOrigin(incomingOrigin);
                prefs.edit().putString("server_origin", origin).apply();
            }
            String incomingChallenge = intent.getStringExtra(EXTRA_CHALLENGE);
            if (incomingChallenge != null) challenge = incomingChallenge.trim();
            String incomingName = intent.getStringExtra(EXTRA_DEVICE_NAME);
            if (incomingName != null && !incomingName.trim().isEmpty()) deviceName = incomingName.trim();
        }

        if (origin.isEmpty()) origin = prefs.getString("server_origin", "");
        if (deviceName.isEmpty()) deviceName = Build.MANUFACTURER + " " + Build.MODEL;
        deviceId = prefs.getString("device_id", "");
        if (deviceId.isEmpty()) {
            deviceId = "and_" + UUID.randomUUID().toString().replace("-", "");
            prefs.edit().putString("device_id", deviceId).apply();
        }
        credential = decrypt(prefs.getString("credential_enc", ""));
        if (socket != null) {
            setStatus(credential.isEmpty() ? "pairing" : "connected", !credential.isEmpty());
            return START_STICKY;
        }
        if (origin.isEmpty() || (credential.isEmpty() && challenge.isEmpty())) {
            setStatus("pairing_required", false);
            stopAgent();
            return START_NOT_STICKY;
        }

        setStatus(credential.isEmpty() ? "pairing" : "connecting", false);
        connect();
        return START_STICKY;
    }

    private void connect() {
        if (stopped || origin.isEmpty()) return;
        try {
            String wsUrl = origin.replaceFirst("^https://", "wss://")
                    .replaceFirst("^http://", "ws://") + WS_PATH;
            Request request = new Request.Builder().url(wsUrl).build();
            socket = client.newWebSocket(request, new WebSocketListener() {
                @Override
                public void onOpen(WebSocket webSocket, Response response) {
                    if (!credential.isEmpty()) {
                        JSONObject auth = new JSONObject();
                        try {
                            auth.put("type", "device_auth");
                            auth.put("deviceId", deviceId);
                            auth.put("credential", credential);
                            webSocket.send(auth.toString());
                            setStatus("authenticating", false);
                        } catch (JSONException ignored) { }
                    } else {
                        JSONObject pair = new JSONObject();
                        try {
                            pair.put("type", "device_pair");
                            pair.put("challenge", challenge);
                            pair.put("device", buildHello());
                            webSocket.send(pair.toString());
                            setStatus("pairing", false);
                        } catch (JSONException ignored) { }
                    }
                }

                @Override
                public void onMessage(WebSocket webSocket, String text) {
                    try {
                        JSONObject message = new JSONObject(text);
                        handleMessage(webSocket, message);
                    } catch (JSONException ignored) { }
                }

                @Override
                public void onMessage(WebSocket webSocket, ByteString bytes) {
                    onMessage(webSocket, bytes.utf8());
                }

                @Override
                public void onClosing(WebSocket webSocket, int code, String reason) {
                    webSocket.close(1000, null);
                }

                @Override
                public void onClosed(WebSocket webSocket, int code, String reason) {
                    if (code == 4004 || code == 4005 || code == 4006 || code == 4007 || code == 4008) {
                        stopped = true;
                        handler.removeCallbacks(heartbeat);
                        handler.removeCallbacks(reconnect);
                        if (code == 4006 || code == 4007 || code == 4008) {
                            prefs().edit().putString("credential_enc", "").apply();
                            credential = "";
                            deviceId = "and_" + UUID.randomUUID().toString().replace("-", "");
                            prefs().edit().putString("device_id", deviceId).apply();
                        }
                        setStatus(code == 4004 ? "pairing_expired" : "needs_repair", false);
                        stopForeground(true);
                        stopSelf();
                        return;
                    }
                    setStatus("offline", false);
                    if (!stopped) {
                        handler.removeCallbacks(reconnect);
                        handler.postDelayed(reconnect, RECONNECT_MS);
                    }
                }

                @Override
                public void onFailure(WebSocket webSocket, Throwable error, Response response) {
                    setStatus("offline", false);
                    if (!stopped) {
                        handler.removeCallbacks(reconnect);
                        handler.postDelayed(reconnect, RECONNECT_MS);
                    }
                }
            });
        } catch (Exception error) {
            setStatus("error", false);
            handler.postDelayed(reconnect, RECONNECT_MS);
        }
    }

    private void handleMessage(WebSocket webSocket, JSONObject message) throws JSONException {
        String type = message.optString("type");
        if ("device_paired".equals(type)) {
            if (!deviceId.equals(message.optString("deviceId"))) {
                stopAgent();
                return;
            }
            String newCredential = message.optString("credential");
            if (newCredential.length() < 40) {
                stopAgent();
                return;
            }
            String encryptedCredential = encrypt(newCredential);
            if (encryptedCredential.isEmpty()) {
                setStatus("secure_storage_failed", false);
                stopAgent();
                return;
            }
            credential = newCredential;
            prefs().edit().putString("credential_enc", encryptedCredential).apply();
            pairedThisRun = true;
            challenge = "";
            webSocket.send(buildHello().toString());
            setStatus("connected", true);
            handler.removeCallbacks(heartbeat);
            handler.postDelayed(heartbeat, HEARTBEAT_MS);
            return;
        }
        if ("device_auth_ack".equals(type) && message.optBoolean("ok")) {
            webSocket.send(buildHello().toString());
            setStatus("connected", true);
            handler.removeCallbacks(heartbeat);
            handler.postDelayed(heartbeat, HEARTBEAT_MS);
            return;
        }
        if ("device_ping".equals(type)) {
            JSONObject pong = new JSONObject();
            pong.put("type", "device_pong");
            pong.put("deviceId", deviceId);
            pong.put("sentAt", isoNow());
            webSocket.send(pong.toString());
            return;
        }
        if ("device_command".equals(type)) {
            handleCommand(webSocket, message);
        }
    }

    private JSONObject buildHello() throws JSONException {
        JSONObject hello = new JSONObject();
        hello.put("type", "device_hello");
        hello.put("protocolVersion", "1.0.0");
        hello.put("deviceId", deviceId);
        hello.put("deviceName", deviceName.length() > 100 ? deviceName.substring(0, 100) : deviceName);
        hello.put("platform", "android");
        int smallestWidth = getResources().getConfiguration().smallestScreenWidthDp;
        hello.put("deviceClass", smallestWidth >= 600 ? "tablet" : "phone");
        hello.put("appVersion", "0.1.0");
        JSONArray capabilities = new JSONArray();
        capabilities.put(capability("android.open_app", "Launch an installed app", "low", "launchable_app"));
        capabilities.put(capability("android.check_app", "Check an installed app", "read", "launchable_app"));
        capabilities.put(capability("android.open_url", "Open a web URL", "low", "external_browser_navigation"));
        capabilities.put(capability("android.real_browser_search", "Search the web", "low", "browser_navigation"));
        capabilities.put(capability("android.device_info", "Read basic device information", "read", "basic_device_info"));
        hello.put("capabilities", capabilities);
        return hello;
    }

    private JSONObject capability(String id, String label, String risk, String scope) throws JSONException {
        JSONObject item = new JSONObject();
        item.put("id", id);
        item.put("label", label);
        item.put("version", "1");
        item.put("status", "ready");
        item.put("risk", risk);
        item.put("permission", new JSONObject().put("state", "not_required"));
        item.put("requiresApproval", false);
        item.put("dataScopes", new JSONArray().put(scope));
        return item;
    }

    private void handleCommand(WebSocket webSocket, JSONObject command) {
        String commandId = command.optString("commandId");
        String taskId = command.optString("taskId");
        String idempotencyKey = command.optString("idempotencyKey");
        String capabilityId = command.optString("capabilityId");
        String targetDevice = command.optString("deviceId");
        JSONObject args = command.optJSONObject("args");
        if (args == null) args = new JSONObject();

        if (commandId.length() < 8 || idempotencyKey.length() < 8 ||
                !deviceId.equals(targetDevice) || args.toString().getBytes(StandardCharsets.UTF_8).length > 64 * 1024) {
            sendReceipt(webSocket, receipt(command, "blocked", "设备命令格式或目标设备不匹配。", false));
            return;
        }
        long expiresAt = parseIso(command.optString("expiresAt"));
        long issuedAt = parseIso(command.optString("issuedAt"));
        long now = System.currentTimeMillis();
        if (issuedAt <= 0 || expiresAt <= now || expiresAt <= issuedAt ||
                expiresAt - issuedAt > COMMAND_MAX_TTL_MS || issuedAt > now + 60_000) {
            sendReceipt(webSocket, receipt(command, "expired", "设备命令已过期或超出允许时间窗口。", false));
            return;
        }

        String fingerprint = sha256(taskId + "|" + capabilityId + "|" + args.toString());
        String receiptStoreKey = deviceId + ":" + idempotencyKey;
        String encryptedReceipts = prefs().getString("receipts_enc", "");
        if (!encryptedReceipts.isEmpty() && decrypt(encryptedReceipts).isEmpty()) {
            sendReceipt(webSocket, receipt(command, "blocked", "本机加密回执缓存无法解密；为防止重复执行，本次命令已停止。", false));
            return;
        }
        JSONObject cached = readReceipts().optJSONObject(receiptStoreKey);
        if (cached != null) {
            String priorFingerprint = cached.optString("fingerprint");
            if (!fingerprint.equals(priorFingerprint)) {
                sendReceipt(webSocket, receipt(command, "blocked", "同一幂等键被用于不同命令，已拒绝重放。", false));
                return;
            }
            JSONObject priorReceipt = cached.optJSONObject("receipt");
            if (priorReceipt != null) webSocket.send(priorReceipt.toString());
            return;
        }

        // Persist an uncertainty marker before side effects. If Android kills this
        // service between execution and the final receipt, the same idempotency key
        // will not execute again automatically after restart.
        JSONObject inProgress = receipt(command, "blocked", "命令执行状态尚未确认；为避免重复操作，ONE 不会自动重放。请先检查设备状态。", false);
        if (!cacheReceipt(receiptStoreKey, fingerprint, inProgress)) {
            sendReceipt(webSocket, receipt(command, "blocked", "无法安全保存本机回执，命令未执行。", false));
            return;
        }

        try {
            ActionResult result = executeCapability(capabilityId, args);
            String status = result.ok ? "completed_unverified" : (result.unsupported ? "unsupported" : "failed");
            JSONObject finalReceipt = receipt(command, status, result.summary, false);
            JSONObject evidence = new JSONObject();
            evidence.put("kind", "system_receipt");
            evidence.put("observedAt", isoNow());
            evidence.put("summary", "Android 系统接口返回操作回执；最终状态尚未独立验证。");
            finalReceipt.put("evidence", new JSONArray().put(evidence));
            if (!cacheReceipt(receiptStoreKey, fingerprint, finalReceipt)) {
                sendReceipt(webSocket, inProgress);
                return;
            }
            webSocketSend(webSocket, finalReceipt);
        } catch (Exception error) {
            JSONObject finalReceipt = receipt(command, "failed", "Android 本机操作未能完成。", false);
            if (cacheReceipt(receiptStoreKey, fingerprint, finalReceipt)) sendReceipt(webSocket, finalReceipt);
            else sendReceipt(webSocket, inProgress);
        }
    }

    private ActionResult executeCapability(String capabilityId, JSONObject args) {
        if ("android.device_info".equals(capabilityId)) {
            return new ActionResult(true, false, "Android " + Build.VERSION.RELEASE + " · " + Build.MANUFACTURER + " " + Build.MODEL);
        }
        if ("android.check_app".equals(capabilityId)) {
            String appName = bounded(args.optString("appName", args.optString("name", "")), 100);
            if (appName.isEmpty()) return new ActionResult(false, false, "需要提供应用名称。");
            ResolveInfo match = findLaunchableApp(appName);
            return new ActionResult(true, false, match == null ? "未找到名称完全匹配的已安装应用。" : "已找到对应应用。");
        }
        if ("android.open_app".equals(capabilityId)) {
            String appName = bounded(args.optString("appName", args.optString("name", "")), 100);
            if (appName.isEmpty()) return new ActionResult(false, false, "需要提供应用名称。");
            ResolveInfo match = findLaunchableApp(appName);
            if (match == null) return new ActionResult(false, false, "未找到名称完全匹配的已安装应用。");
            String packageName = match.activityInfo.packageName;
            Intent launch = getPackageManager().getLaunchIntentForPackage(packageName);
            if (launch == null) return new ActionResult(false, false, "该应用没有可启动的入口。");
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(launch);
            return new ActionResult(true, false, "Android 已向系统提交启动应用请求。");
        }
        if ("android.open_url".equals(capabilityId)) {
            String raw = bounded(args.optString("url", ""), 2000);
            Uri uri = Uri.parse(raw);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.US);
            if (raw.isEmpty() || (!"https".equals(scheme) && !"http".equals(scheme)) ||
                    uri.getUserInfo() != null) {
                return new ActionResult(false, false, "只允许打开普通 HTTP/HTTPS 网页地址。");
            }
            Intent view = new Intent(Intent.ACTION_VIEW, uri);
            view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (view.resolveActivity(getPackageManager()) == null) {
                return new ActionResult(false, false, "系统没有可用的浏览器应用。");
            }
            startActivity(view);
            return new ActionResult(true, false, "Android 已向系统提交网页打开请求。");
        }
        if ("android.real_browser_search".equals(capabilityId)) {
            String query = bounded(args.optString("query", ""), 500);
            if (query.isEmpty()) return new ActionResult(false, false, "需要提供搜索内容。");
            String engine = args.optString("engine", "google").toLowerCase(Locale.US);
            String base;
            if ("youtube".equals(engine)) base = "https://www.youtube.com/results?search_query=";
            else if ("bing".equals(engine)) base = "https://www.bing.com/search?q=";
            else base = "https://www.google.com/search?q=";
            Uri uri = Uri.parse(base + Uri.encode(query));
            Intent view = new Intent(Intent.ACTION_VIEW, uri);
            view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (view.resolveActivity(getPackageManager()) == null) {
                return new ActionResult(false, false, "系统没有可用的浏览器应用。");
            }
            startActivity(view);
            return new ActionResult(true, false, "Android 已提交浏览器搜索请求。");
        }
        return new ActionResult(false, true, "此 Android 设备代理尚未实现该能力。");
    }

    private ResolveInfo findLaunchableApp(String appName) {
        Intent query = new Intent(Intent.ACTION_MAIN);
        query.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = getPackageManager().queryIntentActivities(query, 0);
        String needle = appName.trim().toLowerCase(Locale.ROOT);
        ResolveInfo exact = null;
        for (ResolveInfo info : apps) {
            CharSequence label = info.loadLabel(getPackageManager());
            if (label != null && label.toString().trim().toLowerCase(Locale.ROOT).equals(needle)) {
                exact = info;
                break;
            }
        }
        return exact;
    }

    private JSONObject receipt(JSONObject command, String status, String summary, boolean verified) {
        JSONObject result = new JSONObject();
        try {
            result.put("type", "device_command_receipt");
            result.put("deviceId", deviceId);
            result.put("commandId", command.optString("commandId"));
            result.put("taskId", command.optString("taskId"));
            result.put("idempotencyKey", command.optString("idempotencyKey"));
            result.put("capabilityId", command.optString("capabilityId"));
            result.put("status", status);
            result.put("startedAt", isoNow());
            result.put("finishedAt", isoNow());
            result.put("summary", bounded(summary, 400));
            result.put("verified", verified);
            result.put("evidence", new JSONArray());
        } catch (JSONException ignored) { }
        return result;
    }

    private void sendReceipt(WebSocket ws, JSONObject value) {
        webSocketSend(ws, value);
    }
    private void webSocketSend(WebSocket ws, JSONObject value) {
        if (ws != null) ws.send(value.toString());
    }

    private synchronized JSONObject readReceipts() {
        String encrypted = prefs().getString("receipts_enc", "");
        String json = decrypt(encrypted);
        try { return json.isEmpty() ? new JSONObject() : new JSONObject(json); }
        catch (JSONException error) { return new JSONObject(); }
    }

    private synchronized boolean cacheReceipt(String key, String fingerprint, JSONObject receipt) {
        JSONObject receipts = readReceipts();
        try {
            receipts.put(key, new JSONObject().put("fingerprint", fingerprint).put("receipt", receipt));
            if (receipts.length() > MAX_RECEIPTS) {
                JSONArray keys = receipts.names();
                if (keys != null) {
                    for (int i = 0; i < keys.length() - MAX_RECEIPTS; i++) {
                        receipts.remove(keys.optString(i));
                    }
                }
            }
            String encrypted = encrypt(receipts.toString());
            if (encrypted.isEmpty()) return false;
            prefs().edit().putString("receipts_enc", encrypted).commit();
            return true;
        } catch (JSONException ignored) {
            return false;
        }
    }

    private void setStatus(String status, boolean connected) {
        prefs().edit().putString("status", status).putBoolean("connected", connected).apply();
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null && !stopped) {
            manager.notify(NOTIFICATION_ID, buildNotification(
                    connected ? "已连接 ONE · 设备代理运行中" : "ONE 设备代理 · " + status
            ));
        }
    }

    private android.content.SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private String normalizeOrigin(String raw) {
        String value = raw == null ? "" : raw.trim().replaceAll("/+$", "");
        if (!value.matches("^https://[A-Za-z0-9.-]+(?::[0-9]+)?$")) return "";
        return value;
    }

    private String bounded(String value, int max) {
        if (value == null) return "";
        String clean = value.replaceAll("[\\r\\n\\u0000-\\u001f]", "").trim();
        return clean.length() > max ? clean.substring(0, max) : clean;
    }

    private long parseIso(String value) {
        if (value == null || value.isEmpty()) return -1;
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        try {
            Date date = format.parse(value);
            return date == null ? -1 : date.getTime();
        } catch (ParseException error) {
            return -1;
        }
    }

    private String isoNow() {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date());
    }

    private String sha256(String value) {
        try {
            java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
            byte[] bytes = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (byte b : bytes) out.append(String.format(Locale.US, "%02x", b));
            return out.toString();
        } catch (Exception error) { return ""; }
    }

    private synchronized SecretKey getOrCreateKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key existing = store.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(
                android.security.keystore.KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new android.security.keystore.KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                android.security.keystore.KeyProperties.PURPOSE_ENCRYPT |
                        android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    private String encrypt(String plaintext) {
        if (plaintext == null || plaintext.isEmpty()) return "";
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
            byte[] iv = cipher.getIV();
            byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            return android.util.Base64.encodeToString(iv, android.util.Base64.NO_WRAP) + ":" +
                    android.util.Base64.encodeToString(ciphertext, android.util.Base64.NO_WRAP);
        } catch (Exception error) {
            return "";
        }
    }

    private String decrypt(String envelope) {
        if (envelope == null || envelope.isEmpty()) return "";
        try {
            String[] pieces = envelope.split(":", 2);
            if (pieces.length != 2) return "";
            byte[] iv = android.util.Base64.decode(pieces[0], android.util.Base64.NO_WRAP);
            byte[] ciphertext = android.util.Base64.decode(pieces[1], android.util.Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
        } catch (Exception error) {
            return "";
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID, "ONE 设备代理", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("显示 ONE 设备代理的连接状态。");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
    }

    private Notification buildNotification(String content) {
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent pending = PendingIntent.getActivity(
                this, 0, open,
                (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                        ? PendingIntent.FLAG_IMMUTABLE : 0) | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle("ONE Device Agent")
                .setContentText(content)
                .setContentIntent(pending)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .build();
    }

    private void stopAgent() {
        stopped = true;
        handler.removeCallbacks(heartbeat);
        handler.removeCallbacks(reconnect);
        if (socket != null) {
            try { socket.close(1000, "Stopped by owner"); } catch (Exception ignored) { }
            socket = null;
        }
        setStatus("stopped", false);
        stopForeground(true);
        stopSelf();
    }

    @Override
    public void onTimeout(int startId, int foregroundServiceType) {
        stopAgent();
    }

    @Override
    public void onDestroy() {
        stopped = true;
        handler.removeCallbacks(heartbeat);
        handler.removeCallbacks(reconnect);
        if (socket != null) socket.cancel();
        if (client != null) client.dispatcher().executorService().shutdown();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private static final class ActionResult {
        final boolean ok;
        final boolean unsupported;
        final String summary;
        ActionResult(boolean ok, boolean unsupported, String summary) {
            this.ok = ok;
            this.unsupported = unsupported;
            this.summary = summary;
        }
    }
}
