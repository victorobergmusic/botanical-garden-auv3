import SwiftUI
import AudioToolbox

enum Paper { static let day = Color(red: 0.855, green: 0.898, blue: 0.788), ink = Color(red: 0.063, green: 0.212, blue: 0.173), night = Color(red: 0.039, green: 0.137, blue: 0.110) }

/// One value of the Audio Unit, kept in step with the host's automation.
final class Dial: ObservableObject, Identifiable {
    let parameter: AUParameter; private var token: AUParameterObserverToken?
    @Published var value: Float
    init(_ p: AUParameter) { parameter = p; value = p.value; token = p.token(byAddingParameterObserver: { [weak self] _, v in DispatchQueue.main.async { if let self, self.value != v { self.value = v } } }) }
    deinit { if let token { parameter.removeParameterObserver(token) } }
    func set(_ v: Float) { value = v; parameter.setValue(v, originator: token) }
}

final class Garden: ObservableObject {
    let unit: GardenUnit; let dials: [String: Dial]; @Published var plants: [String] = []; private var timer: Timer?
    static let names = ["Vine", "Bamboo", "Dandelion", "Water lily", "Fern", "Moss", "Orchid"]
    init(_ u: GardenUnit) {
        unit = u; dials = Dictionary(uniqueKeysWithValues: (u.parameterTree?.allParameters ?? []).map { ($0.identifier, Dial($0)) })
        timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
            guard let self else { return }
            let now = self.unit.plants().map { p -> String in let s = p["semi"] as? Int ?? 0; return "\(Self.names[min(6, p["type"] as? Int ?? 0)]) \(s > 0 ? "+" : "")\(s)" }
            if now != self.plants { self.plants = now }
        }
    }
    deinit { timer?.invalidate() }
}

struct Controls: View {
    @StateObject private var garden: Garden
    init(unit: GardenUnit) { _garden = StateObject(wrappedValue: Garden(unit)) }
    private let sliders = ["mix", "input", "rain", "cutting", "growth", "wind", "stream", "cycle", "echo", "mist", "sway", "autumn", "volume"]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 10) {
                    Text("Botanical Garden").font(.system(size: 22, design: .monospaced)); Spacer()
                    Switch(name: "Self-seeding", dial: garden.dials["auto"]); Switch(name: "Mist last", dial: garden.dials["mistLast"]); Switch(name: "Ensemble", dial: garden.dials["along"])
                    Button("New seed") { garden.unit.plantSeed(Int.random(in: 1...9999)) }.buttonStyle(Box(on: false))
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 230), spacing: 28)], spacing: 16) { ForEach(sliders, id: \.self) { k in if let d = garden.dials[k] { Fader(dial: d) } } }
                HStack(spacing: 10) {
                    Text("Plants").font(.system(size: 17, design: .monospaced)); Spacer()
                    Menu("Plant") { ForEach(Array(Garden.names.enumerated()), id: \.offset) { i, n in Menu(n) { ForEach(Array([24, 19, 12, 7, 0, -5, -12, -17, -24].enumerated()), id: \.offset) { j, s in Button("\(s > 0 ? "+" : "")\(s) semitones") { garden.unit.addPlant(at: Double.random(in: 0.05...0.5), height: (Double(j) + 0.5) / 9, type: i) } } } } }.buttonStyle(Box(on: false))
                    Button("Clear") { garden.unit.clearPlants() }.buttonStyle(Box(on: false))
                }
                Text(garden.plants.isEmpty ? "Nothing growing yet. Play something, or plant." : garden.plants.joined(separator: "   ")).font(.system(size: 15, design: .monospaced)).fixedSize(horizontal: false, vertical: true)
            }.padding(20)
        }.background(Paper.day).foregroundColor(Paper.ink).tint(Paper.ink)
    }
}

struct Fader: View {
    @ObservedObject var dial: Dial
    private var text: String {
        switch dial.parameter.identifier {
        case "mix": return dial.value < 0.005 ? "dry" : dial.value > 0.995 ? "wet" : "\(Int((dial.value * 100).rounded()))% wet"
        case "input": return String(format: "%.1f×", dial.value)
        case "stream": return ["1/8", "1/6", "1/4", "1/3", "3/8", "1/2", "2/3", "3/4", "1/1"][Int((dial.value * 8).rounded())]
        default: return "\(Int((dial.value * 100).rounded()))"
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack { Text(dial.parameter.displayName); Spacer(); Text(text) }.font(.system(size: 15, design: .monospaced))
            Slider(value: Binding(get: { dial.value }, set: { dial.set($0) }), in: dial.parameter.minValue...dial.parameter.maxValue).accessibilityLabel(dial.parameter.displayName)
        }
    }
}
struct Switch: View {
    let name: String; @ObservedObject var dial: Dial
    init(name: String, dial: Dial?) { self.name = name; self.dial = dial ?? Dial(AUParameterTree.createParameter(withIdentifier: "none", name: "", address: 0, min: 0, max: 1, unit: .boolean, unitName: nil, flags: [], valueStrings: nil, dependentParameters: nil)) }
    var body: some View { Button(name) { dial.set(dial.value > 0.5 ? 0 : 1) }.buttonStyle(Box(on: dial.value > 0.5)) }
}
struct Box: ButtonStyle {
    let on: Bool
    func makeBody(configuration c: Configuration) -> some View { c.label.font(.system(size: 14, design: .monospaced)).lineLimit(1).padding(.horizontal, 12).frame(minHeight: 40).background(on || c.isPressed ? Paper.ink : Paper.day).foregroundColor(on || c.isPressed ? Paper.day : Paper.ink).border(Paper.ink) }
}
