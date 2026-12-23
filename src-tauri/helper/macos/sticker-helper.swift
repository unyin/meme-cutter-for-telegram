// The macOS helper: Apple's on-device tools behind the command line contract in ../CONTRACT.md (spec 14).
//   sticker-helper caps
//   sticker-helper remove-background --in IN.png --out OUT.png [--keep-text]
//   sticker-helper enhance --in IN.png --out OUT.png --factor 2|4|8|16
//   sticker-helper enhance-download
// One JSON object on stdout, or JSON Lines for enhance-download. Apple's frameworks log noise to stderr.
import CoreImage
import Foundation
import VideoToolbox
import Vision

// MARK: Answers

func say(_ answer: [String: Any]) {
    let json = try! JSONSerialization.data(withJSONObject: answer, options: [.sortedKeys])
    // Written straight to the pipe: `print` would hold progress lines back.
    FileHandle.standardOutput.write(json + Data("\n".utf8))
}

func finish(_ answer: [String: Any]) -> Never {
    say(answer)
    exit(0)
}

func fail(_ message: String, code: Int = 1) -> Never {
    say(["error": message, "code": code])
    exit(1)
}

// MARK: Images

let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

func load(_ path: String, options: [CIImageOption: Any]) -> CIImage {
    guard let image = CIImage(contentsOf: URL(fileURLWithPath: path), options: options) else { fail("Can't read \(path)") }
    return image
}

func write(_ image: CIImage, to path: String, with context: CIContext) {
    do {
        try context.writePNGRepresentation(of: image, to: URL(fileURLWithPath: path), format: .RGBA8, colorSpace: sRGB)
    } catch {
        fail("Can't write \(path): \(error.localizedDescription)")
    }
}

func size(_ image: CIImage) -> (width: Int, height: Int) { (Int(image.extent.width), Int(image.extent.height)) }

/// Keeps `image` where the grey `mask` is white. Transparency the image already has stays.
func masked(_ image: CIImage, by mask: CIImage) -> CIImage {
    image.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: CIImage.empty(), kCIInputMaskImageKey: mask])
        .cropped(to: image.extent)
}

// MARK: Remove background (spec 6.7)

typealias Subjects = (mask: CIImage, count: Int)

/// What Vision finds in `image`, whose corner is at 0, 0: the numbers of the subjects, and the mask of any of them.
func lift(from image: CIImage) throws -> (subjects: IndexSet, mask: (IndexSet) throws -> CIImage)? {
    let vision = VNImageRequestHandler(ciImage: image)
    let request = VNGenerateForegroundInstanceMaskRequest()
    try vision.perform([request])
    guard let found = request.results?.first, !found.allInstances.isEmpty else { return nil }
    return (found.allInstances, { subjects in
        CIImage(cvPixelBuffer: try found.generateScaledMaskForImage(forInstances: subjects, from: vision), options: [.colorSpace: NSNull()])
    })
}

/// The subjects Vision finds; `nil` when there are none or, with a margin, when it takes the whole picture for one.
func subjects(in image: CIImage, margin: CGFloat) throws -> Subjects? {
    var framed = image
    if margin > 0 {
        let black = CIImage(color: .black).cropped(to: image.extent.insetBy(dx: -margin, dy: -margin))
        framed = image.composited(over: black).transformed(by: CGAffineTransform(translationX: margin, y: margin))
    }
    guard let found = try lift(from: framed) else { return nil }
    let mask = try found.mask(found.subjects)
        .transformed(by: CGAffineTransform(translationX: -margin, y: -margin)).cropped(to: image.extent)
    if margin > 0 && share(of: mask) > 0.98 { return nil }
    return (mask, found.subjects.count)
}

/// The same for subjects that are too small a part of the picture for Vision to notice: it is asked about parts of
/// it. A subject that a part's border cuts through is left to the part that holds all of it.
func smallSubjects(in image: CIImage) throws -> Subjects? {
    var mask = CIImage(color: .black).cropped(to: image.extent)
    var count = 0
    for part in parts(of: image.extent) {
        let toCorner = CGAffineTransform(translationX: -part.minX, y: -part.minY)
        guard let found = try lift(from: image.cropped(to: part).transformed(by: toCorner)) else { continue }
        for number in found.subjects {
            let subject = try found.mask([number]).transformed(by: toCorner.inverted())
            if isCut(subject, by: part, in: image.extent) { continue }
            mask = subject.applyingFilter("CIMaximumCompositing", parameters: [kCIInputBackgroundImageKey: mask])
            count += 1
        }
    }
    return count > 0 ? (mask.cropped(to: image.extent), count) : nil
}

/// Parts of a picture, each half over the next: about two thirds of its shorter side wide and high, 2 along that side
/// and 2 to 6 along the other, where they get longer rather than more. None for a picture under 96 px, whose parts
/// would be too small to show anything.
func parts(of picture: CGRect) -> [CGRect] {
    let short = min(picture.width, picture.height)
    guard short >= 96 else { return [] }
    let halves = { (side: CGFloat) in min(7, (3 * side / short).rounded()) }
    let (columns, rows) = (halves(picture.width), halves(picture.height))
    let half = CGSize(width: picture.width / columns, height: picture.height / rows)
    return (0..<Int(rows) - 1).flatMap { row in
        (0..<Int(columns) - 1).map { column in
            CGRect(x: CGFloat(column) * half.width, y: CGFloat(row) * half.height, width: 2 * half.width, height: 2 * half.height)
                .integral.intersection(picture)
        }
    }
}

/// Whether a subject reaches a border of `part` that isn't the picture's own.
func isCut(_ subject: CIImage, by part: CGRect, in whole: CGRect) -> Bool {
    let borders = [
        (part.minX > whole.minX, CGRect(x: part.minX, y: part.minY, width: 1, height: part.height)),
        (part.maxX < whole.maxX, CGRect(x: part.maxX - 1, y: part.minY, width: 1, height: part.height)),
        (part.minY > whole.minY, CGRect(x: part.minX, y: part.minY, width: part.width, height: 1)),
        (part.maxY < whole.maxY, CGRect(x: part.minX, y: part.maxY - 1, width: part.width, height: 1)),
    ]
    return borders.contains { inside, line in inside && share(of: subject.cropped(to: line)) > 0 }
}

/// How much of a mask is white, 0 to 1.
func share(of mask: CIImage) -> CGFloat {
    let average = mask.applyingFilter("CIAreaAverage", parameters: [kCIInputExtentKey: CIVector(cgRect: mask.extent)])
    var value: Float = 0
    CIContext(options: [.workingColorSpace: NSNull()]).render(
        average, toBitmap: &value, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .Rf, colorSpace: nil)
    return CGFloat(value)
}

func removeBackground(from input: String, to output: String, keepText: Bool) -> Never {
    // Without colour management: only the transparency changes, so the colours must come out as they went in.
    let plain: [CIImageOption: Any] = [.colorSpace: NSNull()]
    let context = CIContext(options: [.workingColorSpace: NSNull(), .outputColorSpace: NSNull()])
    let pixels = load(input, options: plain)
    // Vision gets the tagged image: it does want to know the colours.
    let tagged = load(input, options: [.colorSpace: sRGB])
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate // `.fast` misses words
    text.usesLanguageCorrection = false // only the boxes matter
    text.automaticallyDetectsLanguage = true
    var mask: CIImage
    let count: Int
    do {
        // Vision misses subjects in some pictures that it finds once there is black around them. A tenth of the
        // longest side works best: other widths and lighter margins find less, or take the whole picture for a subject.
        let margin = (max(tagged.extent.width, tagged.extent.height) / 10).rounded()
        guard let found = try subjects(in: tagged, margin: 0) ?? subjects(in: tagged, margin: margin) ?? smallSubjects(in: tagged)
        else { finish(["subjects": 0]) }
        (mask, count) = found
        if keepText { try VNImageRequestHandler(ciImage: tagged).perform([text]) }
    } catch {
        fail(error.localizedDescription)
    }
    let (width, height) = (pixels.extent.width, pixels.extent.height)
    let lines = text.results ?? []
    for line in lines {
        // 0–1 from the bottom left, as in Core Image. A quarter of the line's height is left around it.
        let box = line.boundingBox
        let room = box.height * height * 0.25
        let rect = CGRect(x: box.minX * width, y: box.minY * height, width: box.width * width, height: box.height * height)
            .insetBy(dx: -room, dy: -room)
        mask = CIImage(color: .white).cropped(to: rect).composited(over: mask).cropped(to: pixels.extent)
    }
    write(masked(pixels, by: mask), to: output, with: context)
    finish(["subjects": count, "textLines": lines.count])
}

// MARK: Enhance (spec 6.8)

/// Apple's own limit for one pass.
let maxInput = 1920
/// Two passes: keeps the second one's input at 1024 px, clear of that limit and of the blank-output bug. The same
/// limit is in src-tauri/src/enhance.rs, src/editor/enhance.ts, ../CONTRACT.md and spec 6.8.
let maxInputForTwoPasses = 256

@available(macOS 26.0, *)
func scaler(_ width: Int, _ height: Int) -> VTSuperResolutionScalerConfiguration? {
    VTSuperResolutionScalerConfiguration(
        frameWidth: width, frameHeight: height, scaleFactor: 4, inputType: .image, usePrecomputedFlow: false,
        qualityPrioritization: .normal, revision: .revision1)
}

/// The model is the same for every size, so any allowed size tells its state.
@available(macOS 26.0, *)
func anyScaler() -> VTSuperResolutionScalerConfiguration? {
    VTSuperResolutionScalerConfiguration.isSupported ? scaler(512, 512) : nil
}

@available(macOS 26.0, *)
struct Enhancer {
    let context = CIContext(options: [.workingColorSpace: CGColorSpace(name: CGColorSpace.extendedLinearSRGB)!])

    /// Red, green and blue (0–255) of the one pixel that an area filter makes of the whole image.
    func whole(_ image: CIImage, _ filter: String) -> [Int] {
        var pixel = [UInt8](repeating: 0, count: 4)
        let area = image.applyingFilter(filter, parameters: [kCIInputExtentKey: CIVector(cgRect: image.extent)])
        context.render(area, toBitmap: &pixel, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: sRGB)
        return pixel.prefix(3).map(Int.init)
    }

    /// Apple's scaler can answer a blank image without an error: white for some long thin ones (TKT-8), nearly
    /// black for a side under 4 px (TKT-42). So: another brightness than before, or flat where there was detail.
    func isBlank(_ result: CIImage, madeFrom image: CIImage) -> Bool {
        let shift = zip(whole(image, "CIAreaAverage"), whole(result, "CIAreaAverage")).map { abs($0 - $1) }.max()!
        func contrast(_ image: CIImage) -> Int { whole(image, "CIAreaMaximum").max()! - whole(image, "CIAreaMinimum").min()! }
        return shift > 24 || (contrast(result) < 2 && contrast(image) > 8)
    }

    /// One 4× pass over an opaque image.
    func pass(_ image: CIImage) -> CIImage {
        let (width, height) = size(image)
        guard let config = scaler(width, height) else { fail("Super Resolution doesn't take \(width)×\(height) px") }
        guard config.configurationModelStatus == .ready else { fail("The Super Resolution model isn't downloaded", code: 2) }
        func buffer(_ attributes: [String: Any], _ width: Int, _ height: Int) -> CVPixelBuffer {
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_64RGBAHalf, attributes as CFDictionary, &buffer)
            guard let buffer else { fail("No memory for \(width)×\(height) px") }
            return buffer
        }
        let input = buffer(config.sourcePixelBufferAttributes, width, height)
        let output = buffer(config.destinationPixelBufferAttributes, width * 4, height * 4)
        context.render(image, to: input)
        guard let source = VTFrameProcessorFrame(buffer: input, presentationTimeStamp: .zero),
              let destination = VTFrameProcessorFrame(buffer: output, presentationTimeStamp: .zero),
              let parameters = VTSuperResolutionScalerParameters(
                sourceFrame: source, previousFrame: nil, previousOutputFrame: nil, opticalFlow: nil, submissionMode: .random,
                destinationFrame: destination)
        else { fail("Super Resolution refused the image") }
        let processor = VTFrameProcessor()
        let done = DispatchSemaphore(value: 0)
        nonisolated(unsafe) var problem: Error?
        do { try processor.startSession(configuration: config) } catch { fail(error.localizedDescription) }
        // Not `try await process(parameters:)`: that overload returns without doing anything (TKT-8).
        processor.process(parameters: parameters) { _, error in
            problem = error
            done.signal()
        }
        done.wait()
        processor.endSession()
        if let problem { fail(problem.localizedDescription) }
        let result = CIImage(cvPixelBuffer: output)
        if isBlank(result, madeFrom: image) { fail("Super Resolution gave a blank image", code: 3) }
        return result
    }

    func lanczos(_ image: CIImage, _ scale: CGFloat) -> CIImage {
        // Clamped, so that the edges don't fade into nothing.
        image.clampedToExtent().applyingFilter("CILanczosScaleTransform", parameters: [kCIInputScaleKey: scale, kCIInputAspectRatioKey: 1])
            .cropped(to: CGRect(x: 0, y: 0, width: (image.extent.width * scale).rounded(), height: (image.extent.height * scale).rounded()))
    }

    /// Super Resolution makes everything opaque. The colour went through it over black, so dividing it by the
    /// enlarged transparency gives the true colour back, and then the transparency can go back on.
    func restoreTransparency(of image: CIImage, to colour: CIImage, _ scale: CGFloat) -> CIImage {
        let w = CIVector(x: 0, y: 0, z: 0, w: 1)
        let alpha = lanczos(image, scale).applyingFilter("CIColorMatrix", parameters: [
            "inputRVector": w, "inputGVector": w, "inputBVector": w, "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputBiasVector": w,
        ])
        let least = 1.0 / 255
        let divisor = alpha.applyingFilter("CIColorClamp", parameters: ["inputMinComponents": CIVector(x: least, y: least, z: least, w: 0)])
        let straight = divisor.applyingFilter("CIDivideBlendMode", parameters: [kCIInputBackgroundImageKey: colour])
            .applyingFilter("CIColorClamp").cropped(to: colour.extent)
        return masked(straight, by: alpha)
    }

    func run(from input: String, to output: String, factor: Int) -> Never {
        let image = load(input, options: [.colorSpace: sRGB])
        let (width, height) = size(image)
        let twoPasses = factor > 4
        let limit = twoPasses ? maxInputForTwoPasses : maxInput
        if max(width, height) > limit { fail("\(factor)× needs an image of \(limit) px or smaller, not \(width)×\(height)") }

        var bitmap = [UInt8](repeating: 0, count: width * height * 4)
        context.render(image, toBitmap: &bitmap, rowBytes: width * 4, bounds: image.extent, format: .RGBA8, colorSpace: sRGB)
        let seeThrough = stride(from: 3, to: bitmap.count, by: 4).contains { bitmap[$0] != 255 }

        // Core Image holds premultiplied colours, so this puts the image over black.
        var result = pass(image.settingAlphaOne(in: image.extent))
        if twoPasses { result = pass(result) }
        if seeThrough { result = restoreTransparency(of: image, to: result, twoPasses ? 16 : 4) }
        if factor == 2 || factor == 8 { result = lanczos(result, 0.5) }
        write(result, to: output, with: context)
        let made = size(result)
        finish(["width": made.width, "height": made.height])
    }
}

@available(macOS 26.0, *)
func downloadModel() -> Never {
    guard let config = anyScaler() else { fail("Super Resolution isn't supported on this Mac") }
    if config.configurationModelStatus == .ready { finish(["done": true]) }
    config.downloadConfigurationModel { error in
        if let error { fail(error.localizedDescription, code: (error as NSError).code) }
        finish(["done": true])
    }
    while true {
        say(["progress": Double(config.configurationModelPercentageAvailable)])
        Thread.sleep(forTimeInterval: 0.25)
    }
}

// MARK: What this Mac can do

func caps() -> Never {
    let version = ProcessInfo.processInfo.operatingSystemVersion
    var enhance: [String: Any] = ["supported": false]
    if #available(macOS 26.0, *), let config = anyScaler() {
        let model = switch config.configurationModelStatus {
        case .ready: "ready"
        case .downloading: "downloading"
        default: "downloadRequired"
        }
        enhance = [
            "supported": VTSuperResolutionScalerConfiguration.supportedScaleFactors.contains(4),
            "scaleFactors": VTSuperResolutionScalerConfiguration.supportedScaleFactors,
            "maxInput": maxInput, "model": model, "percent": Double(config.configurationModelPercentageAvailable),
        ]
    }
    // The helper is built for macOS 14, where subject lifting came in, so where it runs there is subject lifting.
    finish(["macos": "\(version.majorVersion).\(version.minorVersion)", "subjectLift": true, "enhance": enhance])
}

// MARK: Command line

let arguments = Array(CommandLine.arguments.dropFirst())

func value(_ name: String) -> String {
    guard let at = arguments.firstIndex(of: name), at + 1 < arguments.count else { fail("\(name) is missing") }
    return arguments[at + 1]
}

switch arguments.first {
case "caps":
    caps()
case "remove-background":
    removeBackground(from: value("--in"), to: value("--out"), keepText: arguments.contains("--keep-text"))
case "enhance":
    guard let factor = Int(value("--factor")), [2, 4, 8, 16].contains(factor) else { fail("--factor must be 2, 4, 8 or 16") }
    guard #available(macOS 26.0, *) else { fail("Enhance needs macOS 26 or later") }
    Enhancer().run(from: value("--in"), to: value("--out"), factor: factor)
case "enhance-download":
    guard #available(macOS 26.0, *) else { fail("Enhance needs macOS 26 or later") }
    downloadModel()
default:
    fail("Unknown command. Use caps, remove-background, enhance or enhance-download.")
}
