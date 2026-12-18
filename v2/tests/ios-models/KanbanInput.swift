// Run with the patched KanbanCardDraft from HermesKit/Pages/KanbanModel.swift.
let profiles = [(id: "ivy", name: "Ivy"), (id: "ops", name: "Research Desk")]

func checkCard(_ text: String, title: String, who: String? = nil, priority: Int? = nil) {
    let draft = KanbanCardDraft(title: text)
    let card = draft.recognized(people: profiles)
    precondition(card == KanbanCardDraft(title: title, assignee: who, priority: priority), "Unexpected card for \(text)")
    precondition(draft.title == text)
}

checkCard("Fix login bug, assign to Ivy, high priority", title: "Fix login bug", who: "ivy", priority: 3)
checkCard("Build 💻, priority 10, assign to Research Desk.", title: "Build 💻", who: "ops", priority: 10)
checkCard("Review assigned to IVY low priority.", title: "Review", who: "ivy", priority: 1)
checkCard("Write notes @ops medium priority", title: "Write notes", who: "ops", priority: 2)
checkCard("   Ship urgent priority   ", title: "Ship", priority: 5)
checkCard("Track priority 0", title: "Track", priority: 0)
checkCard("Review high priority workflows", title: "Review high priority workflows")
checkCard("Message ops@ivy", title: "Message ops@ivy")
checkCard("Fix login, assign to Unknown", title: "Fix login, assign to Unknown")
checkCard("Never queue this, ready", title: "Never queue this, ready")

let ambiguous = KanbanCardDraft(title: "Check @ivy")
precondition(ambiguous.recognized(people: profiles + [("other", "Ivy")]) == ambiguous)
let manual = KanbanCardDraft(title: "New task", assignee: "", priority: 5)
precondition(manual.recognized(people: profiles) == manual)
var literal = KanbanCardDraft(title: "Call Ivy high priority", keepWords: true)
precondition(literal.recognized(people: profiles) == literal)
literal.update("Call Ivy low priority")
precondition(literal.recognized(people: profiles).priority == 1)
literal.assignee = "ops"
literal.update("")
precondition(literal == KanbanCardDraft())
print("Passed Kanban card titles, dictation, priority, known profiles and ambiguous assignments")
