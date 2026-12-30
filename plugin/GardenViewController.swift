import CoreAudioKit
import SwiftUI

/// What the host loads: it makes the Audio Unit and shows its controls.
public class GardenViewController: AUViewController, AUAudioUnitFactory {
    private var unit: GardenUnit?

    public func createAudioUnit(with description: AudioComponentDescription) throws -> AUAudioUnit {
        let made = try GardenUnit(componentDescription: description, options: [])
        DispatchQueue.main.async { self.unit = made; if self.isViewLoaded { self.show() } }
        return made
    }
    public override func viewDidLoad() { super.viewDidLoad(); preferredContentSize = CGSize(width: 900, height: 620); view.backgroundColor = UIColor(Paper.day); show() }

    private func show() {
        guard let unit, children.isEmpty else { return }
        let host = UIHostingController(rootView: Controls(unit: unit)); addChild(host); host.view.frame = view.bounds; host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]; view.addSubview(host.view); host.didMove(toParent: self)
    }
}
