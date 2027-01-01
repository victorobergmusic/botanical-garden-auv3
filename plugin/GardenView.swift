import SwiftUI
import UIKit
import WebKit

/// The garden: the drawing and the pages of the web version, fed from the Audio Unit 30 times a second.
/// If the page does not come to life, the plain sliders take its place.
final class GardenView: UIView, WKScriptMessageHandler, WKNavigationDelegate {
    let unit: GardenUnit, web: WKWebView
    private(set) var ready = false
    private var link: CADisplayLink?; private var waiting = false, asked = 0.0, changed: [String: Float] = [:], look: [String: Any]?, token: AUParameterObserverToken?, sliders: UIView?, tries = 0

    init(unit: GardenUnit) {
        self.unit = unit
        let set = WKWebViewConfiguration(); set.suppressesIncrementalRendering = true; if unit.instrument { set.userContentController.addUserScript(WKUserScript(source: "window.INSTRUMENT = true", injectionTime: .atDocumentStart, forMainFrameOnly: true)) }; web = WKWebView(frame: .zero, configuration: set)
        super.init(frame: .zero)
        web.configuration.userContentController.add(Weakly(self), name: "garden")
        web.navigationDelegate = self; web.isOpaque = false; web.backgroundColor = .clear; web.scrollView.isScrollEnabled = false; web.scrollView.bounces = false; web.scrollView.contentInsetAdjustmentBehavior = .never; web.frame = bounds; web.autoresizingMask = [.flexibleWidth, .flexibleHeight]; addSubview(web)
        backgroundColor = UIColor(UserDefaults.standard.dictionary(forKey: "look")?["night"] as? Bool == true ? Paper.night : Paper.day)
        token = unit.parameterTree?.token(byAddingParameterObserver: { [weak self] address, value in DispatchQueue.main.async { if let self, let p = self.unit.parameterTree?.parameter(withAddress: address) { self.changed[p.identifier] = value } } })
        load()
    }
    required init?(coder: NSCoder) { fatalError("made in code") }
    deinit { link?.invalidate(); if let token { unit.parameterTree?.removeParameterObserver(token) } }

    private func load() {
        ready = false; waiting = false; tries += 1
        guard let url = Bundle(for: GardenView.self).url(forResource: "garden", withExtension: "html"), let page = try? String(contentsOf: url, encoding: .utf8), tries < 4 else { return plain() }
        web.loadHTMLString(page, baseURL: nil); let now = tries; DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in if let self, !self.ready, self.tries == now, self.window != nil { self.plain() } }
    }
    private func plain() { guard sliders == nil else { return }; let v = UIHostingController(rootView: Controls(unit: unit)).view!; v.frame = bounds; v.autoresizingMask = [.flexibleWidth, .flexibleHeight]; addSubview(v); sliders = v; web.isHidden = true }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { load() }

    /// Pictures are only sent while somebody can see them.
    override func didMoveToWindow() {
        super.didMoveToWindow(); link?.invalidate(); link = nil; guard window != nil else { return }
        unit.resetPicture(); let l = CADisplayLink(target: Ticker { [weak self] in self?.tick() }, selector: #selector(Ticker.tick)); l.preferredFrameRateRange = CAFrameRateRange(minimum: 20, maximum: 30, preferred: 30); l.add(to: .main, forMode: .common); link = l
    }
    private func tick() {
        let now = CACurrentMediaTime(); guard ready, !waiting || now - asked > 2 else { return }      // an answer that never comes must not freeze the garden
        let picture = unit.takePicture(); var call = "receive(\(picture)"; call += ",\(Self.json(changed.isEmpty ? nil : changed)),\(Self.json(look)))"; changed = [:]; look = nil; waiting = true; asked = now
        web.evaluateJavaScript(call) { [weak self] _, _ in self?.waiting = false }
    }
    private static func json(_ x: Any?) -> String { guard let x, JSONSerialization.isValidJSONObject(x), let d = try? JSONSerialization.data(withJSONObject: x), let s = String(data: d, encoding: .utf8) else { return "null" }; return s }

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any], let k = m["k"] as? String else { return }
        switch k {
        case "ready":
            ready = true; unit.resetPicture(); look = UserDefaults.standard.dictionary(forKey: "look") ?? [:]; for p in unit.parameterTree?.allParameters ?? [] { changed[p.identifier] = p.value }
        case "param":
            guard let name = m["name"] as? String, let v = (m["value"] as? NSNumber)?.floatValue, v.isFinite, let p = unit.parameterTree?.allParameters.first(where: { $0.identifier == name }) else { return }
            p.setValue(min(p.maxValue, max(p.minValue, v)), originator: token)
        case "ui":
            guard let v = m["values"] as? [String: Any] else { return }
            var keep: [String: Any] = [:]; if let n = v["night"] as? Bool { keep["night"] = n; backgroundColor = UIColor(n ? Paper.night : Paper.day) }; if let t = (v["trans"] as? NSNumber)?.doubleValue { keep["trans"] = t }; UserDefaults.standard.set(keep, forKey: "look")
        default: unit.send(m)
        }
    }
}
private final class Ticker: NSObject { let run: () -> Void; init(_ r: @escaping () -> Void) { run = r }; @objc func tick() { run() } }
private final class Weakly: NSObject, WKScriptMessageHandler { weak var to: GardenView?; init(_ g: GardenView) { to = g }; func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { to?.userContentController(c, didReceive: m) } }
