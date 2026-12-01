package dev.snapbuild.nativeauth;

import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.view.Window;
import android.webkit.CookieManager;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Sign-in for an app shown in the web view: the page's own sign-in navigation is caught, the person signs in in a Custom Tab,
 * and Android hands the https return address (an App Link the server's assetlinks.json vouches for) to this app only. The
 * app's own session cookie is then set in the web view. Nothing from the page is trusted: the address, the return path and
 * the code are all checked here.
 */
@CapacitorPlugin(name = "NativeAuth")
public class NativeAuthPlugin extends Plugin {

    private static final String RETURN_PATH = "/auth/native/return";

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private volatile String verifier;
    private volatile String returnTo = "/";
    private volatile PluginCall pending;

    // Runs before the web view loads anything, so the first page is covered too.
    @Override
    public void load() {
        bridge.setWebViewClient(new OfflinePageClient(bridge));
    }

    // Capacitor 8.6.3 keeps the top and bottom bar style it chose at launch, so after the phone switched between light and
    // dark with the app open, the icons stayed the old colour (faint on the new background). Posted, to run after
    // Capacitor's own handler.
    @Override
    protected void handleOnConfigurationChanged(Configuration config) {
        super.handleOnConfigurationChanged(config);
        final boolean lightBars = (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_YES;
        final Window window = getActivity().getWindow();
        window.getDecorView().post(() -> {
            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
            bars.setAppearanceLightStatusBars(lightBars);
            bars.setAppearanceLightNavigationBars(lightBars);
        });
    }

    // The app's sign-in page is where a signed-out visit ends up (the server redirects to /auth/login). Catch it, and sign in natively.
    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        if (!NativeAuthLogic.isLogin(url, serverUri())) return null;
        final String ret = NativeAuthLogic.safeReturn(url.getQueryParameter("return"));
        getActivity().runOnUiThread(() -> begin(ret, null));
        return true;
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        final String ret = NativeAuthLogic.safeReturn(call.getString("returnTo"));
        bridge.saveCall(call);
        getActivity().runOnUiThread(() -> begin(ret, call));
    }

    private Uri serverUri() {
        return Uri.parse(getBridge().getServerUrl());
    }

    private void begin(String ret, PluginCall call) {
        try {
            Uri server = serverUri();
            // A newer sign-in replaces an older one that was closed without coming back (Android does not tell us).
            verifier = NativeAuthLogic.randomVerifier();
            returnTo = ret;
            pending = call;
            Uri start = server.buildUpon().path("/auth/login").clearQuery().appendQueryParameter("native", "1").appendQueryParameter("challenge", NativeAuthLogic.challengeOf(verifier)).build();
            notifyListeners("signInStarted", new JSObject());
            new CustomTabsIntent.Builder().build().launchUrl(getActivity(), start);
        } catch (Exception e) {
            fail("The sign-in could not open.");
        }
    }

    // The return address arrives as a new intent: https://<app address>/auth/native/return?code=...
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        final String v = verifier;
        if (data == null || v == null || !RETURN_PATH.equals(data.getPath())) return;
        final Uri server = serverUri();
        if (server.getHost() == null || !server.getHost().equals(data.getHost())) return;
        final String code = data.getQueryParameter("code");
        if (code == null || code.isEmpty() || code.length() > 4096) {
            fail("The sign-in did not come back with a code.");
            return;
        }
        verifier = null; // one code, one try
        exchange(server, code, v, returnTo);
    }

    // The code becomes the app's own session: the answer's Set-Cookie goes into the web view's cookie store, nowhere else.
    private void exchange(final Uri server, final String code, final String v, final String ret) {
        io.execute(() -> {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(server.buildUpon().path("/auth/native/exchange").build().toString()).openConnection();
                c.setRequestMethod("POST");
                c.setConnectTimeout(15000);
                c.setReadTimeout(20000);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setRequestProperty("Origin", NativeAuthLogic.origin(server));
                JSObject body = new JSObject();
                body.put("code", code);
                body.put("verifier", v);
                try (OutputStream os = c.getOutputStream()) {
                    os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                if (c.getResponseCode() != 200) throw new IOException("exchange " + c.getResponseCode());
                CookieManager cookies = CookieManager.getInstance();
                int set = 0;
                for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
                    if (h.getKey() == null || !"set-cookie".equalsIgnoreCase(h.getKey())) continue;
                    for (String value : h.getValue()) {
                        cookies.setCookie(NativeAuthLogic.origin(server), value);
                        set++;
                    }
                }
                if (set == 0) throw new IOException("no session cookie");
                cookies.flush();
                final String target = NativeAuthLogic.origin(server) + NativeAuthLogic.safeReturn(ret);
                getActivity().runOnUiThread(() -> {
                    getBridge().getWebView().loadUrl(target);
                    notifyListeners("signedIn", new JSObject());
                    PluginCall call = pending;
                    pending = null;
                    if (call != null) {
                        call.resolve();
                        bridge.releaseCall(call);
                    }
                });
            } catch (Exception e) {
                getActivity().runOnUiThread(() -> fail("The sign-in did not complete. Try again."));
            } finally {
                if (c != null) c.disconnect();
            }
        });
    }

    private void fail(String message) {
        JSObject o = new JSObject();
        o.put("message", message);
        notifyListeners("signInFailed", o);
        PluginCall call = pending;
        pending = null;
        if (call != null) {
            call.reject(message);
            bridge.releaseCall(call);
        }
    }
}
