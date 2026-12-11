import SwiftUI
import WebKit

struct RichTextEditorView: View {
    @Binding var html: String
    @Binding var plainText: String
    var placeholder: String = "输入邮件正文…"

    @State private var editorBridge = RichEditorBridge()
    @State private var sourceMode = false
    @State private var showLinkAlert = false
    @State private var linkURLText = "https://"

    private let paletteColors: [(name: String, hex: String)] = [
        ("默认黑", "#111111"),
        ("深灰", "#555555"),
        ("红色", "#d93025"),
        ("橙色", "#e8710a"),
        ("绿色", "#188038"),
        ("蓝色", "#1a73e8"),
        ("紫色", "#9334e6")
    ]

    private let highlightColors: [(name: String, hex: String)] = [
        ("无高亮", "transparent"),
        ("浅黄", "#fef08a"),
        ("浅绿", "#bbf7d0"),
        ("浅蓝", "#bfdbfe"),
        ("浅粉", "#fecdd3")
    ]

    var body: some View {
        VStack(spacing: 0) {
            formattingToolbar
            Divider()

            if sourceMode {
                TextEditor(text: Binding(
                    get: { html },
                    set: { newVal in
                        html = newVal
                        plainText = MIMEParser.htmlToPlainText(newVal)
                    }
                ))
                .font(.system(.footnote, design: .monospaced))
                .padding(8)
                .frame(minHeight: 260)
            } else {
                RichWebViewRepresentable(
                    html: $html,
                    plainText: $plainText,
                    placeholder: placeholder,
                    bridge: editorBridge
                )
                .frame(minHeight: 260)
            }
        }
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
        .overlay {
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(Color.primary.opacity(0.08), lineWidth: 0.5)
        }
        .alert("插入超链接", isPresented: $showLinkAlert) {
            TextField("https://example.com", text: $linkURLText)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("取消", role: .cancel) {}
            Button("插入") {
                let clean = linkURLText.trimmingCharacters(in: .whitespacesAndNewlines)
                if clean.lowercased().hasPrefix("http://") || clean.lowercased().hasPrefix("https://") || clean.lowercased().hasPrefix("mailto:") {
                    editorBridge.exec("createLink", value: clean)
                }
            }
        } message: {
            Text("输入目标网址后将为选中文本添加链接")
        }
    }

    private var formattingToolbar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 2) {
                if !sourceMode {
                    toolbarButton(icon: "arrow.uturn.backward", label: "撤销") { editorBridge.exec("undo") }
                    toolbarButton(icon: "arrow.uturn.forward", label: "重做") { editorBridge.exec("redo") }

                    Divider().frame(height: 18).padding(.horizontal, 4)

                    Menu {
                        Button("正文") { editorBridge.exec("formatBlock", value: "p") }
                        Button("标题 1") { editorBridge.exec("formatBlock", value: "h1") }
                        Button("标题 2") { editorBridge.exec("formatBlock", value: "h2") }
                        Button("引用块") { editorBridge.exec("formatBlock", value: "blockquote") }
                    } label: {
                        HStack(spacing: 2) {
                            Image(systemName: "textformat.size")
                            Image(systemName: "chevron.down")
                                .font(.system(size: 9))
                        }
                        .font(.subheadline)
                        .foregroundStyle(.primary)
                        .frame(minWidth: 36, minHeight: 34)
                    }

                    Divider().frame(height: 18).padding(.horizontal, 4)

                    toolbarButton(icon: "bold", label: "加粗") { editorBridge.exec("bold") }
                    toolbarButton(icon: "italic", label: "斜体") { editorBridge.exec("italic") }
                    toolbarButton(icon: "underline", label: "下划线") { editorBridge.exec("underline") }
                    toolbarButton(icon: "strikethrough", label: "删除线") { editorBridge.exec("strikeThrough") }

                    Menu {
                        ForEach(paletteColors, id: \.hex) { item in
                            Button(item.name) {
                                editorBridge.exec("foreColor", value: item.hex)
                            }
                        }
                    } label: {
                        Image(systemName: "paintbrush")
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                            .frame(minWidth: 34, minHeight: 34)
                    }
                    .accessibilityLabel("文字颜色")

                    Menu {
                        ForEach(highlightColors, id: \.hex) { item in
                            Button(item.name) {
                                editorBridge.exec("hiliteColor", value: item.hex)
                            }
                        }
                    } label: {
                        Image(systemName: "highlighter")
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                            .frame(minWidth: 34, minHeight: 34)
                    }
                    .accessibilityLabel("背景高亮")

                    Divider().frame(height: 18).padding(.horizontal, 4)

                    toolbarButton(icon: "list.bullet", label: "无序列表") { editorBridge.exec("insertUnorderedList") }
                    toolbarButton(icon: "list.number", label: "有序列表") { editorBridge.exec("insertOrderedList") }
                    toolbarButton(icon: "text.alignleft", label: "左对齐") { editorBridge.exec("justifyLeft") }
                    toolbarButton(icon: "text.aligncenter", label: "居中") { editorBridge.exec("justifyCenter") }
                    toolbarButton(icon: "text.alignright", label: "右对齐") { editorBridge.exec("justifyRight") }

                    Divider().frame(height: 18).padding(.horizontal, 4)

                    toolbarButton(icon: "link", label: "插入链接") {
                        linkURLText = "https://"
                        showLinkAlert = true
                    }
                    toolbarButton(icon: "minus", label: "分隔线") { editorBridge.exec("insertHorizontalRule") }
                    toolbarButton(icon: "eraser", label: "清除格式") { editorBridge.exec("removeFormat") }

                    Divider().frame(height: 18).padding(.horizontal, 4)
                }

                Button {
                    Haptics.selection()
                    sourceMode.toggle()
                } label: {
                    Label(sourceMode ? "可视编辑" : "HTML", systemImage: sourceMode ? "eye" : "chevron.left.forwardslash.chevron.right")
                        .font(.caption.weight(.medium))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(sourceMode ? Color.accentColor.opacity(0.16) : Color.clear, in: Capsule())
                }
                .foregroundStyle(sourceMode ? Color.accentColor : .secondary)
                .frame(minHeight: 34)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
        }
    }

    private func toolbarButton(icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            Image(systemName: icon)
                .font(.subheadline)
                .foregroundStyle(.primary)
                .frame(minWidth: 34, minHeight: 34)
        }
        .accessibilityLabel(label)
    }
}

@MainActor
private final class RichEditorBridge {
    weak var webView: WKWebView?

    func exec(_ command: String, value: String? = nil) {
        guard let webView else { return }
        let script = """
        document.getElementById('editor').focus();
        document.execCommand(cmd, false, val);
        window.__mmSync();
        """
        let args: [String: Any] = value != nil ? ["cmd": command, "val": value!] : ["cmd": command]
        Task { @MainActor in
            _ = try? await webView.callAsyncJavaScript(
                script,
                arguments: args,
                in: nil,
                contentWorld: .page
            )
        }
    }
}

private struct RichWebViewRepresentable: UIViewRepresentable {
    @Binding var html: String
    @Binding var plainText: String
    let placeholder: String
    let bridge: RichEditorBridge

    func makeCoordinator() -> Coordinator {
        Coordinator(html: $html, plainText: $plainText)
    }

    func makeUIView(context: Context) -> WKWebView {
        let ucc = WKUserContentController()
        ucc.add(context.coordinator, name: "editorChanged")

        let config = WKWebViewConfiguration()
        config.userContentController = ucc
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = .clear
        bridge.webView = webView

        let doc = """
        <!doctype html>
        <html>
        <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
        <style>
          :root { color-scheme: light dark; }
          html, body {
            margin: 0;
            padding: 0;
            background: transparent;
            color: -apple-system-label;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
            font-size: 16px;
            line-height: 1.6;
          }
          #editor {
            min-height: 240px;
            padding: 12px;
            outline: none;
            word-break: break-word;
            overflow-wrap: anywhere;
          }
          #editor:empty:before {
            content: attr(data-placeholder);
            color: -apple-system-secondary-label;
            opacity: 0.55;
            pointer-events: none;
          }
          blockquote {
            margin: 8px 0;
            padding: 2px 0 2px 12px;
            border-left: 2px solid #d0d0d0;
            opacity: 0.82;
          }
          a { color: #df6e1b; }
          img { max-width: 100%; height: auto; }
        </style>
        </head>
        <body>
          <div id="editor" contenteditable="true" data-placeholder=""></div>
          <script>
            const ed = document.getElementById('editor');
            window.__mmSync = function() {
              const rawHtml = ed.innerHTML;
              const txt = (ed.innerText || ed.textContent || '').trim();
              window.webkit.messageHandlers.editorChanged.postMessage({ html: rawHtml, text: txt });
            };
            ed.addEventListener('input', window.__mmSync);
            ed.addEventListener('blur', window.__mmSync);
          </script>
        </body>
        </html>
        """
        webView.loadHTMLString(doc, baseURL: nil)
        return webView
    }

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "editorChanged")
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        bridge.webView = uiView
        guard context.coordinator.isReady else { return }
        if context.coordinator.lastEmittedHtml != html {
            context.coordinator.lastEmittedHtml = html
            let nextHtml = html
            let nextPh = placeholder
            Task { @MainActor in
                _ = try? await uiView.callAsyncJavaScript(
                    "const ed = document.getElementById('editor'); ed.innerHTML = val || ''; ed.setAttribute('data-placeholder', ph || '');",
                    arguments: ["val": nextHtml, "ph": nextPh],
                    in: nil,
                    contentWorld: .page
                )
            }
        }
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        @Binding var html: String
        @Binding var plainText: String
        var lastEmittedHtml: String = ""
        var isReady = false

        init(html: Binding<String>, plainText: Binding<String>) {
            _html = html
            _plainText = plainText
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            isReady = true
            lastEmittedHtml = html
            let initialHtml = html
            Task { @MainActor in
                _ = try? await webView.callAsyncJavaScript(
                    "const ed = document.getElementById('editor'); ed.innerHTML = val || '';",
                    arguments: ["val": initialHtml],
                    in: nil,
                    contentWorld: .page
                )
            }
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "editorChanged",
                  let body = message.body as? [String: Any],
                  let newHtml = body["html"] as? String else { return }
            let newText = body["text"] as? String ?? ""
            lastEmittedHtml = newHtml
            html = newHtml
            plainText = newText
        }
    }
}
