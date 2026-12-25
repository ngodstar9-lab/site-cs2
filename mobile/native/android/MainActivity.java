package com.mazesta.astral;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DesktopBridgePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
