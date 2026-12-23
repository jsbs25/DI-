package com.earthone.app.deviceagent;

import android.content.Context;
import android.content.Intent;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "OneDeviceAgent")
public class OneDeviceAgentPlugin extends Plugin {
    @PluginMethod
    public void pair(PluginCall call) {
        String challenge = call.getString("challenge");
        String origin = call.getString("serverOrigin");
        String deviceName = call.getString("deviceName");
        if (origin == null || origin.trim().isEmpty()) origin = "https://www.xn--dqry4os3s3gb.com";
        if (deviceName == null || deviceName.trim().isEmpty()) deviceName = Build.MODEL;

        if (challenge == null || challenge.trim().isEmpty() || challenge.length() > 256) {
            call.reject("需要有效的一次性配对码。");
            return;
        }
        if (origin == null || !origin.matches("^https://[A-Za-z0-9.-]+(?::[0-9]+)?$")) {
            call.reject("设备代理只接受安全的 HTTPS 网站地址。");
            return;
        }

        Context context = getContext().getApplicationContext();
        Intent intent = new Intent(context, OneDeviceAgentService.class);
        intent.setAction(OneDeviceAgentService.ACTION_START);
        intent.putExtra(OneDeviceAgentService.EXTRA_CHALLENGE, challenge.trim());
        intent.putExtra(OneDeviceAgentService.EXTRA_ORIGIN, origin);
        intent.putExtra(OneDeviceAgentService.EXTRA_DEVICE_NAME,
                deviceName == null ? Build.MODEL : deviceName.trim());

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("status", "starting");
            result.put("message", "Android 设备代理已启动，正在与 ONE 配对。");
            call.resolve(result);
        } catch (Exception error) {
            call.reject("无法启动 Android 设备代理，请确认系统没有限制后台服务。", error);
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context context = getContext();
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("status", context.getSharedPreferences(
                OneDeviceAgentService.PREFS, Context.MODE_PRIVATE
        ).getString("status", "stopped"));
        result.put("connected", context.getSharedPreferences(
                OneDeviceAgentService.PREFS, Context.MODE_PRIVATE
        ).getBoolean("connected", false));
        result.put("deviceId", context.getSharedPreferences(
                OneDeviceAgentService.PREFS, Context.MODE_PRIVATE
        ).getString("device_id", ""));
        result.put("paired", !context.getSharedPreferences(
                OneDeviceAgentService.PREFS, Context.MODE_PRIVATE
        ).getString("credential_enc", "").isEmpty());
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context context = getContext().getApplicationContext();
        Intent intent = new Intent(context, OneDeviceAgentService.class);
        intent.setAction(OneDeviceAgentService.ACTION_STOP);
        try {
            context.startService(intent);
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("status", "stopping");
            call.resolve(result);
        } catch (Exception error) {
            context.stopService(new Intent(context, OneDeviceAgentService.class));
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("status", "stopped");
            call.resolve(result);
        }
    }
}
