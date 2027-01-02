import AVFoundation
import CoreAudioKit
import XCTest

/// Loads the installed plugin the way a host does, in its own process, and sends sound through it.
final class PluginTests: XCTestCase {
    let what = AudioComponentDescription(componentType: kAudioUnitType_MusicEffect, componentSubType: 0x67646678, componentManufacturer: 0x564F6764, componentFlags: 0, componentFlagsMask: 0)   // gdfx VOgd
    let instrument = AudioComponentDescription(componentType: kAudioUnitType_MusicDevice, componentSubType: 0x6764696E, componentManufacturer: 0x564F6764, componentFlags: 0, componentFlagsMask: 0)   // gdin VOgd
    let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!

    func load(_ which: AudioComponentDescription? = nil) throws -> AVAudioUnit {
        let what = which ?? self.what
        var found: AVAudioUnit?; var problem: Error?
        for _ in 0..<20 where AVAudioUnitComponentManager.shared().components(matching: what).isEmpty { RunLoop.current.run(until: Date().addingTimeInterval(1)) }
        let done = expectation(description: "loads"); AVAudioUnit.instantiate(with: what, options: .loadOutOfProcess) { found = $0; problem = $1; done.fulfill() }; wait(for: [done], timeout: 60)
        return try XCTUnwrap(found, "\(String(describing: problem))")
    }
    func value(_ u: AVAudioUnit, _ k: String) throws -> AUParameter { try XCTUnwrap(u.auAudioUnit.parameterTree?.allParameters.first { $0.identifier == k }, k) }
    /// Plucked tones for some seconds, through the plugin.
    func play(_ u: AVAudioUnit, seconds: Int, silentAfter: Int = 999) throws -> (sent: [Float], heard: [Float]) {
        let engine = AVAudioEngine(); try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 512); var n = 0; var sent: [Float] = [], heard: [Float] = []
        let tones: [Double] = [220, 330, 262]
        let source = AVAudioSourceNode(format: format) { _, _, frames, list in
            let b = UnsafeMutableAudioBufferListPointer(list)
            for i in 0..<Int(frames) {
                let t: Double = Double(n) / 48000, k: Double = t.truncatingRemainder(dividingBy: 0.5), hz: Double = tones[Int(t * 2) % 3], fade: Double = 0.3 * exp(-k * 5), wave: Double = sin(2 * Double.pi * hz * t)
                let x: Float = Int(t) < silentAfter ? Float(fade * wave) : 0
                for c in b { c.mData!.assumingMemoryBound(to: Float.self)[i] = x }; sent.append(x); n += 1
            }
            return noErr
        }
        engine.attach(source); engine.attach(u); engine.connect(source, to: u, format: format); engine.connect(u, to: engine.mainMixerNode, format: format); try engine.start()
        let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 512)!
        while heard.count < seconds * 48000 { XCTAssertEqual(try engine.renderOffline(512, to: out), .success); heard.append(contentsOf: UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength))) }
        engine.stop(); engine.detach(u); return (sent, heard)
    }
    func rms(_ x: ArraySlice<Float>) -> Float { (x.reduce(0) { $0 + $1 * $1 } / Float(max(1, x.count))).squareRoot() }

    func testSoundPassesAndPlantsAnswer() throws {
        let u = try load(); try value(u, "mix").value = 1; let r = try play(u, seconds: 24, silentAfter: 16); let peak = r.heard.map(abs).max()!
        XCTAssertFalse(r.heard.contains { !$0.isFinite }); XCTAssertGreaterThan(rms(r.heard[(8 * 48000)...]), 0.01, "the plants are silent"); XCTAssertLessThanOrEqual(peak, 1); XCTAssertGreaterThan(rms(r.heard[(17 * 48000)..<(20 * 48000)]), 0.001, "nothing rings on")
        print("GARDEN wet: rms \(rms(r.heard[(8 * 48000)...])), peak \(peak)")
    }
    func testDryIsUntouched() throws {
        let u = try load(); try value(u, "mix").value = 0; let r = try play(u, seconds: 6); var worst: Float = 0
        var lag = 0; var least = Float.infinity                       // the delay at which the two agree best
        for l in 0..<2048 { var sum: Float = 0; for i in 96000..<98000 { let d: Float = r.heard[i] - r.sent[i - l]; sum += abs(d) }; if sum < least { least = sum; lag = l } }
        for i in 48000..<(5 * 48000) { worst = max(worst, abs(r.heard[i] - r.sent[i - lag])) }; print("GARDEN dry: delay \(lag) samples, largest difference \(worst)"); XCTAssertLessThan(worst, 1e-4)
    }
    func testSettingsAreSaved() throws {
        let u = try load(); try value(u, "mist").value = 0.77; try value(u, "auto").value = 1; _ = try play(u, seconds: 12)
        let state = try XCTUnwrap(u.auAudioUnit.fullState), g = try XCTUnwrap(state["botanical-garden"] as? [String: Any]), plants = try XCTUnwrap(g["plants"] as? [[String: Any]]); XCTAssertFalse(plants.isEmpty)
        let data = try PropertyListSerialization.data(fromPropertyList: state, format: .binary, options: 0), back = try XCTUnwrap(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
        let v = try load(); v.auAudioUnit.fullState = back; XCTAssertEqual(try value(v, "mist").value, 0.77, accuracy: 1e-4); let again = try XCTUnwrap((v.auAudioUnit.fullState?["botanical-garden"] as? [String: Any])?["plants"] as? [[String: Any]])
        XCTAssertEqual(again.map { $0["type"] as? Int }, plants.map { $0["type"] as? Int }); XCTAssertEqual(again.count, plants.count); try value(v, "auto").value = 0; let r = try play(v, seconds: 10); XCTAssertGreaterThan(rms(r.heard[(4 * 48000)...]), 0.005); print("GARDEN saved: \(plants.count) plants, \(data.count) bytes")
    }
    /// The instrument, alone in a channel. `each` is called before every block of 512 samples.
    func listen(_ u: AVAudioUnit, seconds: Int, each: (Int) -> Void = { _ in }) throws -> [Float] {
        let engine = AVAudioEngine(); try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 512); engine.attach(u); engine.connect(u, to: engine.mainMixerNode, format: format); try engine.start()
        let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 512)!; var heard: [Float] = []
        while heard.count < seconds * 48000 { each(heard.count); XCTAssertEqual(try engine.renderOffline(512, to: out), .success); heard.append(contentsOf: UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength))) }
        engine.stop(); engine.detach(u); return heard
    }
    func testInstrumentPlaysByItself() throws {
        let u = try load(instrument); XCTAssertEqual(u.auAudioUnit.inputBusses.count, 0); XCTAssertNil(u.auAudioUnit.parameterTree?.allParameters.first { $0.identifier == "mix" }); XCTAssertEqual(try value(u, "along").value, 1)
        let x = try listen(u, seconds: 30), peak = x.map(abs).max()!; XCTAssertFalse(x.contains { !$0.isFinite }); XCTAssertGreaterThan(rms(x[(8 * 48000)...]), 0.01); XCTAssertLessThanOrEqual(peak, 1)
        let plants = (u.auAudioUnit.fullState?["botanical-garden"] as? [String: Any])?["plants"] as? [Any]; XCTAssertGreaterThan(plants?.count ?? 0, 1); print("GARDEN instrument: rms \(rms(x[(8 * 48000)...])), peak \(peak), \(plants?.count ?? 0) plants")
    }
    /// Which plants may grow, and your own scale, are kept in a session. One saved before they existed still opens.
    func testPlantsAndScaleAreSaved() throws {
        let u = try load(instrument); try value(u, "scale").value = 5; var s = try XCTUnwrap(u.auAudioUnit.fullState), g = try XCTUnwrap(s["botanical-garden"] as? [String: Any]), v = try XCTUnwrap(g["values"] as? [String: Any]); XCTAssertEqual((v["kinds"] as? NSNumber)?.intValue, 127); XCTAssertEqual((v["own"] as? NSNumber)?.intValue, 0); XCTAssertEqual((v["scale"] as? NSNumber)?.intValue, 5)
        v["kinds"] = 64; v["own"] = 0x0C3; g["values"] = v; s["botanical-garden"] = g; let w = try load(instrument); w.auAudioUnit.fullState = s; let x = try listen(w, seconds: 25); XCTAssertGreaterThan(rms(x[(8 * 48000)...]), 0.003)
        let after = try XCTUnwrap(w.auAudioUnit.fullState?["botanical-garden"] as? [String: Any]), vs = try XCTUnwrap(after["values"] as? [String: Any]), kinds = (after["plants"] as? [[String: Any]] ?? []).compactMap { ($0["type"] as? NSNumber)?.intValue }; XCTAssertEqual((vs["kinds"] as? NSNumber)?.intValue, 64); XCTAssertEqual((vs["own"] as? NSNumber)?.intValue, 0x0C3); XCTAssertFalse(kinds.isEmpty); XCTAssertTrue(kinds.allSatisfy { $0 == 6 }); print("GARDEN only orchids: \(kinds)")
        v["kinds"] = nil; v["own"] = nil; g["values"] = v; s["botanical-garden"] = g; let old = try load(instrument); old.auAudioUnit.fullState = s; let o = (old.auAudioUnit.fullState?["botanical-garden"] as? [String: Any])?["values"] as? [String: Any]; XCTAssertEqual((o?["kinds"] as? NSNumber)?.intValue, 127)
    }
    /// Both start with the climate that belongs to seed 338, and only the instrument can leave the tempo of the host.
    func testItStartsLikeTheWebVersion() throws {
        for w in [what, instrument] { let u = try load(w); XCTAssertEqual(try value(u, "seed").value, 338); for (k, x) in ["tempo": 57, "root": 1, "mist": 0.54, "cycle": 0.31, "growth": 0.58, "nature": 0.58] as [String: Float] { XCTAssertEqual(try value(u, k).value, x, accuracy: 1e-4, k) } }
        XCTAssertEqual(try value(try load(instrument), "sync").value, 0); XCTAssertNil(try load().auAudioUnit.parameterTree?.allParameters.first { $0.identifier == "sync" })
    }
    func testInstrumentPlaysFromMIDI() throws {
        let u = try load(instrument); try value(u, "along").value = 0; try value(u, "auto").value = 0; try value(u, "voice").value = 0; try value(u, "autumn").value = 0
        let x = try listen(u, seconds: 10) { n in if n == 512 * 400 { let note: [UInt8] = [0x90, 62, 110]; u.auAudioUnit.scheduleMIDIEventBlock?(AUEventSampleTimeImmediate, 0, 3, note) } }
        let before = x[0..<(512 * 400)].map(abs).max()!, after = rms(x[(512 * 400)..<(512 * 400 + 24000)]); print("GARDEN MIDI: \(before) before the note, rms \(after) after"); XCTAssertLessThan(before, 0.001); XCTAssertGreaterThan(after, 0.003)
    }
    func testInstrumentIsSaved() throws {
        let u = try load(instrument); try value(u, "rain").value = 0.83; try value(u, "along").value = 0; let data = try PropertyListSerialization.data(fromPropertyList: try XCTUnwrap(u.auAudioUnit.fullState), format: .binary, options: 0)
        let v = try load(instrument); v.auAudioUnit.fullState = try XCTUnwrap(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]); XCTAssertEqual(try value(v, "rain").value, 0.83, accuracy: 1e-4); XCTAssertEqual(try value(v, "along").value, 0)
    }
    /// Both at once in one process, as when a piano channel has the effect and another channel the instrument.
    func testBothAtOnce() throws {
        let a = try load(), b = try load(instrument); try value(a, "mist").value = 0.11; try value(b, "mist").value = 0.99; XCTAssertEqual(try value(a, "mist").value, 0.11, accuracy: 1e-4); let y = try listen(b, seconds: 10), x = try play(a, seconds: 10).heard; XCTAssertGreaterThan(rms(x[96000...]), 0.01); XCTAssertGreaterThan(rms(y[96000...]), 0.01)
    }
    func testItHasAView() throws {
        for w in [what, instrument] { let u = try load(w), done = expectation(description: "view"); var view: UIViewController?; u.auAudioUnit.requestViewController { view = $0; done.fulfill() }; wait(for: [done], timeout: 30); XCTAssertNotNil(view) }
    }
}
