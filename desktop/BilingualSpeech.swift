import AVFoundation
import Speech

// Apple permits one active recognition task at a time. Keep a short phrase in
// memory so both local recognizers hear identical audio. Capture can continue
// while the preceding phrase gets its second reading.
final class BilingualSpeech {
    private final class Phrase {
        var buffers: [AVAudioPCMBuffer] = []
        var seconds = 0.0
        var quiet = 0.0
        var ended = false
    }

    private struct Reading {
        let text: String
        let confidence: Double

        init(_ transcription: SFTranscription) {
            text = transcription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
            let segments = transcription.segments
            let duration = segments.reduce(0) { $0 + $1.duration }
            confidence = segments.reduce(0) { $0 + Double($1.confidence) * $1.duration } / max(0.001, duration)
        }
    }

    private let english: SFSpeechRecognizer
    private let mandarin: SFSpeechRecognizer
    private let preview: (String) -> Void
    private let completed: (String) -> Void
    private var capturing: Phrase?
    private var queue: [Phrase] = []
    private var lead: [AVAudioPCMBuffer] = []
    private var leadSeconds = 0.0
    private var noise = 0.001
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var reading: Reading?
    private var firstReading: Reading?
    private var secondPass = false
    private var firstIsEnglish = true
    private var timeout: Timer?
    private var generation = UUID()
    private var stopped = false

    init?(preview: @escaping (String) -> Void, completed: @escaping (String) -> Void) {
        guard let en = SFSpeechRecognizer(locale: Locale(identifier: "en-US")),
              let zh = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")),
              en.isAvailable, zh.isAvailable, en.supportsOnDeviceRecognition, zh.supportsOnDeviceRecognition else { return nil }
        english = en
        mandarin = zh
        self.preview = preview
        self.completed = completed
    }

    // Call on the audio tap before returning its borrowed buffer to AVAudioEngine.
    static func copy(_ input: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard let buffer = AVAudioPCMBuffer(pcmFormat: input.format, frameCapacity: input.frameLength) else { return nil }
        buffer.frameLength = input.frameLength
        let source = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input.audioBufferList))
        let dest = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
        for (a, b) in zip(source, dest) {
            if let src = a.mData, let dst = b.mData { memcpy(dst, src, Int(a.mDataByteSize)) }
        }
        return buffer
    }

    // All session state is owned by the main queue.
    func accept(_ buffer: AVAudioPCMBuffer, rms: Double) {
        guard !stopped else { return }
        let seconds = Double(buffer.frameLength) / buffer.format.sampleRate
        let voiced = rms > max(0.003, min(0.03, noise * 3))
        if capturing == nil {
            if !voiced {
                noise += 0.04 * (rms - noise)
                lead.append(buffer)
                leadSeconds += seconds
                while leadSeconds > 0.25, lead.count > 1 {
                    let old = lead.removeFirst()
                    leadSeconds -= Double(old.frameLength) / old.format.sampleRate
                }
                return
            }
            let phrase = Phrase()
            phrase.buffers = lead
            lead = []
            leadSeconds = 0
            capturing = phrase
            queue.append(phrase)
            // Bound memory if the speech service stalls over several consecutive phrases.
            if queue.count > 5 { queue.remove(at: 1) }
        }
        guard let phrase = capturing else { return }
        phrase.buffers.append(buffer)
        phrase.seconds += seconds
        phrase.quiet = voiced ? 0 : phrase.quiet + seconds
        if request == nil { startPass() }
        else if queue.first === phrase && !secondPass { request?.append(buffer) }
        if phrase.quiet >= 0.8 || phrase.seconds >= 15 {
            phrase.ended = true
            capturing = nil
            if queue.first === phrase && !secondPass {
                request?.endAudio()
                setDeadline()
            }
        }
    }

    private func startPass() {
        guard !stopped, let phrase = queue.first else { return }
        let recognizer = firstIsEnglish != secondPass ? english : mandarin
        let stream = SFSpeechAudioBufferRecognitionRequest()
        stream.requiresOnDeviceRecognition = true
        stream.shouldReportPartialResults = true
        request = stream
        reading = nil
        let id = UUID()
        generation = id
        task = recognizer.recognitionTask(with: stream) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self, self.generation == id else { return }
                if let result {
                    let next = Reading(result.bestTranscription)
                    if !next.text.isEmpty {
                        self.reading = next
                        if !self.secondPass { self.preview(next.text) }
                    }
                }
                if result?.isFinal == true || error != nil {
                    // If the service closes early, keep capturing through the pause.
                    if !phrase.ended && !self.secondPass { return }
                    self.finishPass()
                }
            }
        }
        for buffer in phrase.buffers { stream.append(buffer) }
        if phrase.ended { stream.endAudio(); setDeadline() }
    }

    private func setDeadline() {
        timeout?.invalidate()
        timeout = Timer.scheduledTimer(withTimeInterval: 3, repeats: false) { [weak self] _ in self?.finishPass() }
    }

    private func finishPass() {
        guard !stopped, !queue.isEmpty else { return }
        generation = UUID()
        timeout?.invalidate()
        task?.cancel()
        task = nil
        request = nil
        if !secondPass {
            firstReading = reading
            secondPass = true
            startPass()
            return
        }
        let en = firstIsEnglish ? firstReading : reading
        let zh = firstIsEnglish ? reading : firstReading
        // Mandarin can produce an all-English phonetic guess. Prefer the English
        // decoder for that case; compare acoustic confidence for Chinese text.
        let hasChinese = zh?.text.range(of: #"\p{Han}"#, options: .regularExpression) != nil
        let useMandarin = zh != nil && (en == nil || (hasChinese && (zh?.confidence ?? 0) > (en?.confidence ?? 0)))
        let winner = useMandarin ? zh : en
        firstReading = nil
        secondPass = false
        queue.removeFirst()
        if let winner {
            firstIsEnglish = !useMandarin
            completed(winner.text)
        }
        startPass()
    }

    func stop() {
        stopped = true
        generation = UUID()
        timeout?.invalidate()
        request?.endAudio()
        task?.cancel()
        queue.removeAll()
        capturing = nil
        lead.removeAll()
    }
}
