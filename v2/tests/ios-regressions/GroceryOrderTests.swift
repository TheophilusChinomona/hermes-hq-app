import Testing
import UIKit
@testable import HermesHQNative

@MainActor
@Suite("Grocery carts on the order card")
struct GroceryOrderTests {
    private func order(_ change: (inout [String: JSONValue]) -> Void = { _ in }) throws -> ShoppingCards.Order {
        var args = FakeChatSession.groceryOrder
        change(&args)
        return try #require(ShoppingCards.order(args))
    }

    private func message(_ o: [String: JSONValue], id: String = "g1") -> ChatMessage {
        let call = ToolCall(id: id, name: ShoppingCards.orderTool, title: "", argsText: ChatJSON.stringify(.object(o)), summary: nil,
                            state: .done, durationSeconds: nil)
        return ChatMessage(id: "m-" + id, role: .assistant, parts: [.tool(call)], timestamp: Date(), rowId: 1)
    }

    private func you(_ text: String) -> ChatMessage {
        ChatMessage(id: "u", role: .user, parts: [.text(text)], timestamp: Date(), rowId: 2)
    }

    private func row(_ messages: [ChatMessage], expanded: Set<String> = []) throws -> OrderCardRow {
        var input = ChatRowBuilder.Input(messages: messages, isRunning: false, botName: "Ivy", expanded: expanded)
        input.shopping = ShoppingCards.answers(messages)
        for row in ChatRowBuilder.build(input) {
            if case .prompt(let p) = row.kind, case .order(let card) = p.kind { return card }
        }
        throw CocoaError(.featureUnsupported)
    }

    @Test func everyItemCountsInTheIdTheAddOnMakes() throws {
        let o = try order()
        #expect(o.items.count == 32 && o.isGrocery)
        #expect(o.id == "o-e311e537")
        #expect(o.items[0].backup == "store brand" && o.pickup == "Main Street, today 10–11 AM")
    }

    @Test func groupsAddUp() throws {
        let groups = ShoppingCards.groceryGroups(try order())
        #expect(groups.map(\.name) == ["Taco night", "Veggie soup", "My usual"])
        #expect(groups.map { String(format: "%.2f", $0.subtotal ?? -1) } == ["21.50", "26.25", "132.00"])
        // The price of one: the line still shows what all of them cost.
        let each = try order { a in
            a["items"] = .array([.object(["title": .string("Jar"), "qty": .number(3), "price": .number(4), "group": .string("A")]),
                                 .object(["title": .string("Loose"), "price": .number(1)])])
            a["charges"] = .array([]); a["total"] = .number(13)
        }
        #expect(ShoppingCards.lineAmounts(each) == [12, 1])
        #expect(ShoppingCards.groceryGroups(each).map(\.name) == ["A", "Other items"])
    }

    @Test func payHasNoCushion() throws {
        let text = ShoppingCards.payMessage(try order())
        #expect(text.contains("Example Market, estimated total $189.35. Place it only if the checkout still shows exactly this estimated total."))
        #expect(ShoppingCards.bubbleWords(text) == "Pay about $189.35")
        #expect(ShoppingCards.orderAnswer(in: text)?.answer == .pay)
    }

    @Test func changesReleaseTheOrderAndNeverPay() throws {
        let o = try order()
        let text = try #require(ShoppingCards.changeMessage(o, quantities: [2: 0, 0: 2]))
        #expect(text.hasPrefix("[Hermes HQ order \(o.id): cancel]\nDon't place this order yet. Nothing should be charged."))
        #expect(text.hasSuffix(":\n- Black beans (15 oz can): 2 instead of 1\n- Remove Tortillas (Pack of 10)"))
        #expect(!text.contains("$") && ShoppingCards.bubbleWords(text) == "Cart changes")
        let sent = try row([message(FakeChatSession.groceryOrder), you(text)])
        #expect(sent.state == .changed && ShoppingCards.status(sent.state, o) == "Cart changes sent. Nothing was charged.")
        let plain = try row([message(FakeChatSession.groceryOrder), you(ShoppingCards.cancelMessage(o))])
        #expect(plain.state == .cancelled)
        for bad in [[:], [0: 1], [0: -1], [0: 100], [99: 2], Dictionary(uniqueKeysWithValues: (0..<32).map { ($0, 0) })] {
            #expect(ShoppingCards.changeMessage(o, quantities: bad) == nil)
        }
    }

    @Test func theSheetKeepsOneItem() throws {
        let o = try order { $0["items"] = .array([.object(["title": .string("Milk"), "group": .string("A")]), .object(["title": .string("Parsley")])]) }
        let sheet = CartQuantitiesSheet(order: o) { _ in }
        sheet.loadViewIfNeeded()
        #expect(sheet.navigationItem.rightBarButtonItem?.isEnabled == false)
        sheet.set(0, to: 0); sheet.set(1, to: 0)
        #expect(sheet.changes == [0: 0])
        #expect(sheet.navigationItem.rightBarButtonItem?.isEnabled == true)
        sheet.set(0, to: 1)
        #expect(sheet.changes.isEmpty && sheet.navigationItem.rightBarButtonItem?.isEnabled == false)
    }

    @Test func groupsOpenAndTheCardFitsEverySize() throws {
        let sent = message(FakeChatSession.groceryOrder)
        let first = try row([sent])
        #expect(first.openGroups == [0])
        let turned = try row([sent], expanded: [OrderCardRow.groupKey(first.rowId, 0), OrderCardRow.groupKey(first.rowId, 2)])
        #expect(turned.openGroups == [2])
        for card in [first, turned] {
            for category in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
                for width: CGFloat in [320, 402, 834] {
                    guard case .prompt(let l) = OrderCardLayout.make(card, gap: 6, width: width, category: category).content,
                          case .order(let g)? = l.shopping, let frame = l.cardFrame else { Issue.record("No card"); return }
                    #expect(g.buttons.count == 2 && g.payTitle == "Pay about $189.35" && g.changeItems != nil)
                    #expect(g.groups.map(\.open) == [0, 1, 2].map(card.openGroups.contains))
                    let hits = (g.groups.map(\.frame) + [g.changeItems!] + g.buttons.map(\.1).sorted { $0.minY < $1.minY })
                    for hit in hits { #expect(hit.height >= 44 && frame.contains(hit)) }
                    for t in l.texts { #expect(frame.insetBy(dx: -1, dy: -1).contains(t.frame)) }
                }
            }
        }
    }

    @Test func ordinaryOrdersKeepTheirCard() throws {
        let o: [String: JSONValue] = ["store": .string("Example Outfitters"), "total": .number(5), "items": .array([.object(["title": .string("Pen")])])]
        let card = try row([message(o)])
        #expect(!card.order.isGrocery && card.openGroups.isEmpty)
        #expect(ShoppingCards.changeMessage(card.order, quantities: [0: 2]) == nil)
    }

    @Test func longOrdersAreAnnouncedOnce() {
        #expect(ShoppingCards.longOrdersUntold(["shoppingLongOrders": true]))
        #expect(!ShoppingCards.longOrdersUntold(["shoppingLongOrders": true, "shoppingLongOrdersShown": true]))
        #expect(!ShoppingCards.longOrdersUntold(["shoppingCards": true]))
    }
}
