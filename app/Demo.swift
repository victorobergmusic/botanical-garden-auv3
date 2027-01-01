#if DEBUG
import AVFoundation
import CoreAudioKit
import SwiftUI

/// The plugin inside the app, with a stand-in for a piano playing into it. For tests and pictures: nothing is heard.
final class Demo {
    /// nil when the plugin runs in its own process, as in a host
    let unit: GardenUnit!; let audioUnit: AUAudioUnit; private let engine = AVAudioEngine(), node: AVAudioUnit, out: AVAudioPCMBuffer; private var timer: Timer?; private(set) var loudest: Float = 0
    init(installed: Bool = false, instrument: Bool = false) throws {
        let what = AudioComponentDescription(componentType: instrument ? kAudioUnitType_MusicDevice : kAudioUnitType_MusicEffect, componentSubType: !installed ? 0x64656D6F : instrument ? 0x6764696E : 0x67646678, componentManufacturer: 0x564F6764, componentFlags: 0, componentFlagsMask: 0), f = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
        if !installed { AUAudioUnit.registerSubclass(GardenUnit.self, as: what, name: "Demo", version: 1) }; var made: AVAudioUnit?; AVAudioUnit.instantiate(with: what, options: installed ? .loadOutOfProcess : []) { u, _ in made = u }
        let end = Date().addingTimeInterval(30); while made == nil, Date() < end { RunLoop.current.run(until: Date().addingTimeInterval(0.02)) }
        guard let made, installed || made.auAudioUnit is GardenUnit else { throw NSError(domain: "Demo", code: 1) }
        node = made; audioUnit = made.auAudioUnit; unit = made.auAudioUnit as? GardenUnit; out = AVAudioPCMBuffer(pcmFormat: f, frameCapacity: 2048)!; try engine.enableManualRenderingMode(.offline, format: f, maximumFrameCount: 2048)
        var n = 0; let scale: [Double] = [0, 3, 5, 7, 10, 12, 15, 19]; var rings: [(at: Int, hz: Double, loud: Double)] = []; var next = 0, r: UInt64 = 7
        let chance = { () -> Double in r = r &* 6364136223846793005 &+ 1442695040888963407; return Double(r >> 33) / Double(1 << 31) }
        let source = AVAudioSourceNode(format: f) { _, _, frames, list in
            let b = UnsafeMutableAudioBufferListPointer(list)
            for i in 0..<Int(frames) {
                if n >= next { let step: Double = scale[min(7, Int(chance() * 8))]; let hz: Double = 146.8 * pow(2, step / 12); rings.append((n, hz, 0.12 + chance() * 0.2)); if rings.count > 6 { rings.removeFirst() }; next = n + Int((0.2 + chance() * 0.8) * 48000) }
                var x: Double = 0; for q in rings { let t: Double = Double(n - q.at) / 48000; x += q.loud * exp(-t / 0.6) * sin(6.283185 * q.hz * t) }
                for c in b { c.mData!.assumingMemoryBound(to: Float.self)[i] = Float(x) }; n += 1
            }
            return noErr
        }
        engine.attach(node); if !instrument { engine.attach(source); engine.connect(source, to: node, format: f) }; engine.connect(node, to: engine.mainMixerNode, format: f); try engine.start()
        timer = Timer.scheduledTimer(withTimeInterval: 1 / 30, repeats: true) { [weak self] _ in guard let self, (try? self.engine.renderOffline(1600, to: self.out)) == .success else { return }; let p = self.out.floatChannelData![0]; for i in 0..<Int(self.out.frameLength) { self.loudest = max(self.loudest, abs(p[i])) } }
    }
    func stop() { timer?.invalidate(); engine.stop() }
}
struct DemoView: UIViewRepresentable { let demo: Demo; func makeUIView(context: Context) -> GardenView { GardenView(unit: demo.unit) }; func updateUIView(_ v: GardenView, context: Context) {} }
/// The installed plugin with the view it gives to a host.
struct HostedView: UIViewControllerRepresentable {
    let instrument: Bool; private static var demo: Demo?
    func makeUIViewController(context: Context) -> UIViewController {
        let c = UIViewController(); c.view.backgroundColor = .systemPink                              // pink: no view arrived
        // From a timer: the screen must be up before anything waits for the other process
        Timer.scheduledTimer(withTimeInterval: 1, repeats: false) { _ in
            do { Self.demo = try Demo(installed: true, instrument: instrument) } catch { print("HOST no plugin: \(error)"); return }
            Timer.scheduledTimer(withTimeInterval: 25, repeats: false) { _ in print("HOST loudest \(Self.demo?.loudest ?? 0)"); fflush(stdout) }
            Self.demo?.audioUnit.requestViewController { v in DispatchQueue.main.async { print("HOST view: \(v.map { String(describing: type(of: $0)) } ?? "none")"); fflush(stdout); guard let v else { return }; c.addChild(v); v.view.frame = c.view.bounds; v.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]; c.view.addSubview(v.view); v.didMove(toParent: c) } }
        }
        return c
    }
    func updateUIViewController(_ c: UIViewController, context: Context) {}
}
#endif
