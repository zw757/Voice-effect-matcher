import AppKit
import ImageIO

enum PetMood: String {
    case waiting = "Getting ready", listening = "Listening", shouting = "Shouting!"
    case choosing = "Picking a sound", playing = "Playing", paused = "Paused", problem = "Needs attention"
}

final class PetView: NSView {
    var mood = PetMood.waiting {
        didSet {
            if mood != oldValue { animationStart = ProcessInfo.processInfo.systemUptime }
            needsDisplay = true
        }
    }
    var caption = "" { didSet { needsDisplay = true } }
    var transcript = "" {
        didSet {
            guard transcript != oldValue else { return }
            setAccessibilityHelp(transcript.isEmpty ? nil : "Heard: " + transcript)
            needsDisplay = true
        }
    }
    var toggle: (() -> Void)?
    private var down = NSPoint.zero
    private var origin = NSPoint.zero
    private var dragged = false
    private var lastDragPoint = NSPoint.zero
    private var turnPointX: CGFloat = 0
    private var facesRight = false
    private var swimDistance: CGFloat = 0
    private var animation: Timer?
    private var animationStart = ProcessInfo.processInfo.systemUptime

    private let poses: [NSImage] = {
        guard let url = Bundle.main.url(forResource: "headphone-fish", withExtension: "png"),
              let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let sheet = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return [] }
        let side = sheet.width / 4
        return (0..<8).compactMap { index in
            let cell = CGRect(x: index % 4 * side, y: index / 4 * side, width: side, height: side)
            guard let pose = sheet.cropping(to: cell) else { return nil }
            return NSImage(cgImage: pose, size: cell.size)
        }
    }()

    // Bend only the tail of the side-eye pose. Cache one stroke cycle at sprite resolution.
    private lazy var swimFrames: [NSImage] = {
        guard poses.indices.contains(7),
              let fish = poses[7].cgImage(forProposedRect: nil, context: nil, hints: nil) else { return [] }
        let width = fish.width, height = fish.height
        let tailRoot = width * 7 / 10
        let bodyRect = CGRect(x: 0, y: 0, width: tailRoot, height: height)
        guard let body = fish.cropping(to: bodyRect) else { return [] }
        let tail = (tailRoot..<width).map { x in
            fish.cropping(to: CGRect(x: x, y: 0, width: 1, height: height))
        }
        return (0..<16).compactMap { frame in
            guard let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                         bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                         bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            canvas.interpolationQuality = .none
            canvas.draw(body, in: bodyRect)
            let phase = Double(frame) * 2 * .pi / 16
            for (i, strip) in tail.enumerated() {
                guard let strip else { continue }
                let t = Double(i) / Double(tail.count - 1)
                let offset = Double(height) * 0.09 * t * t * sin(phase - t)
                canvas.draw(strip, in: CGRect(x: Double(tailRoot + i), y: offset.rounded(),
                                              width: 1, height: Double(height)))
            }
            guard let image = canvas.makeImage() else { return nil }
            return NSImage(cgImage: image, size: poses[7].size)
        }
    }()

    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        animation?.invalidate()
        if window != nil {
            animation = Timer.scheduledTimer(withTimeInterval: 0.12, repeats: true) { [weak self] _ in
                self?.needsDisplay = true
            }
        }
    }

    override func mouseDown(with event: NSEvent) {
        guard let window else { return }
        down = window.convertPoint(toScreen: event.locationInWindow)
        origin = window.frame.origin
        dragged = false
        lastDragPoint = down
        turnPointX = down.x
        facesRight = false
        swimDistance = 0
    }

    override func mouseDragged(with event: NSEvent) {
        guard let window else { return }
        let p = window.convertPoint(toScreen: event.locationInWindow)
        guard dragged || hypot(p.x - down.x, p.y - down.y) > 3 else { return }
        dragged = true
        swimDistance += hypot(p.x - lastDragPoint.x, p.y - lastDragPoint.y)
        lastDragPoint = p
        if abs(p.x - turnPointX) > 2 {
            facesRight = p.x > turnPointX
            turnPointX = p.x
        }
        window.setFrameOrigin(NSPoint(x: origin.x + p.x - down.x, y: origin.y + p.y - down.y))
        needsDisplay = true
        displayIfNeeded()
    }

    override func mouseUp(with event: NSEvent) {
        if !dragged { toggle?() }
        dragged = false
        needsDisplay = true
    }
    override func accessibilityPerformPress() -> Bool { toggle?(); return true }

    override func draw(_ dirtyRect: NSRect) {
        let animated = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        let elapsed = ProcessInfo.processInfo.systemUptime - animationStart
        let pose: Int
        var bob: CGFloat = 0
        switch mood {
        case .waiting: pose = 0
        case .listening:
            let phase = elapsed.truncatingRemainder(dividingBy: 4)
            pose = animated && phase > 3.75 ? 0 : (animated && phase > 2.3 ? 7 : 1)
            if animated { bob = 1.5 * sin(elapsed * 2) }
        case .shouting: pose = 2
        case .choosing: pose = 3
        case .playing:
            pose = 4
            if animated { bob = 3 * sin(elapsed * 8) }
        case .paused: pose = 5
        case .problem: pose = 6
        }
        if poses.indices.contains(pose) {
            let rect = NSRect(x: bounds.midX - 45, y: 1 + bob, width: 90, height: 90)
            NSGraphicsContext.current?.imageInterpolation = .high
            var sprite = poses[pose]
            NSGraphicsContext.saveGraphicsState()
            if dragged {
                sprite = animated && !swimFrames.isEmpty ? swimFrames[Int(swimDistance / 6) % swimFrames.count] : poses[7]
                if facesRight {
                    let flip = NSAffineTransform()
                    flip.translateX(by: 2 * bounds.midX, yBy: 0)
                    flip.scaleX(by: -1, yBy: 1)
                    flip.concat()
                }
            }
            sprite.draw(in: dragged ? rect.offsetBy(dx: 0, dy: -bob) : rect, from: .zero,
                        operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            NSGraphicsContext.restoreGraphicsState()
        }
        let ink = NSColor(srgbRed: 0.13, green: 0.14, blue: 0.21, alpha: 1)
        let label = caption.isEmpty ? mood.rawValue : caption
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        paragraph.lineBreakMode = .byTruncatingTail
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 12, weight: .semibold),
            .foregroundColor: NSColor.white, .paragraphStyle: paragraph
        ]
        let size = (label as NSString).size(withAttributes: attributes)
        let width = min(bounds.width - 6, ceil(size.width) + 22)
        let badge = NSRect(x: (bounds.width-width)/2, y: 92, width: width, height: 24)
        ink.withAlphaComponent(0.94).setFill()
        NSBezierPath(roundedRect: badge, xRadius: 12, yRadius: 12).fill()
        (label as NSString).draw(in: badge.insetBy(dx: 8, dy: 4), withAttributes: attributes)

        guard !transcript.isEmpty else { return }
        let speechStyle = NSMutableParagraphStyle()
        speechStyle.alignment = .center
        speechStyle.lineBreakMode = .byWordWrapping
        let speech = NSAttributedString(string: transcript, attributes: [
            .font: NSFont.systemFont(ofSize: 12), .foregroundColor: NSColor.white,
            .paragraphStyle: speechStyle
        ])
        let options: NSString.DrawingOptions = [.usesLineFragmentOrigin, .truncatesLastVisibleLine]
        let maxWidth = bounds.width - 28
        let measured = speech.boundingRect(with: NSSize(width: maxWidth, height: .greatestFiniteMagnitude),
                                           options: .usesLineFragmentOrigin)
        let textWidth = min(maxWidth, ceil(measured.width) + 1)
        let textHeight = min(30, ceil(measured.height))
        let bubble = NSRect(x: (bounds.width - textWidth - 18) / 2, y: badge.maxY + 4,
                            width: textWidth + 18, height: textHeight + 8)
        ink.withAlphaComponent(0.94).setFill()
        NSBezierPath(roundedRect: bubble, xRadius: 8, yRadius: 8).fill()
        speech.draw(with: bubble.insetBy(dx: 9, dy: 4), options: options)
    }
}
