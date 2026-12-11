import Foundation
import WebKit

struct HtmlTranslationPlan {
    var bodyHash: String
    var segments: [(id: Int, source: String)]
    var skipped: Int
    var truncated: Bool
    var totalChars: Int
    var context: String
}

struct HtmlTranslationApplyResult {
    var html: String
    var plainText: String
    var applied: Int
    var failed: Int
    var total: Int
}

@MainActor
final class HTMLTranslationEngine: NSObject, WKNavigationDelegate {
    static let shared = HTMLTranslationEngine()
    nonisolated static let version = 1

    private let webView: WKWebView
    private var isReady = false
    private var readyContinuations: [CheckedContinuation<Void, Never>] = []

    private override init() {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        self.webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        self.webView.navigationDelegate = self
        self.webView.loadHTMLString("<!doctype html><html><head><meta charset='utf-8'></head><body></body></html>", baseURL: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !isReady else { return }
        isReady = true
        let pending = readyContinuations
        readyContinuations.removeAll()
        for cont in pending {
            cont.resume()
        }
    }

    private func ensureReady() async {
        if isReady { return }
        await withCheckedContinuation { continuation in
            if isReady {
                continuation.resume()
            } else {
                readyContinuations.append(continuation)
            }
        }
    }

    nonisolated static func sanitizeEmailHTML(_ raw: String) -> String {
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

    nonisolated static func fnv1aHash(_ input: String) -> String {
        var hash: UInt32 = 0x811c9dc5
        for code in input.utf16 {
            hash ^= UInt32(code)
            hash = hash &* 0x01000193
        }
        return String(format: "%08x:%x", hash, input.utf16.count)
    }

    nonisolated static func shouldTranslateText(_ raw: String, targetLang: TranslateTargetLang) -> Bool {
        let text = raw.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.count >= 2 else { return false }
        guard text.unicodeScalars.contains(where: { CharacterSet.letters.contains($0) }) else { return false }
        if text.range(of: "^(?:https?://|www\\.|mailto:)\\S+$", options: [.regularExpression, .caseInsensitive]) != nil {
            return false
        }
        if text.range(of: "^[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}$", options: [.regularExpression, .caseInsensitive]) != nil {
            return false
        }

        let isCJKTarget = (targetLang == .zhCN || targetLang == .zhTW || targetLang == .ja || targetLang == .ko)
        if isCJKTarget {
            let compact = text.replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
            guard !compact.isEmpty else { return false }
            var han = 0
            var kana = 0
            var hangul = 0
            for s in compact.unicodeScalars {
                let v = s.value
                if (0x4E00...0x9FFF).contains(v) || (0x3400...0x4DBF).contains(v) || (0xF900...0xFAFF).contains(v) {
                    han += 1
                } else if (0x3040...0x30FF).contains(v) {
                    kana += 1
                } else if (0x1100...0x11FF).contains(v) || (0x3130...0x318F).contains(v) || (0xAC00...0xD7AF).contains(v) {
                    hangul += 1
                }
            }
            let total = Double(compact.unicodeScalars.count)
            if (targetLang == .zhCN || targetLang == .zhTW), kana == 0, Double(han) / total >= 0.5 {
                return false
            }
            if targetLang == .ja, Double(kana) / total >= 0.2 {
                return false
            }
            if targetLang == .ko, Double(hangul) / total >= 0.3 {
                return false
            }
        }
        return true
    }

    nonisolated static func buildBatches(
        from segments: [(id: Int, source: String)],
        maxSegments: Int = 32,
        maxChars: Int = 3000
    ) -> [[(id: Int, text: String)]] {
        var batches: [[(id: Int, text: String)]] = []
        var current: [(id: Int, text: String)] = []
        var chars = 0
        for seg in segments {
            guard !seg.source.isEmpty else { continue }
            if !current.isEmpty && (current.count >= maxSegments || chars + seg.source.count > maxChars) {
                batches.append(current)
                current = []
                chars = 0
            }
            current.append((id: seg.id, text: seg.source))
            chars += seg.source.count
        }
        if !current.isEmpty {
            batches.append(current)
        }
        return batches
    }

    func plan(sanitizedBodyHtml: String, targetLang: TranslateTargetLang) async -> HtmlTranslationPlan? {
        await ensureReady()
        let fn = Self.sharedEngineScript + """
        return __mmPlanDocumentTranslation(bodyHtml, targetLang);
        """
        guard let raw = try? await webView.callAsyncJavaScript(
            fn,
            arguments: ["bodyHtml": sanitizedBodyHtml, "targetLang": targetLang.rawValue],
            in: nil,
            contentWorld: .page
        ) as? [String: Any] else {
            return nil
        }

        let bodyHash = raw["bodyHash"] as? String ?? ""
        let skipped = raw["skipped"] as? Int ?? 0
        let truncated = raw["truncated"] as? Bool ?? false
        let totalChars = raw["totalChars"] as? Int ?? 0
        let context = raw["context"] as? String ?? ""
        let rawSegments = raw["segments"] as? [[String: Any]] ?? []
        let segments: [(id: Int, source: String)] = rawSegments.compactMap { item in
            guard let id = item["id"] as? Int, let source = item["source"] as? String else { return nil }
            return (id: id, source: source)
        }
        return HtmlTranslationPlan(
            bodyHash: bodyHash,
            segments: segments,
            skipped: skipped,
            truncated: truncated,
            totalChars: totalChars,
            context: context
        )
    }

    func apply(
        sanitizedBodyHtml: String,
        segments: [HtmlTranslationSegment],
        targetLang: TranslateTargetLang,
        mode: String
    ) async -> HtmlTranslationApplyResult? {
        await ensureReady()
        let segDicts: [[String: Any]] = segments.map { ["id": $0.id, "target": $0.target] }
        let fn = Self.sharedEngineScript + """
        return __mmApplyDocumentTranslation(bodyHtml, segments, targetLang, mode);
        """
        guard let raw = try? await webView.callAsyncJavaScript(
            fn,
            arguments: [
                "bodyHtml": sanitizedBodyHtml,
                "segments": segDicts,
                "targetLang": targetLang.rawValue,
                "mode": mode
            ],
            in: nil,
            contentWorld: .page
        ) as? [String: Any] else {
            return nil
        }

        return HtmlTranslationApplyResult(
            html: raw["html"] as? String ?? sanitizedBodyHtml,
            plainText: raw["plainText"] as? String ?? "",
            applied: raw["applied"] as? Int ?? 0,
            failed: raw["failed"] as? Int ?? 0,
            total: raw["total"] as? Int ?? segments.count
        )
    }

    nonisolated static func isCacheReusable(_ cache: HtmlTranslationCache?, bodyHash: String) -> Bool {
        guard let cache, !cache.segments.isEmpty else { return false }
        guard cache.version == version else { return false }
        guard !bodyHash.isEmpty, cache.htmlHash == bodyHash else { return false }
        return true
    }

    // Mirrors desktop src/renderer/src/lib/htmlTranslate.ts
    private static let sharedEngineScript = #"""
    const MAX_CHARS = 12000;
    const MAX_UNITS = 320;
    const MAX_UNIT_CHARS = 4000;
    const MAX_CONTEXT_CHARS = 1200;
    const SEGMENT_MARKER_RE = /\[\[(\d+)\]\]/g;
    const WS_CHARS = '\\t\\n\\r\\f\\v \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
    const LEADING_WS_RE = new RegExp('^[' + WS_CHARS + ']*');
    const TRAILING_WS_RE = new RegExp('[' + WS_CHARS + ']*$');
    const COLLAPSE_WS_RE = new RegExp('[' + WS_CHARS + ']+', 'g');
    const TRIM_LEADING_WS_RE = new RegExp('^[' + WS_CHARS + ']+');
    const TRIM_TRAILING_WS_RE = new RegExp('[' + WS_CHARS + ']+$');
    const SPACE_DELIMITED_TARGETS = new Set(['en', 'ko', 'fr', 'de', 'es']);
    const NO_SPACE_BETWEEN_CJK = new Set(['zh-CN', 'zh-TW', 'ja']);
    const CJK_CHAR_RE = /[\u1100-\u11ff\u2e80-\u2eff\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
    const SKIP_TAGS = new Set(['script','style','head','title','noscript','template','svg','math','code','pre','kbd','samp','var','textarea','select','option']);
    const BLOCK_TAGS = new Set(['html','body','address','article','aside','blockquote','caption','center','dd','details','dialog','dir','div','dl','dt','fieldset','figcaption','figure','footer','form','h1','h2','h3','h4','h5','h6','header','hr','li','main','menu','nav','ol','p','section','summary','table','tbody','td','tfoot','th','thead','tr','ul']);
    const PARAGRAPH_TAGS = new Set(['p','h1','h2','h3','h4','h5','h6']);
    const FLOW_CONTAINER_TAGS = new Set(['body','div','td','th','li','dd','dt','blockquote','section','article','header','footer','main','aside','nav','figure','figcaption','form','fieldset','center','details','dialog','address','caption']);
    const CJK_LANGS = new Set(['zh-CN','zh-TW','ja','ko']);
    const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
    const KANA_RE = /[\u3040-\u30ff]/g;
    const HANGUL_RE = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/g;
    const LETTER_RE = /\p{L}/u;
    const ALNUM_CHAR_RE = /[\p{L}\p{N}]/u;
    const SPACE_NEEDED_AFTER_RE = /[,.;:!?%)\]}\u2019\u201d'"》」』】]$/;
    const NO_SPACE_BEFORE_RE = /^[,.;:!?%)\]}\u2019\u201d'"，。；：！？、》」』】]/;
    const NO_SPACE_AFTER_RE = /[(\[{\u2018\u201c'"《「『【]$/;
    const OPENING_CHAR_RE = /^[(\[{\u2018\u201c'"《「『【]/;

    function parseDoc(bodyHtml) {
      const doc = new DOMParser().parseFromString('<!doctype html><html><body>' + (bodyHtml || '') + '</body></html>', 'text/html');
      return doc && doc.body ? doc : null;
    }

    function hashHtml(input) {
      let hash = 0x811c9dc5;
      const text = input || '';
      for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
      }
      return (hash >>> 0).toString(16).padStart(8, '0') + ':' + text.length.toString(16);
    }

    function collapseWhitespace(input) {
      return (input || '').replace(COLLAPSE_WS_RE, ' ');
    }

    function isSkippedElement(el) {
      const tag = el.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag)) return true;
      if (el.hasAttribute('data-mm-no-translate')) return true;
      return el.getAttribute('aria-hidden') === 'true';
    }

    function shouldSkipText(raw, targetLang) {
      const text = collapseWhitespace(raw).trim();
      if (!text) return true;
      if (!LETTER_RE.test(text)) return true;
      if (text.length < 2) return true;
      if (/^(?:https?:\/\/|www\.|mailto:)\S+$/i.test(text)) return true;
      if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(text)) return true;
      if (CJK_LANGS.has(targetLang)) {
        const compact = text.replace(/\s+/g, '');
        if (!compact) return true;
        const han = (compact.match(HAN_RE) || []).length;
        const kana = (compact.match(KANA_RE) || []).length;
        const hangul = (compact.match(HANGUL_RE) || []).length;
        if ((targetLang === 'zh-CN' || targetLang === 'zh-TW') && kana === 0 && (han / compact.length) >= 0.5) return true;
        if (targetLang === 'ja' && (kana / compact.length) >= 0.2) return true;
        if (targetLang === 'ko' && (hangul / compact.length) >= 0.3) return true;
      }
      return false;
    }

    function collectTextNodes(nodes, out) {
      for (const node of nodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          out.push(node);
          continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const el = node;
        if (isSkippedElement(el)) continue;
        if (BLOCK_TAGS.has(el.tagName.toLowerCase())) continue;
        for (const child of Array.from(el.childNodes)) collectTextNodes([child], out);
      }
    }

    function createTextUnit(runNodes, state, container) {
      const textNodes = [];
      collectTextNodes(runNodes, textNodes);
      if (textNodes.length === 0) return null;
      const parts = [];
      const chunks = [];
      for (const node of textNodes) {
        const data = node.nodeValue || '';
        const trimmed = collapseWhitespace(data).trim();
        if (!trimmed) continue;
        const leading = data.match(LEADING_WS_RE);
        const trailing = data.match(TRAILING_WS_RE);
        parts.push({ kind: 'text', node, leading: leading ? leading[0] : '', trailing: trailing ? trailing[0] : '' });
        chunks.push(trimmed);
      }
      if (parts.length === 0) return null;
      const merged = chunks.join(' ');
      if (shouldSkipText(merged, state.targetLang)) {
        state.skipped += 1;
        return null;
      }
      const source = parts.length === 1 ? chunks[0] : chunks.map((c, idx) => idx === 0 ? c : '[[' + idx + ']]' + c).join('');
      if (source.length > MAX_UNIT_CHARS) return null;
      if (state.totalChars + source.length > MAX_CHARS || state.units.length >= MAX_UNITS) {
        state.truncated = true;
        return null;
      }
      if (state.contextChars < MAX_CONTEXT_CHARS) {
        state.contextParts.push(merged);
        state.contextChars += merged.length + 1;
      }
      const id = state.nextId++;
      state.totalChars += source.length;
      return { id, container, anchor: runNodes[runNodes.length - 1], parts, source, originText: merged };
    }

    function createAttributeUnit(el, attr, state) {
      const value = collapseWhitespace(el.getAttribute(attr) || '').trim();
      if (!value) return null;
      if (shouldSkipText(value, state.targetLang)) {
        state.skipped += 1;
        return null;
      }
      if (state.totalChars + value.length > MAX_CHARS || state.units.length >= MAX_UNITS) {
        state.truncated = true;
        return null;
      }
      const id = state.nextId++;
      state.totalChars += value.length;
      return { id, container: el, anchor: el, parts: [{ kind: 'attr', element: el, attribute: attr }], source: value, originText: value };
    }

    function walkBlock(root, state) {
      let run = [];
      const flush = () => {
        if (run.length === 0) return;
        const unit = createTextUnit(run, state, root);
        if (unit) state.units.push(unit);
        run = [];
      };
      for (const child of Array.from(root.childNodes)) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const el = child;
          if (isSkippedElement(el)) { flush(); continue; }
          const tag = el.tagName.toLowerCase();
          if ((tag === 'img' || tag === 'area') && el.hasAttribute('alt')) {
            flush();
            const unit = createAttributeUnit(el, 'alt', state);
            if (unit) state.units.push(unit);
            continue;
          }
          if (BLOCK_TAGS.has(tag)) {
            flush();
            walkBlock(el, state);
            continue;
          }
          run.push(el);
          continue;
        }
        if (child.nodeType === Node.TEXT_NODE) run.push(child);
      }
      flush();
    }

    function collectUnits(doc, targetLang) {
      const state = { units: [], skipped: 0, truncated: false, totalChars: 0, nextId: 1, targetLang, contextParts: [], contextChars: 0 };
      if (doc.body) walkBlock(doc.body, state);
      return state;
    }

    function splitTranslatedParts(translated, parts) {
      const text = translated || '';
      if (parts <= 1) {
        const single = collapseWhitespace(text).trim();
        return single ? [single] : null;
      }
      const matches = Array.from(text.matchAll(SEGMENT_MARKER_RE));
      if (matches.length !== parts - 1) return null;
      if (!matches.every((m, idx) => Number(m[1]) === idx + 1)) return null;
      const pieces = [];
      let cursor = 0;
      for (const match of matches) {
        const idx = match.index ?? 0;
        pieces.push(text.slice(cursor, idx));
        cursor = idx + match[0].length;
      }
      pieces.push(text.slice(cursor));
      return pieces;
    }

    function isCjkBoundary(ch) { return Boolean(ch) && CJK_CHAR_RE.test(ch); }

    function needsWordSpace(left, right) {
      if (!left || !right) return false;
      if (/\s$/.test(left) || /^\s/.test(right)) return false;
      if (NO_SPACE_BEFORE_RE.test(right)) return false;
      if (NO_SPACE_AFTER_RE.test(left)) return false;
      const last = left.slice(-1);
      const first = right.slice(0, 1);
      if (ALNUM_CHAR_RE.test(last) && ALNUM_CHAR_RE.test(first)) return true;
      if (SPACE_NEEDED_AFTER_RE.test(left) && ALNUM_CHAR_RE.test(first)) return true;
      if (ALNUM_CHAR_RE.test(last) && OPENING_CHAR_RE.test(first)) return true;
      return false;
    }

    function applyUnit(unit, translated, targetLang) {
      const pieces = splitTranslatedParts(translated, unit.parts.length);
      if (!pieces) return false;
      if (unit.parts.length === 1 && unit.parts[0].kind === 'attr') {
        const p = unit.parts[0];
        const v = collapseWhitespace(pieces[0]).trim();
        if (v) p.element.setAttribute(p.attribute, v);
        return true;
      }
      const values = new Array(unit.parts.length).fill('');
      for (let i = 0; i < unit.parts.length; i++) {
        const part = unit.parts[i];
        if (part.kind !== 'text') continue;
        const txt = collapseWhitespace(pieces[i]).trim();
        if (!txt) continue;
        const rawPiece = pieces[i];
        const leading = part.leading ? part.leading : (/^\s/.test(rawPiece) ? ' ' : '');
        const trailing = part.trailing ? part.trailing : (/\s$/.test(rawPiece) ? ' ' : '');
        values[i] = leading + txt + trailing;
      }
      for (let i = 0; i + 1 < values.length; i++) {
        const left = values[i];
        const right = values[i + 1];
        if (!left || !right) continue;
        if (NO_SPACE_BETWEEN_CJK.has(targetLang)) {
          const lt = left.replace(TRIM_TRAILING_WS_RE, '');
          const rt = right.replace(TRIM_LEADING_WS_RE, '');
          if (!lt || !rt) continue;
          if (isCjkBoundary(lt.slice(-1)) && isCjkBoundary(rt.slice(0, 1))) {
            values[i] = lt;
            values[i + 1] = rt;
          }
          continue;
        }
        if (SPACE_DELIMITED_TARGETS.has(targetLang) && needsWordSpace(left, right)) {
          values[i + 1] = ' ' + right;
        }
      }
      for (let i = 0; i < unit.parts.length; i++) {
        if (!values[i]) continue;
        const part = unit.parts[i];
        if (part.kind !== 'text') continue;
        part.node.nodeValue = values[i];
      }
      return true;
    }

    function appendSourceNote(doc, unit) {
      const container = unit.container;
      if (!container || !container.parentNode) return;
      const tag = container.tagName.toLowerCase();
      const note = doc.createElement('div');
      note.className = 'mm-src';
      note.setAttribute('data-mm-source-note', '1');
      note.textContent = unit.originText;
      if (PARAGRAPH_TAGS.has(tag)) {
        container.parentNode.insertBefore(note, container.nextSibling);
        return;
      }
      if (!FLOW_CONTAINER_TAGS.has(tag)) return;
      if (container.contains(unit.anchor)) {
        let node = unit.anchor;
        while (node && node.parentNode !== container) node = node.parentNode;
        if (node && node.parentNode === container) {
          container.insertBefore(note, node.nextSibling);
          return;
        }
      }
      container.appendChild(note);
    }

    function __mmPlanDocumentTranslation(bodyHtml, targetLang) {
      const doc = parseDoc(bodyHtml);
      if (!doc || !doc.body) return { bodyHash: '', segments: [], skipped: 0, truncated: false, totalChars: 0, context: '' };
      const bodyHash = hashHtml(doc.body.innerHTML);
      const state = collectUnits(doc, targetLang);
      return {
        bodyHash,
        segments: state.units.map((u) => ({ id: u.id, source: u.source })),
        skipped: state.skipped,
        truncated: state.truncated,
        totalChars: state.totalChars,
        context: collapseWhitespace(state.contextParts.join(' ')).trim().slice(0, MAX_CONTEXT_CHARS)
      };
    }

    function __mmApplyDocumentTranslation(bodyHtml, segments, targetLang, mode) {
      const doc = parseDoc(bodyHtml);
      const total = Array.isArray(segments) ? segments.length : 0;
      if (!doc || !doc.body || total === 0) return { html: bodyHtml, plainText: '', applied: 0, failed: 0, total };
      const byId = new Map();
      for (const s of segments) {
        const id = Number(s && s.id);
        if (Number.isFinite(id) && s && typeof s.target === 'string' && s.target) byId.set(id, s.target);
      }
      const state = collectUnits(doc, targetLang);
      let applied = 0;
      let failed = 0;
      for (const unit of state.units) {
        const tr = byId.get(unit.id);
        if (!tr) continue;
        if (!applyUnit(unit, tr, targetLang)) { failed += 1; continue; }
        applied += 1;
        if (mode === 'bilingual' && unit.parts[0] && unit.parts[0].kind === 'text') {
          appendSourceNote(doc, unit);
        }
      }
      const plainText = (doc.body.innerText || doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
      return { html: doc.body.innerHTML, plainText, applied, failed, total };
    }
    """#
}
