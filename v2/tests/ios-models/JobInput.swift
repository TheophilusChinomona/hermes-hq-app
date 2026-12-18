// Run via bash scripts/check-mobile-workspace.sh. Compile against the patched
// JobSchedule.swift and PagesRegex.swift without UIKit or a gateway.
import Foundation

nonisolated enum HostWord { static let phrase = "the gateway" }
nonisolated enum JobWords {
    static let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    static let shortDays = days.map { String($0.prefix(3)) }

    static func nextCronFire(_ line: String, after: Date, offset: Int?, calendar: Calendar) -> Date? {
        fatalError("Draft recognition should not calculate the next run")
    }

    static func describeCron(_ line: String) -> String? {
        fatalError("The input should only suggest editable schedules")
    }
}

@main
struct JobInputTests {
    static func main() {
        let examples = [
            ("every morning at 8", "0 8 * * *"),
            ("weekdays at 10:20pm", "20 22 * * 1-5"),
            ("every weekday at 9", "0 9 * * 1-5"),
            ("every weekend at 9", "0 9 * * 0,6"),
            ("EVERY SUNDAY AT 8:30 AM", "30 8 * * 0"),
            ("every Thursday at 5 P.M.", "0 17 * * 4"),
            ("daily at 12 am", "0 0 * * *"),
            ("every day at 12pm", "0 12 * * *"),
            ("every evening at 6", "0 18 * * *"),
            ("every evening at 19:40", "40 19 * * *"),
            ("monthly", "0 9 1 * *"),
            ("weekly", "0 9 * * 1"),
            ("every hour", "0 * * * *"),
            ("every 15 minutes!", "*/15 * * * *"),
            ("hourly", "0 * * * *")
        ]
        for (suffix, expected) in examples {
            let draft = JobInputDraft(text: "Summarize 🍀, " + suffix)
            precondition(draft.schedule == expected, "Unexpected schedule for \(suffix)")
            precondition(draft.prompt == "Summarize 🍀")
            precondition(JobSchedule.frequency(for: expected) != .custom)
        }
        for prompt in ["Send daily at 24:00", "Send weekdays at 8:99", "Send weekly at 18 pm",
                       "Send every hour at 8", "every morning", "Send everyday notes",
                       "Wanted summary", "Send every day at", "Schedule every other day"] {
            let draft = JobInputDraft(text: prompt)
            precondition(draft.schedule == nil && draft.prompt == prompt, "Unexpected suggestion for \(prompt)")
        }

        var draft = JobInputDraft(text: "Summarize my emails every morning at 8")
        precondition(draft.prompt == "Summarize my emails")
        draft.chosenSchedule = JobSchedule.expression(for: .weekdays, keeping: draft.schedule!)
        precondition(JobSchedule.summary(.weekdays, expr: draft.schedule!) == "Weekdays at 8:00 AM")
        draft.update("Summarize open tasks every morning at 8")
        precondition(draft.schedule == "0 8 * * 1-5")
        draft.update("Summarize open tasks every morning at 9")
        precondition(draft.schedule == "0 9 * * *")
        draft.keepWords = true
        precondition(draft.schedule == nil && draft.prompt == draft.text)
        draft.update("")
        precondition(draft == JobInputDraft())

        draft.chosenSchedule = JobFrequency.hourly.presetExpr
        draft.update("Check the build")
        precondition(draft.schedule == "0 * * * *" && draft.prompt == draft.text)
        print("Passed job recurrence, validation, editable schedule and draft reset checks")
    }
}
