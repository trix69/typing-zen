import UIKit
import WebKit
import AuthenticationServices
import CryptoKit

/// Typing Zen for iPhone and iPad: the whole app is the bundled web/index.html (tools/bundle.py, made into a page by
/// iOS/prepare_web.sh), opened from the app bundle, so it starts without the network. Progress stays in this app's
/// web storage. Google sign-in is native (GoogleSignIn below): Google refuses its sign-in page inside a web view.
final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var web: WKWebView!
    private let google = GoogleSignIn()
    private let apple = AppleSignIn()

    /* messages from the page: {google: true} signs in with Google and answers window.TZGoogle({token} | {cancel} | {error}) */
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any] else { return }
        if let id = m["storeVersion"] as? String { storeVersion(id); return }
        if m["apple"] as? Bool == true {
            apple.start(from: view.window) { [weak self] r in
                #if DEBUG
                NSLog("TZ apple: %@", r.keys.sorted().joined(separator: ","))
                #endif
                self?.web.callAsyncJavaScript("window.TZApple && window.TZApple(r)", arguments: ["r": r], in: nil, in: .page) { _ in }
            }
            return
        }
        if m["google"] as? Bool == true {
            google.start(from: view.window) { [weak self] r in
                #if DEBUG
                NSLog("TZ google: %@", r.keys.sorted().joined(separator: ","))
                #endif
                self?.web.callAsyncJavaScript("window.TZGoogle && window.TZGoogle(r)", arguments: ["r": r], in: nil, in: .page) { _ in }
            }
        }
    }

    /* Check for updates (like Violin Toolkit's): the version the App Store offers now, from Apple's lookup service
       (the page cannot read it: no CORS). &t= changes every 10 minutes, past Apple's CDN, which kept Violin Toolkit's
       old answer for hours. The answer goes back as TZStoreVersion("1.25"), or "" when the lookup failed; the page
       also reads version.json's "appstore" and takes the higher (the lookup can lag a day after approval). */
    private func storeVersion(_ id: String) {
        let reply: (String) -> Void = { [weak self] v in
            DispatchQueue.main.async { self?.web.callAsyncJavaScript("window.TZStoreVersion && window.TZStoreVersion(v)", arguments: ["v": v], in: nil, in: .page) { _ in } }
        }
        guard !id.isEmpty, id.allSatisfy(\.isNumber),
              let url = URL(string: "https://itunes.apple.com/lookup?id=" + id + "&t=" + String(Int(Date().timeIntervalSince1970 / 600))) else { reply(""); return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        URLSession.shared.dataTask(with: req) { data, _, _ in
            guard let data = data, let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let r = (o["results"] as? [[String: Any]])?.first, let v = r["version"] as? String else { reply(""); return }
            reply(v)
        }.resume()
    }

    private let bg = UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0x11 / 255.0, green: 0x16 / 255.0, blue: 0x13 / 255.0, alpha: 1) : .white }

    override func loadView() {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.websiteDataStore = .default()          /* users, progress and settings persist */
        cfg.userContentController.add(self, name: "tz")
        /* tells the page it is the app (app.js IOS_APP): native Google sign-in, no web updates, no Home Screen steps */
        cfg.userContentController.addUserScript(WKUserScript(source: "window.TZiOSApp = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = bg
        web.scrollView.backgroundColor = bg
        web.allowsBackForwardNavigationGestures = false
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif
        /* the page starts below the status bar; sides and bottom are full screen and padded by the page itself */
        let root = UIView()
        root.backgroundColor = bg
        web.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: root.safeAreaLayoutGuide.topAnchor),
            web.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: root.bottomAnchor),
        ])
        view = root
    }

    /* The bundled page is opened as if it came from the website (loadHTMLString with the website as its base URL;
       nothing is downloaded): Firebase accepts Google sign-in only from the website's origin (a file page is refused,
       "auth/permission-denied-on-the-service"), and the ranking board accepts writes from it. Storage is this app's
       own, apart from Safari's. */
    private static let base = URL(string: "https://trix69.github.io/typing-zen/")!
    private var loadingPage = false
    private func loadPage() {
        guard let page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web"),
              let html = try? String(contentsOf: page, encoding: .utf8) else { return }
        loadingPage = true
        web.loadHTMLString(html, baseURL: Self.base)
    }
    override func viewDidLoad() {
        super.viewDidLoad()
        loadPage()
    }

    /* outside links (the privacy policy, e-mail) open in Safari or Mail; the page itself never navigates away */
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if loadingPage, action.targetFrame?.isMainFrame == true, action.request.url?.absoluteString == Self.base.absoluteString {
            loadingPage = false   /* the bundled page itself */
            decisionHandler(.allow)
            return
        }
        if let url = action.request.url, let s = url.scheme?.lowercased(), !["file", "about", "blob", "data"].contains(s) {
            if action.navigationType == .linkActivated || action.targetFrame == nil || action.targetFrame?.isMainFrame == true { UIApplication.shared.open(url) }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme != "file" { UIApplication.shared.open(url) }
        return nil
    }

    #if DEBUG
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.evaluateJavaScript("document.title + ' | secure=' + window.isSecureContext + ' | app=' + document.documentElement.classList.contains('ios-app')") { r, e in NSLog("TZ loaded: %@ %@", String(describing: r), String(describing: e)) }
        if let i = CommandLine.arguments.firstIndex(of: "-js"), i + 1 < CommandLine.arguments.count {   /* test hook: run a script, log its result */
            webView.callAsyncJavaScript(CommandLine.arguments[i + 1], arguments: [:], in: nil, in: .page) { r in NSLog("TZ js: %@", String(describing: r)) }
        }
    }
    #endif

    /* if iOS ends the web content process (memory), reload rather than show a blank screen */
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadPage() }   /* never reload(): that would fetch the website */

    override var preferredStatusBarStyle: UIStatusBarStyle { .default }
}

/// Google sign-in without Google's SDK: OAuth 2.0 for native apps (RFC 8252) with PKCE, in Apple's sign-in sheet
/// (ASWebAuthenticationSession), with the app's own iOS client (Info.plist TZGoogleClientID; its reversed id is the
/// URL scheme Google returns to). The code is exchanged for tokens at Google's token endpoint (an iOS client has no
/// secret) and only the ID token goes to the page, which signs in to Firebase with it.
final class GoogleSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private weak var anchor: UIWindow?

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { anchor ?? ASPresentationAnchor() }

    private static func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    private static func random(_ n: Int) -> String {
        var b = [UInt8](repeating: 0, count: n)
        _ = SecRandomCopyBytes(kSecRandomDefault, n, &b)
        return b64url(Data(b))
    }

    func start(from window: UIWindow?, done: @escaping ([String: String]) -> Void) {
        let finish: ([String: String]) -> Void = { r in DispatchQueue.main.async { done(r) } }
        guard session == nil else { return }   /* one at a time */
        guard let client = Bundle.main.object(forInfoDictionaryKey: "TZGoogleClientID") as? String,
              client.hasSuffix(".apps.googleusercontent.com") else { finish(["error": "no-client"]); return }
        let scheme = "com.googleusercontent.apps." + client.replacingOccurrences(of: ".apps.googleusercontent.com", with: "")
        let redirect = scheme + ":/oauth2redirect"
        let verifier = Self.random(48), state = Self.random(16)
        let challenge = Self.b64url(Data(SHA256.hash(data: Data(verifier.utf8))))
        var c = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        c.queryItems = [
            .init(name: "client_id", value: client), .init(name: "redirect_uri", value: redirect),
            .init(name: "response_type", value: "code"), .init(name: "scope", value: "openid email profile"),
            .init(name: "code_challenge", value: challenge), .init(name: "code_challenge_method", value: "S256"),
            .init(name: "state", value: state), .init(name: "prompt", value: "select_account"),
        ]
        anchor = window
        let s = ASWebAuthenticationSession(url: c.url!, callbackURLScheme: scheme) { [weak self] url, error in
            self?.session = nil
            if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin { finish(["cancel": "1"]); return }
            guard let url = url, let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
                  q.first(where: { $0.name == "state" })?.value == state,
                  let code = q.first(where: { $0.name == "code" })?.value else { finish(["error": "no-code"]); return }
            Self.exchange(code: code, client: client, redirect: redirect, verifier: verifier, finish: finish)
        }
        s.presentationContextProvider = self
        s.prefersEphemeralWebBrowserSession = false   /* Safari's Google account, if signed in there */
        session = s
        if !s.start() { session = nil; finish(["error": "no-start"]) }
    }

    private static func exchange(code: String, client: String, redirect: String, verifier: String, finish: @escaping ([String: String]) -> Void) {
        var req = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!, timeoutInterval: 20)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var f = URLComponents()
        f.queryItems = [.init(name: "code", value: code), .init(name: "client_id", value: client), .init(name: "redirect_uri", value: redirect),
                        .init(name: "grant_type", value: "authorization_code"), .init(name: "code_verifier", value: verifier)]
        req.httpBody = Data((f.percentEncodedQuery ?? "").utf8)
        URLSession.shared.dataTask(with: req) { data, _, _ in
            guard let data = data, let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let token = o["id_token"] as? String else { finish(["error": "no-token"]); return }
            finish(["token": token])   /* the refresh and access tokens are not kept: Firebase keeps the session */
        }.resume()
    }
}

/// Sign in with Apple (App Store rule 4.8: an app that offers Google sign-in offers this too). Apple's sheet returns an
/// identity token bound to a nonce; the page gives both to Firebase (OAuthProvider "apple.com"). Apple sends the
/// name only on the first sign-in, so it goes along for the page to keep as the account's display name.
final class AppleSignIn: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private var done: (([String: String]) -> Void)?
    private var nonce = ""
    private weak var anchor: UIWindow?

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { anchor ?? ASPresentationAnchor() }

    func start(from window: UIWindow?, done: @escaping ([String: String]) -> Void) {
        guard self.done == nil else { return }   /* one at a time */
        var b = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, b.count, &b)
        nonce = b.map { String(format: "%02x", $0) }.joined()
        let req = ASAuthorizationAppleIDProvider().createRequest()
        req.requestedScopes = [.fullName, .email]
        req.nonce = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
        anchor = window
        self.done = done
        let c = ASAuthorizationController(authorizationRequests: [req])
        c.delegate = self
        c.presentationContextProvider = self
        c.performRequests()
    }
    private func finish(_ r: [String: String]) {
        let d = done
        done = nil
        DispatchQueue.main.async { d?(r) }
    }
    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let cred = authorization.credential as? ASAuthorizationAppleIDCredential,
              let data = cred.identityToken, let token = String(data: data, encoding: .utf8) else { finish(["error": "no-token"]); return }
        let name = [cred.fullName?.givenName, cred.fullName?.familyName].compactMap { $0 }.joined(separator: " ")
        /* the one-time authorization code: Firebase uses it to cancel Sign in with Apple when the account is deleted */
        let code = cred.authorizationCode.flatMap { String(data: $0, encoding: .utf8) } ?? ""
        finish(["token": token, "nonce": nonce, "name": name, "code": code])
    }
    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        if let e = error as? ASAuthorizationError, e.code == .canceled { finish(["cancel": "1"]) } else { finish(["error": "failed"]) }
    }
}
