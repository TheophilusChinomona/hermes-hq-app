import Foundation

// [grocery] A grocery cart's order card: the same `order_card` call, with a group (the recipe or list an item is
// for) and a backup on its items, a pickup time, and a total the store calls estimated. The app never works out a
// new price: changed quantities go back to the bot, which shows a new card with the store's own total.

nonisolated extension ShoppingCards {
    struct GroceryGroup: Hashable, Sendable {
        var name: String
        /// Indices in `order.items`.
        var items: [Int]
        /// nil when an item has no price.
        var subtotal: Double?
    }

    static let maxQuantity = 99

    /// PUT here says this app shows every item of an order over twenty; until then the add-on keeps to twenty.
    static let longOrdersPath = "/shopping/long/cards"

    static func longOrdersUntold(_ status: [String: Any]?) -> Bool {
        (status?["shoppingLongOrders"] as? NSNumber)?.boolValue == true
            && (status?["shoppingLongOrdersShown"] as? NSNumber)?.boolValue != true
    }

    /// Each item's amount for its whole line. A seller can list the price of one or of the line: the reading that adds
    /// up to the total is used.
    static func lineAmounts(_ o: Order) -> [Double?] {
        func cents(_ value: Double) -> Int { Int((value * 100).rounded()) }
        let rest = cents(o.total) - o.charges.reduce(0) { $0 + cents($1.amount) }
        let lines = o.items.reduce(0) { $0 + cents($1.price ?? 0) }
        let units = o.items.reduce(0) { $0 + cents($1.price ?? 0) * $1.qty }
        let each = lines != rest && units == rest
        return o.items.map { item in item.price.map { each ? Double(cents($0) * item.qty) / 100 : $0 } }
    }

    /// The items by group, in the order each group first appears. One group without a name when none has one.
    static func groceryGroups(_ o: Order) -> [GroceryGroup] {
        var groups: [GroceryGroup] = []
        for (index, item) in o.items.enumerated() {
            if let at = groups.firstIndex(where: { $0.name == item.group }) {
                groups[at].items.append(index)
            } else {
                groups.append(GroceryGroup(name: item.group, items: [index]))
            }
        }
        let amounts = lineAmounts(o), named = groups.contains { !$0.name.isEmpty }
        for at in groups.indices {
            let prices = groups[at].items.compactMap { amounts[$0] }
            if prices.count == groups[at].items.count { groups[at].subtotal = prices.reduce(0, +) }
            if named, groups[at].name.isEmpty { groups[at].name = "Other items" }
        }
        return groups
    }

    /// What Update Cart sends: the order is released without a charge, and the bot shows a new card. nil when nothing
    /// changed, a quantity can't be right, or every item would go (that is Cancel).
    static func changeMessage(_ o: Order, quantities: [Int: Int]) -> String? {
        guard o.isGrocery else { return nil }
        let changes = quantities.sorted { $0.key < $1.key }
        guard !changes.isEmpty else { return nil }
        var lines: [String] = []
        for (index, next) in changes {
            guard o.items.indices.contains(index) else { return nil }
            let item = o.items[index]
            guard next != item.qty, next >= 0, next <= max(maxQuantity, item.qty) else { return nil }
            let words = item.title.split(whereSeparator: \.isNewline).joined(separator: " ")
            let name = item.detail.isEmpty ? words : "\(words) (\(item.detail))"
            lines.append(next == 0 ? "- Remove \(name)" : "- \(name): \(next) instead of \(item.qty)")
        }
        guard changes.filter({ $0.value == 0 }).count < o.items.count else { return nil }
        return "[Hermes HQ order \(o.id): cancel]\n\(changeLead) Nothing should be charged. Cancel any pending payment request for it. "
            + "Make these changes in the same cart, then show me a new order_card with the new total and wait for my approval:\n"
            + lines.joined(separator: "\n")
    }

    static let changeLead = "Don't place this order yet."
}

nonisolated extension ShoppingCards.Order {
    /// Only a cart with grocery terms is drawn in groups; every other order keeps the ordinary card.
    var isGrocery: Bool { estimated || !pickup.isEmpty || items.contains { !$0.group.isEmpty || !$0.backup.isEmpty } }
}
