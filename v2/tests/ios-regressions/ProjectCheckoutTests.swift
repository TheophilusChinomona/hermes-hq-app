import Testing
@testable import HermesHQNative

/// The coding project header has room for one Git fact. Project Details lists them all.
struct ProjectCheckoutTests {
    @Test func countsAndConflicts() {
        let clean = ProjectCheckout.words(conflicted: 0, changed: 0, ahead: 0, behind: 0)
        #expect(clean.details == ["Clean"] && clean.brief == "Clean")
        let one = ProjectCheckout.words(conflicted: nil, changed: 1, ahead: 2, behind: 3)
        #expect(one.details == ["1 changed file", "2 ahead", "3 behind"] && one.brief == "1 changed")
        let conflict = ProjectCheckout.words(conflicted: 2, changed: 140, ahead: nil, behind: nil)
        #expect(conflict.details == ["2 conflicts", "140 changed files"] && conflict.brief == "2 conflicts")
        let unknown = ProjectCheckout.words(conflicted: nil, changed: nil, ahead: nil, behind: nil)
        #expect(unknown.details.isEmpty && unknown.brief == nil)
    }
}
