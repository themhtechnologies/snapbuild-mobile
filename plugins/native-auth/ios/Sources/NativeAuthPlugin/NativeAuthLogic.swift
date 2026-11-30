import Foundation
import CryptoKit
import Security

/// The parts of the sign-in that do not touch the screen: the PKCE pair, which navigations are "sign in", and what a return address must look like.
enum NativeAuthLogic {
    static func base64url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// 32 random bytes as base64url: 43 characters, which is what the server's verifier check wants.
    static func randomVerifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        if status != errSecSuccess { bytes = (0..<32).map { _ in UInt8.random(in: 0...255) } }
        return base64url(Data(bytes))
    }

    static func challenge(of verifier: String) -> String {
        base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    /// The app's own sign-in page on its own address, not the start of a native sign-in (which carries `native`).
    static func isLogin(_ url: URL, server: URL) -> Bool {
        guard url.scheme == server.scheme, url.host == server.host, url.port == server.port, url.path == "/auth/login" else { return false }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return !items.contains { $0.name == "native" }
    }

    static func returnParameter(of url: URL) -> String? {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "return" }?.value
    }

    /// After sign-in the web view goes to a path on this app, never anywhere else.
    static func safeReturn(_ raw: String?) -> String {
        guard let raw = raw, raw.hasPrefix("/"), !raw.hasPrefix("//") else { return "/" }
        if raw.unicodeScalars.contains(where: { $0.value <= 0x20 || $0.value == 0x7f || $0 == "\\" }) { return "/" }
        return raw
    }

    static func code(from url: URL?) -> String? {
        guard let url = url,
              let code = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "code" })?.value,
              !code.isEmpty, code.count <= 4096 else { return nil }
        return code
    }

    static func origin(of url: URL) -> String {
        var s = "\(url.scheme ?? "https")://\(url.host ?? "")"
        if let port = url.port { s += ":\(port)" }
        return s
    }
}
