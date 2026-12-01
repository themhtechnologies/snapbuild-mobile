package dev.snapbuild.nativeauth;

import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * Shows the app's own "cannot be reached" page, with Try again, in place of Android's error page when a page cannot be
 * loaded at all (no connection, unknown address, nothing answering). An answer from the app, whatever its status, is shown
 * as it is: a signed-out visit answers 401 with the sign-in page. That is why this is not Capacitor's server.errorPath,
 * which replaces those answers too.
 */
class OfflinePageClient extends BridgeWebViewClient {

    // Written by scripts/generate.mjs; Capacitor copies the web folder to assets/public.
    private static final String PAGE = "file:///android_asset/public/offline.html";

    OfflinePageClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        super.onReceivedError(view, request, error);
        // A picture or a request inside a page that fails is the page's business. The page itself never retries here.
        if (request.isForMainFrame() && !PAGE.equals(request.getUrl().toString())) view.loadUrl(PAGE);
    }
}
