// Copy into a disposable native HQ Tests directory. All records are fictional.
import Foundation
import Testing
@testable import HermesHQNative

@MainActor @Suite(.serialized)
struct HQParityExamples {
    @Test func silenceIsAnEntireAssistantReply() {
        for token in ["[SILENT]", "*NO_REPLY*", "NO REPLY.", "[静默]", "*(no user-facing response)*"] {
            #expect(Hydration.isSilentWords(token))
        }
        #expect(!Hydration.isSilentWords("Discuss the word [SILENT] here."))
        #expect(!Hydration.isSilentWords("[SILENT"))
    }

    @Test func reasoningIsRemovedOnlyInProse() {
        for key in ["think", "thinking", "reasoning", "thought", "reasoning_scratchpad", "scratchpad", "analysis"] {
            #expect(ReasoningTags.strip("<\(key)>FictionalPrivateNote</\(key)>VisibleAnswer") == "VisibleAnswer")
        }
        let backtick = String(UnicodeScalar(96))
        for example in [backtick + "<think>literal</think>" + backtick,
                        String(repeating: backtick, count: 3) + "xml\n<think>code_sample</think>\n" + String(repeating: backtick, count: 3)] {
            #expect(ReasoningTags.strip(example) == example)
        }
        #expect(ReasoningTags.strip("<think>HiddenOpeningDemo").isEmpty)
        #expect(ReasoningTags.strip("<think>InterimPrivateDemo", streaming: true).isEmpty)
        #expect(ReasoningTags.strip("<think>FinalPrivateDemo</think>PublicReplyDemo") == "PublicReplyDemo")
    }

    private func call(_ name: String, _ args: String) -> ToolCall {
        ToolCall(id: "fixture-" + name, name: name, title: name, argsText: args, summary: nil, state: .done,
                 durationSeconds: nil)
    }

    @Test func draftAndQuestion() {
        #expect(DraftCards.id(app: "Slack", to: "#demo", subject: "", body: "The fictional draft is here.") == "d-65609f1b")
        #expect(DraftCards.draft(call("draft_message", ##"{"app":"Slack","to":"#demo","body":"Fictional text to review."}"##)) != nil)
        #expect(AskCards.parse(call("ask_to_act", #"{"question":"Choose an example folder?","choices":["North","South"]}"#)) != nil)
    }

    @Test func messageAlert() {
        let args = ##"{"app":"Slack","from":"Ivy","where":"#demo","body":"The sample invitation arrived."}"##
        #expect(MessageAlertCards.parse(call("notify_message", args)) != nil)
    }

    @Test func productAndOrder() {
        let pack = #"{"products":[{"title":"Example hiking pack","store":"Test Outfitters","price":41,"currency":"USD","url":"https://example.com/catalog/pack"}]}"#
        let shoes = #"{"store":"Test Outfitters","items":[{"title":"Example hiking shoes","qty":1,"price":41}],"total":41,"currency":"USD"}"#
        #expect(ShoppingCards.products(call("show_products", pack)) != nil)
        #expect(ShoppingCards.order(call("order_card", shoes)) != nil)
    }

    @Test func flightAndHotel() {
        let flight = #"{"flights":[{"airline":"Fictional Air","origin":"SFO","destination":"JFK","flight_number":"FA 411","price":225,"currency":"USD","url":"https://example.com/catalog/flight"}]}"#
        let hotel = #"{"hotels":[{"name":"Fictional Bay Inn","price_per_night":60,"total":120,"currency":"USD","url":"https://example.com/catalog/hotel"}]}"#
        #expect(TravelCards.flights(call("show_flights", flight)) != nil)
        #expect(TravelCards.hotels(call("show_hotels", hotel)) != nil)
    }

    @Test func admittedSuggestionsRequireTheResult() throws {
        let args = #"{"ok":true,"tasks":[{"card_id":"pt-demo","title":"Outline a fictional agenda","pitch":"Prepare the agenda for the demo.","action_prompt":"Create a local outline."}]}"#
        let value = try #require(ChatJSON.parse(string: args))
        #expect(ProactiveDeckCards.admitted(args: [:], result: value) != nil)
        #expect(ProactiveDeckCards.admitted(args: [:], result: nil) == nil)
    }
}
