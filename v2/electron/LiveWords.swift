// The Electron recorder feeds the same 16 kHz mono s16le stream to this helper
// or the chosen gateway. The helper never opens a microphone or writes audio.
import Foundation
#if compiler(>=6.2) && canImport(Speech)
import AVFAudio
import Speech
#endif

private func send(_ values: [String: String]) {
    guard var data = try? JSONSerialization.data(withJSONObject: values) else { return }
    data.append(10)
    FileHandle.standardOutput.write(data)
}

#if compiler(>=6.2) && canImport(Speech)
@available(macOS 26, *)
private func model(_ locale: Locale) async -> (Locale, any SpeechModule)? {
    if SpeechTranscriber.isAvailable,
       let match = await SpeechTranscriber.supportedLocale(equivalentTo: locale) {
        let transcriber = SpeechTranscriber(locale: match, transcriptionOptions: [],
                                            reportingOptions: [.volatileResults,.fastResults], attributeOptions: [])
        return (match,transcriber)
    }
    if let match = await DictationTranscriber.supportedLocale(equivalentTo: locale) {
        return (match,DictationTranscriber(locale: match, preset: .progressiveLongDictation))
    }
    return nil
}

private final class Chunk: @unchecked Sendable {
    private var buffer: AVAudioPCMBuffer?
    private let lock = NSLock()
    init(_ value: AVAudioPCMBuffer) { buffer = value }
    func take() -> AVAudioPCMBuffer? {
        lock.lock()
        defer { buffer = nil; lock.unlock() }
        return buffer
    }
}

private enum Failure: Error { case unavailable, format }

@available(macOS 26, *)
private func stream(_ module: any SpeechModule, _ target: AVAudioFormat) async throws {
    let source = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
    let converter = source == target ? nil : AVAudioConverter(from: source, to: target)
    if source != target && converter == nil { throw Failure.format }
    let analyzer = SpeechAnalyzer(modules: [module])
    let (sequence, continuation) = AsyncStream<AnalyzerInput>.makeStream()
    let reading = Task.detached { () throws -> String in
        var settled = ""
        func report(_ words: String, _ final: Bool) {
            let part = words.trimmingCharacters(in: .whitespacesAndNewlines)
            let text = [settled,part].filter { !$0.isEmpty }.joined(separator: " ")
            if final { settled = text }
            send(["type":"partial","text":text])
        }
        if let speech = module as? SpeechTranscriber {
            for try await result in speech.results { report(String(result.text.characters),result.isFinal) }
        } else if let speech = module as? DictationTranscriber {
            for try await result in speech.results { report(String(result.text.characters),result.isFinal) }
        }
        return settled
    }
    try await analyzer.prepareToAnalyze(in: target)
    try await analyzer.start(inputSequence: sequence)
    send(["type":"ready"])
    var pending = Data()
    while let bytes = try FileHandle.standardInput.read(upToCount: 6400), !bytes.isEmpty {
        pending.append(bytes)
        let count = pending.count / 2
        if count == 0 { continue }
        guard let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: AVAudioFrameCount(count)),
              let channel = input.int16ChannelData?[0] else { throw Failure.format }
        input.frameLength = AVAudioFrameCount(count)
        pending.copyBytes(to: UnsafeMutableBufferPointer(start: channel, count: count), count: count*2)
        pending = Data(pending.dropFirst(count*2))
        if let converter {
            let length = AVAudioFrameCount(Double(count) * target.sampleRate / source.sampleRate) + 64
            guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: length) else { throw Failure.format }
            let chunk = Chunk(input)
            var error: NSError?
            let status = converter.convert(to: out, error: &error) { _, state in
                if let value = chunk.take() { state.pointee = .haveData; return value }
                state.pointee = .noDataNow
                return nil
            }
            guard status != .error else { throw Failure.format }
            if out.frameLength > 0 { continuation.yield(AnalyzerInput(buffer: out)) }
        } else {
            continuation.yield(AnalyzerInput(buffer: input))
        }
    }
    guard pending.isEmpty else { throw Failure.format }
    continuation.finish()
    try await analyzer.finalizeAndFinishThroughEndOfInput()
    let text = try await reading.value
    send(["type":"final","transcript":text])
}

@available(macOS 26, *)
private func run(_ mode: String, _ locale: Locale) async throws {
    guard let (language,module) = await model(locale) else { throw Failure.unavailable }
    let id = language.identifier
    if mode == "install" {
        _ = try await AssetInventory.reserve(locale: language)
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
            try await request.downloadAndInstall()
        }
    }
    switch await AssetInventory.status(forModules: [module]) {
    case .installed:
        if mode == "listen" {
            guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else {
                throw Failure.format
            }
            try await stream(module,format)
        } else {
            send(["type":"installed","language":id])
        }
    case .supported,.downloading:
        send(["type":"missing","language":id])
    default: throw Failure.unavailable
    }
}
#endif

#if compiler(>=6.2) && canImport(Speech)
if #available(macOS 26, *), CommandLine.arguments.count == 3 {
    if CommandLine.arguments[1] == "languages" {
        var offered: [Locale] = SpeechTranscriber.isAvailable ? await SpeechTranscriber.supportedLocales : []
        offered += await DictationTranscriber.supportedLocales
        send(["type":"languages","languages":offered.map { $0.identifier(.bcp47) }.joined(separator: " ")])
        exit(0)
    }
    do {
        let language = CommandLine.arguments[2]
        let locale = language == "system" ? Locale(identifier: Locale.preferredLanguages.first ?? Locale.current.identifier) : Locale(identifier: language)
        try await run(CommandLine.arguments[1],locale)
    } catch { send(["type":"unavailable"]) }
} else { send(["type":"unavailable"]) }
#else
send(["type":"unavailable"])
#endif
