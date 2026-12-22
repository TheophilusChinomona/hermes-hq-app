import Foundation
import Testing
@testable import HermesHQNative

@MainActor struct CompletionVolumeTests {
    @Test func levelAndSearch() {
        #expect(CompletionVolume.gain(nil) == 0.65)
        #expect(CompletionVolume.gain(0) == 0)
        #expect(CompletionVolume.gain(175) == 1)
        #expect(SoundsHapticsRows.contains("row:completion-volume"))
    }

    @Test func everyPresetHasHeadroom() throws {
        for preset in CompletionSoundVariant.presets {
            let wav = try #require(preset.id == 1 ? CompletionCueSynth.wavData() : CompletionSoundVariant.wavData(preset.id))
            var peak = 0
            for i in stride(from: 44, to: wav.count, by: 2) {
                let sample = UInt16(wav[i]) | UInt16(wav[i + 1]) << 8
                peak = max(peak, abs(Int(Int16(bitPattern: sample))))
            }
            #expect((22935...22938).contains(peak))
        }
    }
}
