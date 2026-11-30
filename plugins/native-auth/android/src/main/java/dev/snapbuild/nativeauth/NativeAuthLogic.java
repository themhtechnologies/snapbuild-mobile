package dev.snapbuild.nativeauth;

import android.net.Uri;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;

/** The parts of the sign-in that do not touch the screen: the PKCE pair, which navigations are "sign in", and what a return address must look like. */
final class NativeAuthLogic {

    private NativeAuthLogic() {}

    static String base64url(byte[] data) {
        return Base64.encodeToString(data, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    /** 32 random bytes as base64url: 43 characters, which is what the server's verifier check wants. */
    static String randomVerifier() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return base64url(bytes);
    }

    static String challengeOf(String verifier) throws Exception {
        return base64url(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.UTF_8)));
    }

    /** The app's own sign-in page on its own address, not the start of a native sign-in (which carries `native`). */
    static boolean isLogin(Uri url, Uri server) {
        if (url == null || server == null) return false;
        if (!safeEquals(url.getScheme(), server.getScheme()) || !safeEquals(url.getHost(), server.getHost()) || url.getPort() != server.getPort()) return false;
        if (!"/auth/login".equals(url.getPath())) return false;
        return url.getQueryParameter("native") == null;
    }

    /** After sign-in the web view goes to a path on this app, never anywhere else. */
    static String safeReturn(String raw) {
        if (raw == null || !raw.startsWith("/") || raw.startsWith("//")) return "/";
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c <= 0x20 || c == 0x7f || c == '\\') return "/";
        }
        return raw;
    }

    static String origin(Uri url) {
        return url.getScheme() + "://" + url.getAuthority();
    }

    private static boolean safeEquals(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }
}
