import AVFoundation
import CoreAudioKit
import XCTest

/// Loads the installed plugin the way a host does, in its own process, and sends sound through it.
final class PluginTests: XCTestCase {
    let what = AudioComponentDescription(componentType: kAudioUnitType_MusicEffect, componentSubType: 0x67646678, componentManufacturer: 0x564F6764, componentFlags: 0, componentFlagsMask: 0)   // gdfx VOgd
    let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!

    func load() throws -> AVAudioUnit {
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
    func testItHasAView() throws {
        let u = try load(), done = expectation(description: "view"); var view: UIViewController?; u.auAudioUnit.requestViewController { view = $0; done.fulfill() }; wait(for: [done], timeout: 30); XCTAssertNotNil(view)
    }
}
