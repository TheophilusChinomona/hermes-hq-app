import Foundation

/// UIKit and SwiftUI views with String inputs use the same table as SwiftUI literals.
/// Only pass interface copy here. User text and route identifiers stay verbatim.
nonisolated func hqText(_ key: String) -> String {
    Bundle.main.localizedString(forKey: key, value: key, table: nil)
}

// The compact composer can shorten the recipient hint without inspecting the name.
nonisolated let hqMessagePrefix = hqText("Message %@").components(separatedBy: "%@")[0]
