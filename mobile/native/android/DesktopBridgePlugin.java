package com.mazesta.astral;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DesktopBridge")
public class DesktopBridgePlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        String pairingCode = call.getString("pairingCode", "");
        String deviceName = call.getString("deviceName", "MAZESTA Android");
        String view = call.getString("view", "app");
        String studyTab = call.getString("studyTab", "overview");

        if (!DesktopBridgeActivity.isAllowedBaseUrl(url)) {
            call.reject("آدرس امن رایانه معتبر نیست.");
            return;
        }
        if (!pairingCode.isEmpty() && !pairingCode.matches("[0-9]{9}")) {
            call.reject("کد اتصال باید دقیقاً ۹ رقم باشد.");
            return;
        }
        if (deviceName == null || deviceName.length() > 64) {
            call.reject("نام دستگاه معتبر نیست.");
            return;
        }
        if (!view.equals("app") && !view.equals("study") && !view.equals("agent-files")) {
            call.reject("بخش درخواستی معتبر نیست.");
            return;
        }
        String[] allowedStudyTabs = {
            "overview", "planner", "flashcards", "practice", "notes", "progress", "focus",
            "tutor", "library", "exam", "curriculum", "adaptive", "roadmap", "homework",
            "projects", "vocabulary", "formulas", "reading", "labs", "presentations",
            "mathlab", "conceptmaps", "examplans", "habits", "portfolio", "studentplus", "parents"
        };
        boolean validStudyTab = false;
        for (String item : allowedStudyTabs) {
            if (item.equals(studyTab)) { validStudyTab = true; break; }
        }
        if (view.equals("study") && !validStudyTab) {
            call.reject("بخش آموزشی درخواستی معتبر نیست.");
            return;
        }

        Intent intent = new Intent(getContext(), DesktopBridgeActivity.class);
        intent.putExtra(DesktopBridgeActivity.EXTRA_BASE_URL, url);
        intent.putExtra(DesktopBridgeActivity.EXTRA_PAIRING_CODE, pairingCode);
        intent.putExtra(DesktopBridgeActivity.EXTRA_DEVICE_NAME, deviceName);
        intent.putExtra(DesktopBridgeActivity.EXTRA_VIEW, view);
        intent.putExtra(DesktopBridgeActivity.EXTRA_STUDY_TAB, studyTab);
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(intent);
                call.resolve();
            } catch (Exception error) {
                call.reject("باز کردن فضای کاری رایانه انجام نشد.");
            }
        });
    }
}
