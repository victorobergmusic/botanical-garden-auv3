import UIKit
import WebKit
import XCTest
@testable import BotanicalGarden

/// The garden on the screen and the Audio Unit behind it, talking to each other.
final class GardenViewTests: XCTestCase {
    var demo: Demo!, view: GardenView!, window: UIWindow!
    override func setUpWithError() throws {
        UserDefaults.standard.removeObject(forKey: "look"); demo = try Demo(); view = GardenView(unit: demo.unit)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first); window = UIWindow(windowScene: scene); window.frame = CGRect(x: 0, y: 0, width: 800, height: 700); let c = UIViewController(); window.rootViewController = c; view.frame = c.view.bounds; view.autoresizingMask = [.flexibleWidth, .flexibleHeight]; c.view.addSubview(view); window.isHidden = false
        until("the page wakes up", 40) { self.view.ready }
    }
    override func tearDown() { demo.stop(); window.isHidden = true; window = nil; view = nil }
    func until(_ what: String, _ seconds: Double, _ ok: () -> Bool) { let end = Date().addingTimeInterval(seconds); while !ok(), Date() < end { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }; XCTAssertTrue(ok(), what) }
    func js(_ s: String) -> Any? { var r: Any?, done = false; view.web.evaluateJavaScript(s) { x, e in if let e { XCTFail("\(s): \(e)") }; r = x; done = true }; let end = Date().addingTimeInterval(10); while !done, Date() < end { RunLoop.current.run(until: Date().addingTimeInterval(0.01)) }; return r }
    func value(_ k: String) -> AUParameter { demo.unit.parameterTree!.allParameters.first { $0.identifier == k }! }

    func testTheyTalk() throws {
        value("auto").value = 0; until("sound reaches the stream", 20) { (self.js("garden.view.head") as? Int ?? 0) > 60 && (self.js("garden.view.leaves.length") as? Int ?? 0) > 0 }
        _ = js("garden.send({ k: 'clear' }); 1"); until("what grew by itself is gone", 5) { self.demo.unit.plants().isEmpty && (self.js("garden.live.plants.length") as? Int) == 0 }
        _ = js("(() => { const m = document.querySelector('#main').getBoundingClientRect(), c = document.querySelector('#garden'), t = (x, y, i) => { for (const k of ['pointerdown', 'pointerup']) { const e = new PointerEvent(k, { pointerId: i, clientX: x, clientY: y, bubbles: true }); c.setPointerCapture = () => {}; c.dispatchEvent(e); } }; t(m.width * 0.2, m.top + m.height * 0.12, 1); t(m.width * 0.7, m.top + m.height * 0.9, 2); return 1; })()")
        until("two taps plant two plants", 5) { self.demo.unit.plants().count == 2 }; let semis = demo.unit.plants().map { $0["semi"] as! Int }; XCTAssertGreaterThan(semis[0], 0); XCTAssertLessThan(semis[1], 0)
        until("the plants show on the screen", 5) { (self.js("garden.live.plants.length") as? Int) == 2 }
        _ = js("garden.setP('mist', 0.9); garden.send({ k: 'use', mixed: [5, 8] }); 1"); until("a slider reaches the engine", 5) { abs(self.value("mist").value - 0.9) < 1e-4 }; value("cutting").value = 0.77; until("the host's change reaches the slider", 5) { abs((self.js("garden.S.p.cutting") as? Double ?? 0) - 0.77) < 1e-3 }
        _ = js("garden.send({ k: 'set', id: garden.live.plants[0].id, values: { type: 3, level: 0.25, pat: [1,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0] } }); 1"); until("a plant can be changed", 5) { let p = self.demo.unit.plants()[0]; return p["type"] as? Int == 3 && abs((p["level"] as? Double ?? 0) - 0.25) < 1e-6 && (p["pat"] as? [Int])?.reduce(0, +) == 2 }
        until("the instruments in Mixed come back", 5) { (self.js("garden.S.mix.join()") as? String) == "5,8" }; let saved = (demo.unit.fullState?["botanical-garden"] as? [String: Any])?["values"] as? [String: Any]; XCTAssertEqual(saved?["mixed"] as? Int, 1 << 5 | 1 << 8)
        _ = js("document.querySelector('#night').click(); 1"); until("Night is remembered", 5) { UserDefaults.standard.dictionary(forKey: "look")?["night"] as? Bool == true }
        _ = js("document.querySelector('#seed').click(); 1"); until("a new seed clears the garden", 5) { self.demo.unit.plants().isEmpty && self.value("seed").value != 338 }; until("and shows its number", 5) { (self.js("garden.S.seed") as? Float) == self.value("seed").value }
        XCTAssertGreaterThan(demo.loudest, 0.05); print("GARDEN screen: \(js("innerWidth + ' x ' + innerHeight + ', ' + garden.view.cols + ' x ' + garden.view.rows + ' characters'") ?? "")")
    }
    func testItKeepsUp() {
        value("auto").value = 1; until("drawing", 10) { (self.js("garden.view.head") as? Int ?? 0) > 20 }
        _ = js("(() => { const v = garden.view, d = v.draw.bind(v); window.spent = 0; window.drawn = 0; v.draw = (a, b) => { const t = performance.now(); d(a, b); spent += performance.now() - t; drawn++; }; return 1; })()"); let from = Date(); RunLoop.current.run(until: from.addingTimeInterval(6)); until("it goes on drawing, also on a busy Mac", 40) { (self.js("drawn") as? Int ?? 0) > 40 }; let n = js("drawn") as? Int ?? 0; print("GARDEN drawing: \(n) pictures in \(Int(Date().timeIntervalSince(from))) s, \(js("(spent / drawn).toFixed(1)") ?? "") ms each")
    }
}
