import SwiftUI
import AudioToolbox

/// The app carries the plugin. It has nothing to play itself.
@main struct BotanicalGardenApp: App {
    #if DEBUG
    private static let demo = CommandLine.arguments.contains("-garden") ? try? Demo() : nil
    #endif
    var body: some Scene { WindowGroup {
        #if DEBUG
        if let d = Self.demo { DemoView(demo: d).ignoresSafeArea() } else if CommandLine.arguments.contains("-host") { HostedView(instrument: CommandLine.arguments.contains("-instrument")).ignoresSafeArea() } else { usual }
        #else
        usual
        #endif
    } }
    @ViewBuilder private var usual: some View { if ProcessInfo.processInfo.arguments.contains("-controls"), let u = Self.sample { Controls(unit: u) } else { Welcome() } }
    private static let sample = try? GardenUnit(componentDescription: AudioComponentDescription(componentType: kAudioUnitType_MusicEffect, componentSubType: 0, componentManufacturer: 0, componentFlags: 0, componentFlagsMask: 0), options: [])
}
struct Welcome: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Botanical Garden").font(.system(size: 30, design: .monospaced))
            Text("This is a plugin. Open it in AUM or another host for Audio Units.")
            Text("1. Put an instrument at the top of a channel, for example a piano.\n2. Tap an empty slot below it and choose Audio Unit Extension, Effect, Botanical Garden.\n3. Play. What you play flows into the stream, and the plants drink from it.")
            Text("It is an instrument too. Choose Audio Unit Extension, Instrument, Botanical Garden at the top of a channel, and the garden plays by itself and from MIDI.")
        }.font(.system(size: 17, design: .monospaced)).padding(40).frame(maxWidth: 760, maxHeight: .infinity, alignment: .leading).frame(maxWidth: .infinity).background(Paper.day.ignoresSafeArea()).foregroundColor(Paper.ink)
    }
}
