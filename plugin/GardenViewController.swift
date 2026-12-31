import CoreAudioKit
import SwiftUI
import UIKit

/// What the host loads: it makes the Audio Unit and shows its controls.
public class GardenViewController: AUViewController, AUAudioUnitFactory {
    private var unit: GardenUnit?

    public func createAudioUnit(with description: AudioComponentDescription) throws -> AUAudioUnit {
        let made = try GardenUnit(componentDescription: description, options: [])
        DispatchQueue.main.async { self.unit = made; if self.isViewLoaded { self.show() } }
        return made
    }
    public override func viewDidLoad() { super.viewDidLoad(); preferredContentSize = CGSize(width: 1024, height: 700); view.backgroundColor = UIColor(Paper.day); show() }

    private func show() {
        guard let unit, view.subviews.isEmpty else { return }
        let garden = GardenView(unit: unit); garden.frame = view.bounds; garden.autoresizingMask = [.flexibleWidth, .flexibleHeight]; view.addSubview(garden)
    }
}
