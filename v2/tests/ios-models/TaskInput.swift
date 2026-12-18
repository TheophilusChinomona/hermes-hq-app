import Foundation

// Exercise the same English date and time defaults as the native editor.
let calendar = Calendar(identifier: .gregorian)
let now = calendar.date(from: DateComponents(year: 2026, month: 12, day: 14, hour: 9))!
func quickTask(_ words: String) -> TodoQuickRead {
    TodoQuickParse.read(words, now: now, calendar: calendar, metadata: false)
}
let call = quickTask("Call Alex tomorrow at 3")
precondition(call.title == "Call Alex" && call.hasTime)
precondition(call.due == calendar.date(from: DateComponents(year: 2026, month: 12, day: 15, hour: 15)))
let water = quickTask("Water the plants every day at 9am")
precondition(water.title == "Water the plants" && water.repeatRule == "daily" && water.hasTime)
precondition(quickTask("Bring 1/2 gallon of paint").due == nil)
precondition(quickTask("Review #234 p1").title == "Review #234 p1")
precondition(quickTask("tomorrow").title == "tomorrow")
print("Passed relative dates, recurring tasks, times and literal task titles")
