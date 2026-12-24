import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes110DictationLimitTests")
@MainActor
struct Hermes110DictationLimitTests {
    final class Recorder: DictationCapturing {
        var level: Double = 0.4
        private(set) var finished = 0
        func begin() async throws {}
        func finish() async -> DictationTake? { finished += 1; return nil }
        func cancel() {}
    }

    private func limit(_ value: JSONValue) -> Int {
        TalkConfig(config: ["voice": ["max_recording_seconds": value]]).maxRecordingSeconds
    }

    @Test func zeroOrLessIsNoLimitAndAnythingUnreadableIsTheDefault() {
        #expect(limit(0) == 0)
        #expect(limit(-30) == 0)
        #expect(limit(1) == 1 && limit(0.4) == 1 && limit(300) == 300)
        #expect(limit(601) == 600 && limit(1e30) == 600)
        #expect(limit("soon") == 120 && limit(true) == 120)
        #expect(TalkConfig(config: [:]).maxRecordingSeconds == 120, "an older gateway without the key")
    }

    @Test func aNoLimitDictationNeverCountsDown() {
        #expect(DictationController.secondsLeft(elapsed: 100_000, limit: 0) == nil)
        #expect(DictationController.spoken(phase: .recording, elapsed: 125, limit: 0) == "Dictating, 2:05")
    }

    private func start(limit: Int, scale: Double) async -> (DictationController, Recorder) {
        KeepAwake.reset()
        AudioSessionCoordinator.shared.reset()
        let recorder = Recorder()
        let dictation = DictationController(eventCenter: NotificationCenter())
        var config = TalkConfig()
        config.maxRecordingSeconds = limit
        let loaded = config
        dictation.canListenLocally = { false }
        dictation.makeWords = { _ in nil }
        dictation.tapsMicrophone = false
        dictation.makeRecorder = { recorder }
        dictation.loadConfig = { _ in loaded }
        dictation.holdsLeases = false
        dictation.haptics = false
        dictation.isOnScreen = { true }
        dictation.onNotice = { _, _ in }
        dictation.clockScale = scale
        dictation.start(in: FakeTalkChat()) { _ in }
        _ = await waitUntil { dictation.phase == .recording }
        return (dictation, recorder)
    }

    @Test func zeroKeepsRecordingPastTheOldLimit() async throws {
        let (dictation, recorder) = await start(limit: 0, scale: 3_000)
        #expect(dictation.limit == 0)
        #expect(await waitUntil { dictation.elapsed > 700 })
        #expect(dictation.phase == .recording && recorder.finished == 0)
        dictation.cancel()
    }

    @Test func aDictationWithoutALimitStillStopsBeforeTheUploadCap() async {
        let (dictation, recorder) = await start(limit: 0, scale: 100_000)
        #expect(await waitUntil { recorder.finished == 1 })
        #expect(!dictation.isActive || dictation.phase == .transcribing)
        dictation.cancel()
    }

    @Test func settingsAcceptZeroAndSayWhatItMeans() {
        let key = "voice.max_recording_seconds"
        #expect(VoiceSettingsCatalog.numberProblem(key: key, value: 0) == nil)
        #expect(VoiceSettingsCatalog.numberProblem(key: key, value: -1) != nil)
        #expect(VoiceSettingsCatalog.numberProblem(key: key, value: 601) != nil)
        #expect(VoiceSettingsCatalog.descriptions[key]?.contains("0 means no limit") == true)
    }
}
