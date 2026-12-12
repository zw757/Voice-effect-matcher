import AppKit
import AVFoundation
import JavaScriptCore
import OSLog
import Speech

// The audio tap stays installed while recognition advances to the next phrase.
private final class SpeechFeed {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?

    func route(to next: SFSpeechAudioBufferRecognitionRequest?) {
        lock.lock()
        let previous = request
        request = next
        lock.unlock()
        previous?.endAudio()
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        lock.lock()
        defer { lock.unlock() }
        request?.append(buffer)
    }
}

private enum ListeningLanguage: String, CaseIterable {
    case bilingual = "bilingual"
    case english = "en-US"
    case mandarin = "zh-CN"

    var title: String {
        switch self {
        case .bilingual: return "English + 普通话"
        case .english: return "English"
        case .mandarin: return "普通话 (Mandarin)"
        }
    }
}

final class PetApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let log = Logger(subsystem: "app.voicematch.desktop-pet", category: "Listening")
    private let pet = PetView(frame: NSRect(x: 0, y: 0, width: 222, height: 162))
    private var panel: NSPanel!
    private var language = ListeningLanguage(rawValue: UserDefaults.standard.string(forKey: "ListeningLanguage") ?? "") ?? .bilingual
    private var recognizer: SFSpeechRecognizer?
    private var bilingual: BilingualSpeech?
    private var isRecognizing: Bool { bilingual != nil || task != nil }
    private let engine = AVAudioEngine()
    private let js = JSContext()!
    private var task: SFSpeechRecognitionTask?
    private var tapInstalled = false
    private var receivedAudio = false
    private var active = false
    private let feed = SpeechFeed()
    private var phraseID = UUID()
    private var playbackID = UUID()
    private var session = UUID()
    private var silence: Timer?
    private var lastPhrase = ""
    private var loudUntil = Date.distantPast
    private var player: AVPlayer?
    private var playbackObservation: NSKeyValueObservation?
    private var itemObservation: NSKeyValueObservation?
    private var clipLimit: Any?
    private var playbackNotifications: [NSObjectProtocol] = []
    private var playbackTimeout: Timer?
    private var idleFailures = 0
    private var details = ""
    private var menuItem: NSStatusItem!

    func applicationDidFinishLaunching(_ notification: Notification) {
        panel = NSPanel(contentRect: pet.bounds, styleMask: [.borderless, .nonactivatingPanel],
                        backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.contentView = pet
        if let screen = NSScreen.main?.visibleFrame {
            panel.setFrameOrigin(NSPoint(x: screen.maxX - pet.bounds.width - 20, y: screen.minY + 20))
        }
        panel.setFrameAutosaveName("VoiceMatchPetPosition")
        pet.toggle = { [weak self] in self?.toggle() }
        pet.setAccessibilityElement(true)
        pet.setAccessibilityRole(.button)
        pet.setAccessibilityLabel("Headphone fish, VoiceMatch desktop pet")
        let menu = NSMenu()
        menu.delegate = self
        pet.menu = menu
        menuItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        menuItem.button?.image = NSImage(systemSymbolName: "fish.fill", accessibilityDescription: "VoiceMatch Pet")
        menuItem.menu = menu
        panel.orderFrontRegardless()
        guard let url = Bundle.main.url(forResource: "matcher", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else {
            fail("Rebuild the pet to restore its sound catalog.")
            return
        }
        js.evaluateScript(source)
        start()
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        menu.addItem(withTitle: details.isEmpty ? pet.mood.rawValue : details, action: nil, keyEquivalent: "")
        menu.addItem(withTitle: active ? "Pause listening" : "Start listening",
                     action: #selector(toggle), keyEquivalent: "").target = self
        let languages = NSMenu()
        for option in ListeningLanguage.allCases {
            let item = languages.addItem(withTitle: option.title, action: #selector(selectLanguage(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = option.rawValue
            item.state = language == option ? .on : .off
        }
        menu.addItem(withTitle: "Listening language", action: nil, keyEquivalent: "").submenu = languages
        if pet.mood == .problem {
            for (name, pane) in [("Microphone Settings…", "Privacy_Microphone"),
                                 ("Speech Recognition Settings…", "Privacy_SpeechRecognition")] {
                let item = menu.addItem(withTitle: name, action: #selector(openSettings(_:)), keyEquivalent: "")
                item.representedObject = pane
                item.target = self
            }
        }
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit VoiceMatch Pet", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    }

    @objc private func selectLanguage(_ sender: NSMenuItem) {
        guard let code = sender.representedObject as? String, let selected = ListeningLanguage(rawValue: code),
              selected != language else { return }
        language = selected
        UserDefaults.standard.set(code, forKey: "ListeningLanguage")
        if active { start() }
    }

    @objc private func openSettings(_ sender: NSMenuItem) {
        guard let pane = sender.representedObject as? String,
              let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?" + pane) else { return }
        NSWorkspace.shared.open(url)
    }

    private func show(_ mood: PetMood, _ caption: String = "", detail: String = "") {
        pet.mood = mood
        pet.caption = caption
        details = detail.isEmpty ? caption : detail
        pet.toolTip = [details.isEmpty ? mood.rawValue : details, "Click to pause or resume. Drag to move. Right-click for options."].joined(separator: "\n")
        pet.setAccessibilityValue(details.isEmpty ? mood.rawValue : details)
        menuItem.button?.toolTip = pet.toolTip
    }

    @objc private func toggle() {
        if active {
            active = false
            clearSession()
            show(.paused)
        } else { start() }
    }

    private func start() {
        active = true
        idleFailures = 0
        clearSession()
        let id = session
        pet.transcript = ""
        show(.waiting, "Microphone access")
        AVCaptureDevice.requestAccess(for: .audio) { allowed in
            DispatchQueue.main.async {
                guard self.session == id else { return }
                guard allowed else { self.fail("Allow VoiceMatch Pet in Microphone Settings."); return }
                self.show(.waiting, "Speech access")
                SFSpeechRecognizer.requestAuthorization { status in
                    DispatchQueue.main.async {
                        guard self.session == id else { return }
                        guard status == .authorized else {
                            self.fail("Allow VoiceMatch Pet in Speech Recognition Settings.")
                            return
                        }
                        self.listen()
                    }
                }
            }
        }
    }

    private func clearSession() {
        session = UUID()
        receivedAudio = false
        engine.stop()
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        loudUntil = .distantPast
        bilingual?.stop()
        bilingual = nil
        clearPhrase()
        stopPlayback()
    }

    private func clearPhrase() {
        phraseID = UUID()
        silence?.invalidate()
        silence = nil
        lastPhrase = ""
        feed.route(to: nil)
        task?.cancel()
        task = nil
    }

    private func stopPlayback() {
        playbackID = UUID()
        playbackTimeout?.invalidate()
        playbackTimeout = nil
        playbackObservation = nil
        itemObservation = nil
        if let clipLimit { player?.removeTimeObserver(clipLimit); self.clipLimit = nil }
        playbackNotifications.forEach(NotificationCenter.default.removeObserver)
        playbackNotifications.removeAll()
        player?.pause()
        player = nil
    }

    private func fail(_ message: String) {
        active = false
        clearSession()
        show(.problem, "Listening stopped", detail: message)
        pet.transcript = message
    }

    private func listen() {
        clearSession()
        guard active else { return }
        if language == .bilingual {
            bilingual = BilingualSpeech(preview: { [weak self] text in
                self?.pet.transcript = text
            }, completed: { [weak self] text in
                self?.pet.transcript = text
                self?.react(text)
            })
            guard bilingual != nil else {
                fail("English + 普通话 needs both on-device speech recognizers. Choose a single listening language to continue.")
                return
            }
        } else {
            recognizer = SFSpeechRecognizer(locale: Locale(identifier: language.rawValue))
        }
        let input = engine.inputNode
        // Capture the default input directly. Clip playback uses a separate AVPlayer.
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            fail("Select a microphone in Sound Settings, then click to retry.")
            return
        }
        let id = session
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [feed, bilingual] buffer, _ in
            if bilingual == nil { feed.append(buffer) }
            guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            var energy: Float = 0
            for i in 0..<Int(buffer.frameLength) { energy += samples[i] * samples[i] }
            let power = Double(energy) / Double(buffer.frameLength)
            let loud = power > 0.018
            let copy = bilingual == nil ? nil : BilingualSpeech.copy(buffer)
            DispatchQueue.main.async {
                guard self.session == id else { return }
                if let copy { bilingual?.accept(copy, rms: sqrt(power)) }
                if !self.receivedAudio {
                    self.receivedAudio = true
                    self.log.info("Microphone frames received")
                }
                if loud { self.loudUntil = Date().addingTimeInterval(0.35) }
                self.updateListeningMood()
            }
        }
        tapInstalled = true
        do { try engine.start() }
        catch { fail("Couldn’t start the microphone. Check Sound Settings and retry."); return }
        if bilingual == nil { recognizeNextPhrase() }
        else { updateListeningMood() }
    }

    private func updateListeningMood() {
        guard active, player == nil, playbackTimeout == nil, isRecognizing else { return }
        let mood: PetMood = Date() < loudUntil ? .shouting : .listening
        if pet.mood != mood { show(mood) }
    }

    private func recognizeNextPhrase() {
        clearPhrase()
        guard active else { return }
        guard let recognizer, recognizer.isAvailable else {
            fail("\(language.title) speech recognition is unavailable. Click to retry or change the listening language.")
            return
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        let id = phraseID
        feed.route(to: request)
        task = recognizer.recognitionTask(with: request) { result, error in
            DispatchQueue.main.async {
                guard self.phraseID == id else { return }
                if let result {
                    let phrase = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !phrase.isEmpty {
                        if self.lastPhrase.isEmpty { self.log.info("Speech transcribed") }
                        self.lastPhrase = phrase
                        self.pet.transcript = phrase
                        self.idleFailures = 0
                        self.silence?.invalidate()
                        if result.isFinal { self.react(phrase); return }
                        self.silence = Timer.scheduledTimer(withTimeInterval: 1.2, repeats: false) { _ in
                            if self.phraseID == id { self.react(phrase) }
                        }
                    }
                }
                if error != nil || result?.isFinal == true {
                    if !self.lastPhrase.isEmpty { self.react(self.lastPhrase); return }
                    // A recognizer can finish during a quiet stretch. Back off on repeated errors.
                    self.idleFailures = min(5, self.idleFailures + 1)
                    self.clearPhrase()
                    let retry = self.phraseID
                    if self.player == nil { self.show(.waiting, "Reconnecting") }
                    DispatchQueue.main.asyncAfter(deadline: .now() + Double(self.idleFailures)) {
                        if self.phraseID == retry { self.recognizeNextPhrase() }
                    }
                }
            }
        }
        updateListeningMood()
    }

    private func react(_ phrase: String) {
        if bilingual == nil { recognizeNextPhrase() }
        guard active else { return }
        guard let sound = js.objectForKeyedSubscript("matchPhrase")?.call(withArguments: [phrase]),
              let file = sound.forProperty("file")?.toString(), let name = sound.forProperty("name")?.toString(),
              let url = URL(string: "https://soundbuttonsworld.com/sounds/")?.appendingPathComponent(file) else {
            fail("Couldn’t select a sound. Rebuild the pet and try again.")
            return
        }
        let retryURL = URL(string: "https://voice-effect-matcher.vercel.app/audio/")?.appendingPathComponent(file)
        playClip(name, at: url, retryURL: retryURL)
    }

    private func playClip(_ name: String, at url: URL, retryURL: URL?) {
        stopPlayback()
        let id = playbackID
        show(.choosing, "Loading clip", detail: name)
        let item = AVPlayerItem(url: url)
        let output = AVPlayer(playerItem: item)
        player = output
        func done(_ failed: Bool) {
            guard playbackID == id else { return }
            if failed, let retryURL {
                playClip(name, at: retryURL, retryURL: nil)
                return
            }
            stopPlayback()
            if failed {
                show(.waiting, "Clip unavailable", detail: "Couldn’t play " + name)
                playbackTimeout = Timer.scheduledTimer(withTimeInterval: 1.4, repeats: false) { [weak self] _ in
                    guard let self else { return }
                    self.playbackTimeout = nil
                    if !self.isRecognizing { self.show(.waiting, "Reconnecting") }
                    else { self.updateListeningMood() }
                }
            } else if !isRecognizing {
                show(.waiting, "Reconnecting")
            } else {
                updateListeningMood()
            }
        }
        for event in [AVPlayerItem.didPlayToEndTimeNotification, AVPlayerItem.failedToPlayToEndTimeNotification] {
            playbackNotifications.append(NotificationCenter.default.addObserver(forName: event, object: item, queue: .main) { _ in
                done(event == AVPlayerItem.failedToPlayToEndTimeNotification)
            })
        }
        clipLimit = output.addBoundaryTimeObserver(forTimes: [NSValue(time: CMTime(seconds: 4, preferredTimescale: 600))], queue: .main) {
            done(false)
        }
        itemObservation = item.observe(\.status, options: [.initial, .new]) { item, _ in
            if item.status == .failed { DispatchQueue.main.async { done(true) } }
        }
        playbackObservation = output.observe(\.timeControlStatus, options: [.new]) { output, _ in
            DispatchQueue.main.async {
                if self.playbackID == id && output.timeControlStatus == .playing {
                    self.show(.playing, "♫ " + name, detail: "Playing " + name)
                }
            }
        }
        playbackTimeout = Timer.scheduledTimer(withTimeInterval: 12, repeats: false) { _ in done(true) }
        output.play()
    }

    func applicationWillTerminate(_ notification: Notification) {
        active = false
        clearSession()
    }
}

let application = NSApplication.shared
let delegate = PetApp()
application.delegate = delegate
application.setActivationPolicy(.accessory)
application.run()
