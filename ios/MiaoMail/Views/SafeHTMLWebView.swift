import SwiftUI
import WebKit

struct SafeHTMLWebView: UIViewRepresentable {
    let html: String
    let allowRemoteImages: Bool
    @Binding var dynamicHeight: CGFloat

    func makeCoordinator() -> Coordinator {
        Coordinator(dynamicHeight: $dynamicHeight)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = false

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.scrollView.isScrollEnabled = false
        webView.isOpaque = false
        webView.backgroundColor = .clear
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        let signature = "\(allowRemoteImages)|\(html.hashValue)"
        guard context.coordinator.lastLoadedSignature != signature else { return }
        context.coordinator.lastLoadedSignature = signature

        let sanitized = sanitizeHTML(html)
        let csp = allowRemoteImages
            ? "default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'"
            : "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'"

        let document = """
        <!doctype html>
        <html>
        <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
        <meta http-equiv="Content-Security-Policy" content="\(csp)" />
        <style>
          :root { color-scheme: light dark; }
          body {
            margin: 0;
            padding: 4px 0;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
            font-size: 16px;
            line-height: 1.65;
            color: -apple-system-label;
            background: transparent;
            word-break: break-word;
          }
          img { max-width: 100%; height: auto; }
          a { color: #df6e1b; }
          pre, code { font-family: ui-monospace, Menlo, monospace; font-size: 13px; white-space: pre-wrap; }
        </style>
        </head>
        <body>\(sanitized)</body>
        </html>
        """
        webView.loadHTMLString(document, baseURL: nil)
    }

    private func sanitizeHTML(_ raw: String) -> String {
        var result = raw
        for tag in ["script", "iframe", "object", "embed", "form", "style", "link", "meta", "base"] {
            result = result.replacingOccurrences(
                of: "(?is)<\(tag)[^>]*>.*?</\(tag)>",
                with: "",
                options: .regularExpression
            )
            result = result.replacingOccurrences(
                of: "(?is)<\(tag)[^>]*?/?>",
                with: "",
                options: .regularExpression
            )
        }
        result = result.replacingOccurrences(
            of: "(?i)\\son[a-z]+\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)",
            with: "",
            options: .regularExpression
        )
        return result
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        @Binding var dynamicHeight: CGFloat
        var lastLoadedSignature = ""

        init(dynamicHeight: Binding<CGFloat>) {
            _dynamicHeight = dynamicHeight
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if navigationAction.navigationType == .linkActivated,
               let url = navigationAction.request.url,
               let scheme = url.scheme?.lowercased(),
               ["http", "https", "mailto"].contains(scheme) {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                let measured = webView.scrollView.contentSize.height
                if measured > 40 {
                    self.dynamicHeight = measured + 16
                }
            }
        }
    }
}
