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
        context.coordinator.startObserving(webView)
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
          html, body {
            width: 100%;
            max-width: 100%;
            overflow-x: hidden;
          }
          body {
            margin: 0;
            padding: 4px 0;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
            font-size: 16px;
            line-height: 1.65;
            color: -apple-system-label;
            background: transparent;
            word-break: break-word;
            overflow-wrap: anywhere;
          }
          /* Marketing mails are usually laid out for a 600pt desktop column; without
             these rules their fixed-width tables run off the right edge on iPhone. */
          * { max-width: 100% !important; box-sizing: border-box; }
          img, video, table, pre, code, blockquote { max-width: 100% !important; height: auto; }
          table { width: auto !important; border-collapse: collapse; }
          td, th, div, p, span, li { word-break: break-word; overflow-wrap: anywhere; }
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
        private var sizeObservation: NSKeyValueObservation?

        init(dynamicHeight: Binding<CGFloat>) {
            _dynamicHeight = dynamicHeight
        }

        deinit {
            sizeObservation?.invalidate()
        }

        /// Keeps the SwiftUI frame in sync with the real document height: the first
        /// measurement happens before late images/fonts settle, which used to leave a
        /// 280pt placeholder or clip the bottom of longer mails.
        func startObserving(_ webView: WKWebView) {
            let scrollView: UIScrollView? = webView.scrollView
            guard let scrollView else { return }
            sizeObservation = scrollView.observe(\.contentSize, options: [.new]) { [weak self] scrollView, _ in
                guard let self else { return }
                let height = scrollView.contentSize.height
                guard height > 40 else { return }
                let target = height + 16
                DispatchQueue.main.async {
                    if abs(self.dynamicHeight - target) > 1 {
                        self.dynamicHeight = target
                    }
                }
            }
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
