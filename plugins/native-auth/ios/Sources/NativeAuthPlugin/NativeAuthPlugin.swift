import Foundation
import UIKit
import WebKit
import Capacitor
import AuthenticationServices

/// Sign-in for an app shown in the web view: the page's own sign-in navigation is caught, the person signs in in the system
/// browser (ASWebAuthenticationSession, https callback on iOS 17.4 and later, so only this app receives the return), and the
/// app's own session cookie is set in the web view. Nothing from the page is trusted: the address, the return path and the
/// code are all checked here.
@objc(NativeAuthPlugin)
public class NativeAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "NativeAuthPlugin"
    public let jsName = "NativeAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise)
    ]

    private var session: ASWebAuthenticationSession?
    private var busy = false

    // MARK: the page asks to sign in

    /// The app's sign-in page is where a signed-out visit ends up (the server redirects to /auth/login). Catch it, and sign in natively.
    public override func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url,
              let server = bridge?.config.serverURL,
              NativeAuthLogic.isLogin(url, server: server) else { return nil }
        if let frame = navigationAction.targetFrame, !frame.isMainFrame { return nil }
        let returnTo = NativeAuthLogic.safeReturn(NativeAuthLogic.returnParameter(of: url))
        DispatchQueue.main.async { [weak self] in self?.begin(returnTo: returnTo, call: nil) }
        return true
    }

    @objc func signIn(_ call: CAPPluginCall) {
        let returnTo = NativeAuthLogic.safeReturn(call.getString("returnTo"))
        DispatchQueue.main.async { [weak self] in self?.begin(returnTo: returnTo, call: call) }
    }

    // MARK: the browser

    private func begin(returnTo: String, call: CAPPluginCall?) {
        guard !busy else { call?.reject("A sign-in is already open."); return }
        guard let server = bridge?.config.serverURL, let host = server.host,
              var parts = URLComponents(url: server, resolvingAgainstBaseURL: false) else {
            call?.reject("The app has no address to sign in to.")
            return
        }
        let verifier = NativeAuthLogic.randomVerifier()
        parts.path = "/auth/login"
        parts.queryItems = [
            URLQueryItem(name: "native", value: "1"),
            URLQueryItem(name: "challenge", value: NativeAuthLogic.challenge(of: verifier))
        ]
        guard let start = parts.url else { call?.reject("Could not build the sign-in address."); return }

        let handler: ASWebAuthenticationSession.CompletionHandler = { [weak self] callback, error in
            DispatchQueue.main.async {
                self?.finish(callback: callback, error: error, verifier: verifier, returnTo: returnTo, server: server, call: call)
            }
        }
        var made: ASWebAuthenticationSession?
        if let scheme = getConfig().getString("callbackScheme") {
            // Local tests only (the build refuses it for a release): a custom scheme needs no associated domain.
            made = ASWebAuthenticationSession(url: start, callbackURLScheme: scheme, completionHandler: handler)
        } else if #available(iOS 17.4, *) {
            made = ASWebAuthenticationSession(url: start, callback: .https(host: host, path: "/auth/native/return"), completionHandler: handler)
        }
        guard let started = made else { call?.reject("Signing in needs iOS 17.4 or later."); return }
        started.presentationContextProvider = self
        // Shared with Safari, so a returning person taps through instead of typing a password again.
        started.prefersEphemeralWebBrowserSession = false
        busy = true
        session = started
        notifyListeners("signInStarted", data: [:])
        if !started.start() {
            busy = false
            session = nil
            notifyListeners("signInFailed", data: ["message": "The sign-in could not open."])
            call?.reject("The sign-in could not open.")
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    private func finish(callback: URL?, error: Error?, verifier: String, returnTo: String, server: URL, call: CAPPluginCall?) {
        session = nil
        if let error = error {
            busy = false
            let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
            notifyListeners(cancelled ? "signInCancelled" : "signInFailed", data: ["message": error.localizedDescription])
            call?.reject(cancelled ? "cancelled" : error.localizedDescription)
            return
        }
        guard let code = NativeAuthLogic.code(from: callback) else {
            busy = false
            notifyListeners("signInFailed", data: ["message": "The sign-in did not come back with a code."])
            call?.reject("The sign-in did not come back with a code.")
            return
        }
        exchange(code: code, verifier: verifier, returnTo: returnTo, server: server, call: call)
    }

    // MARK: the code becomes the app's own session

    private func exchange(code: String, verifier: String, returnTo: String, server: URL, call: CAPPluginCall?) {
        var request = URLRequest(url: server.appendingPathComponent("auth/native/exchange"))
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(NativeAuthLogic.origin(of: server), forHTTPHeaderField: "Origin")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["code": code, "verifier": verifier])
        // Its own cookie jar: the answer's Set-Cookie goes into the web view below, nowhere else.
        URLSession(configuration: .ephemeral).dataTask(with: request) { [weak self] _, response, error in
            DispatchQueue.main.async {
                self?.exchanged(response: response as? HTTPURLResponse, error: error, returnTo: returnTo, server: server, call: call)
            }
        }.resume()
    }

    private func exchanged(response: HTTPURLResponse?, error: Error?, returnTo: String, server: URL, call: CAPPluginCall?) {
        func fail(_ message: String) {
            busy = false
            notifyListeners("signInFailed", data: ["message": message])
            call?.reject(message)
        }
        guard error == nil, let http = response, http.statusCode == 200 else { return fail("The sign-in did not complete. Try again.") }
        let headers = http.allHeaderFields.reduce(into: [String: String]()) { if let k = $1.key as? String, let v = $1.value as? String { $0[k] = v } }
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: headers, for: server)
        guard !cookies.isEmpty, let webView = bridge?.webView else { return fail("The sign-in did not complete. Try again.") }
        let store = webView.configuration.websiteDataStore.httpCookieStore
        let group = DispatchGroup()
        for cookie in cookies {
            group.enter()
            store.setCookie(cookie) { group.leave() }
        }
        group.notify(queue: .main) { [weak self] in
            guard let self = self else { return }
            self.busy = false
            if let target = URL(string: NativeAuthLogic.safeReturn(returnTo), relativeTo: server)?.absoluteURL {
                webView.load(URLRequest(url: target))
            }
            self.notifyListeners("signedIn", data: [:])
            call?.resolve()
        }
    }
}
