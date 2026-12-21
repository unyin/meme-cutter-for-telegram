// TKT-8 throwaway probe: Apple Vision subject lifting and VideoToolbox Super Resolution on the meme test set.
// Each command runs in its own process, like the real sidecar would.
//   tkt8 lift    IN OUTDIR NAME            -> NAME-lift.png, NAME-mask.png, NAME-lift-iN.png per instance
//   tkt8 enhance IN OUTDIR NAME [MAXSIDE]  -> NAME-sr.png (+ alpha variants), NAME-lanczos.png
//   tkt8 chain   IN OUTDIR NAME [MAXSIDE]  -> TKT-13: two chained 4x passes (16x, 8x) vs Lanczos
//   tkt8 status                            -> model status, never downloads
// One JSON object on stdout. Apple's log noise goes to stderr.
import Foundation
import Vision
import VideoToolbox
import CoreImage
import CoreVideo
import ImageIO

let t0 = Date()
func ms(_ since: Date) -> Int { Int(Date().timeIntervalSince(since) * 1000) }
let ctx = CIContext(options: [.workingColorSpace: CGColorSpace(name: CGColorSpace.extendedLinearSRGB)!])
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
var out: [String: Any] = [:]

func emit(_ code: Int32 = 0) -> Never {
    out["ms_total_in_process"] = ms(t0)
    let d = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
    print(String(data: d, encoding: .utf8)!)
    exit(code)
}
func fail(_ msg: String, _ code: Int32 = 1) -> Never { out["error"] = msg; emit(code) }

func load(_ path: String) -> CIImage {
    // First frame of animations; EXIF orientation applied (the real pipeline does EXIF before tools).
    guard let img = CIImage(contentsOf: URL(fileURLWithPath: path), options: [.applyOrientationProperty: true]) else { fail("cannot decode \(path)") }
    return img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
}
func write(_ img: CIImage, _ path: String) {
    do { try ctx.writePNGRepresentation(of: img, to: URL(fileURLWithPath: path), format: .RGBA8, colorSpace: sRGB) }
    catch { fail("write \(path): \(error)") }
}
func lanczos(_ img: CIImage, scale: Double) -> CIImage {
    let f = CIFilter(name: "CILanczosScaleTransform")!
    f.setValue(img.clampedToExtent(), forKey: kCIInputImageKey)
    f.setValue(scale, forKey: kCIInputScaleKey)
    f.setValue(1.0, forKey: kCIInputAspectRatioKey)
    let r = f.outputImage!
    return r.cropped(to: CGRect(x: 0, y: 0, width: (img.extent.width * scale).rounded(), height: (img.extent.height * scale).rounded()))
}
func hasAlpha(_ path: String) -> Bool {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let p = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] else { return false }
    return (p[kCGImagePropertyHasAlpha] as? Bool) ?? false
}
/// Fills transparent pixels with the colour of the nearest opaque ones (blurred premultiplied / blurred alpha),
/// then makes everything opaque, so the upscaler never sees a hard edge against black.
func bleedOpaque(_ img: CIImage) -> CIImage {
    var layers = img
    for r in [2.0, 8.0, 32.0] {
        let blurred = img.clampedToExtent().applyingGaussianBlur(sigma: r).cropped(to: img.extent)
        let filled = blurred.applyingFilter("CIUnpremultiply")
        layers = layers.composited(over: filled.composited(over: layers))
    }
    return layers.settingAlphaOne(in: img.extent).cropped(to: img.extent)
}
func alphaAsGrey(_ img: CIImage) -> CIImage {
    img.applyingFilter("CIColorMatrix", parameters: [
        "inputRVector": CIVector(x: 0, y: 0, z: 0, w: 1), "inputGVector": CIVector(x: 0, y: 0, z: 0, w: 1),
        "inputBVector": CIVector(x: 0, y: 0, z: 0, w: 1), "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 0),
        "inputBiasVector": CIVector(x: 0, y: 0, z: 0, w: 1)])
}
func withMask(_ colour: CIImage, _ greyMask: CIImage) -> CIImage {
    colour.applyingFilter("CIBlendWithMask", parameters: [
        kCIInputBackgroundImageKey: CIImage.empty(), kCIInputMaskImageKey: greyMask]).cropped(to: colour.extent)
}
/// Mean absolute per-channel difference (0-255) between two same-size images, in an outer ring and in the interior.
func ringDiff(_ a: CIImage, _ b: CIImage, ring: Int) -> [String: Double] {
    let w = Int(a.extent.width), h = Int(a.extent.height)
    func px(_ i: CIImage) -> [UInt8] {
        var buf = [UInt8](repeating: 0, count: w * h * 4)
        ctx.render(i.settingAlphaOne(in: i.extent), toBitmap: &buf, rowBytes: w * 4, bounds: i.extent, format: .RGBA8, colorSpace: sRGB)
        return buf
    }
    let pa = px(a), pb = px(b)
    var ringSum = 0.0, ringN = 0.0, inSum = 0.0, inN = 0.0
    for y in 0..<h { for x in 0..<w {
        let i = (y * w + x) * 4
        let d = (0..<3).reduce(0.0) { $0 + abs(Double(pa[i + $1]) - Double(pb[i + $1])) } / 3
        if x < ring || y < ring || x >= w - ring || y >= h - ring { ringSum += d; ringN += 1 } else { inSum += d; inN += 1 }
    } }
    return ["edge_ring_px": Double(ring), "edge_mean_diff": (ringSum / ringN * 10).rounded() / 10, "interior_mean_diff": (inSum / max(inN, 1) * 10).rounded() / 10]
}

@available(macOS 26.0, *)
func modelStatus(_ w: Int, _ h: Int) -> [String: Any] {
    guard let c = VTSuperResolutionScalerConfiguration(frameWidth: w, frameHeight: h, scaleFactor: 4, inputType: .image,
        usePrecomputedFlow: false, qualityPrioritization: .normal, revision: .revision1) else { return ["config": "nil"] }
    return ["status": c.configurationModelStatus.rawValue, "percent": c.configurationModelPercentageAvailable]
}

/// One 4x Super Resolution pass on an opaque image. Returns the output and per-step timings.
@available(macOS 26.0, *)
func superRes(_ img: CIImage, label: String) -> CIImage {
    let w = Int(img.extent.width), h = Int(img.extent.height)
    var t = Date()
    guard let cfg = VTSuperResolutionScalerConfiguration(frameWidth: w, frameHeight: h, scaleFactor: 4, inputType: .image,
        usePrecomputedFlow: false, qualityPrioritization: .normal, revision: .revision1) else { fail("config nil for \(w)x\(h)") }
    guard cfg.configurationModelStatus == .ready else { fail("model not ready (\(cfg.configurationModelStatus.rawValue)); not downloading") }
    func makePB(_ attrs: [String: any Sendable], _ w: Int, _ h: Int) -> CVPixelBuffer {
        var a = attrs as [String: Any]; a[kCVPixelBufferWidthKey as String] = w; a[kCVPixelBufferHeightKey as String] = h
        var pb: CVPixelBuffer?
        let r = CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_64RGBAHalf, a as CFDictionary, &pb)
        if r != 0 { fail("CVPixelBufferCreate \(r)") }
        return pb!
    }
    let inPB = makePB(cfg.sourcePixelBufferAttributes, w, h)
    ctx.render(img, to: inPB)
    let outPB = makePB(cfg.destinationPixelBufferAttributes, w * 4, h * 4)
    let proc = VTFrameProcessor()
    do { try proc.startSession(configuration: cfg) } catch { fail("startSession: \(error)") }
    out["ms_\(label)_setup"] = ms(t); t = Date()
    let sf = VTFrameProcessorFrame(buffer: inPB, presentationTimeStamp: .zero)!
    let df = VTFrameProcessorFrame(buffer: outPB, presentationTimeStamp: .zero)!
    let p = VTSuperResolutionScalerParameters(sourceFrame: sf, previousFrame: nil, previousOutputFrame: nil,
        opticalFlow: nil, submissionMode: .random, destinationFrame: df)!
    let sem = DispatchSemaphore(value: 0)
    nonisolated(unsafe) var perr: Error? = nil
    proc.process(parameters: p) { _, e in perr = e; sem.signal() }  // NOT `try await proc.process(parameters:)`: that overload does nothing
    sem.wait()
    if let perr { fail("process: \(perr)") }
    proc.endSession()
    out["ms_\(label)_process"] = ms(t)
    // Copy out of the pixel buffer so it is not reused under us.
    let ci = CIImage(cvPixelBuffer: outPB)
    return ci.transformed(by: CGAffineTransform(translationX: -ci.extent.minX, y: -ci.extent.minY))
}

let args = CommandLine.arguments
guard args.count >= 2 else { fail("usage: tkt8 lift|enhance|status ...") }

switch args[1] {
case "status":
    if #available(macOS 26.0, *) {
        out["supported"] = VTSuperResolutionScalerConfiguration.isSupported
        out["scaleFactors"] = VTSuperResolutionScalerConfiguration.supportedScaleFactors
        for (w, h) in [(8, 8), (16, 16), (32, 32), (40, 39), (64, 64), (256, 256), (1920, 1920), (1921, 10)] { out["cfg_\(w)x\(h)"] = modelStatus(w, h) }
    } else { out["supported"] = false }
    emit()

case "lift":
    guard args.count >= 5 else { fail("usage: tkt8 lift IN OUTDIR NAME") }
    let (inPath, dir, name) = (args[2], args[3], args[4])
    var t = Date()
    let img = load(inPath)
    out["w"] = Int(img.extent.width); out["h"] = Int(img.extent.height)
    out["ms_load"] = ms(t); t = Date()
    let handler = VNImageRequestHandler(ciImage: img, options: [:])
    let req = VNGenerateForegroundInstanceMaskRequest()
    do { try handler.perform([req]) } catch { fail("perform: \(error)") }
    out["ms_vision_request"] = ms(t); t = Date()
    guard let obs = req.results?.first else { out["instances"] = 0; out["result"] = "no subject found"; emit(2) }
    let all = obs.allInstances
    out["instances"] = all.count
    do {
        let pb = try obs.generateMaskedImage(ofInstances: all, from: handler, croppedToInstancesExtent: false)
        out["ms_masked_image"] = ms(t); t = Date()
        write(CIImage(cvPixelBuffer: pb), "\(dir)/\(name)-lift.png")
        let mask = try obs.generateScaledMaskForImage(forInstances: all, from: handler)
        write(CIImage(cvPixelBuffer: mask), "\(dir)/\(name)-mask.png")
        var sizes: [[String: Any]] = []
        if all.count > 1 {
            for i in all {
                let one = try obs.generateMaskedImage(ofInstances: IndexSet(integer: i), from: handler, croppedToInstancesExtent: true)
                sizes.append(["instance": i, "w": CVPixelBufferGetWidth(one), "h": CVPixelBufferGetHeight(one)])
                write(CIImage(cvPixelBuffer: one), "\(dir)/\(name)-lift-i\(i).png")
            }
        }
        out["instance_extents"] = sizes
        out["ms_write"] = ms(t)
    } catch { fail("mask: \(error)") }
    emit()

case "enhance":
    guard args.count >= 5 else { fail("usage: tkt8 enhance IN OUTDIR NAME [MAXSIDE]") }
    guard #available(macOS 26.0, *) else { fail("needs macOS 26", 3) }
    let (inPath, dir, name) = (args[2], args[3], args[4])
    var t = Date()
    var img = load(inPath)
    let alpha = hasAlpha(inPath)
    if args.count >= 6, let maxSide = Double(args[5]) {
        let s = maxSide / max(img.extent.width, img.extent.height)
        if s < 1 { img = lanczos(img, scale: s); write(img, "\(dir)/\(name)-input.png") }
    }
    let w = Int(img.extent.width), h = Int(img.extent.height)
    out["w"] = w; out["h"] = h; out["has_alpha"] = alpha
    out["ms_load"] = ms(t); t = Date()
    if w > 1920 || h > 1920 { fail("over the 1920x1920 input limit") }

    let lz = lanczos(img, scale: 4)
    write(lz, "\(dir)/\(name)-lanczos.png")
    out["ms_lanczos_and_write"] = ms(t)

    if !alpha {
        let sr = superRes(img.settingAlphaOne(in: img.extent), label: "sr")
        t = Date(); write(sr, "\(dir)/\(name)-sr.png"); out["ms_write"] = ms(t)
        out["vs_lanczos"] = ringDiff(sr, lz, ring: 8)
    } else {
        // Colour: bleed colour into transparent areas, upscale opaque. Alpha: two variants.
        let colour = superRes(ProcessInfo.processInfo.environment["NOFILL"] != nil ? img.settingAlphaOne(in: img.extent) : bleedOpaque(img), label: "sr_colour")
        let aLanczos = alphaAsGrey(lz)
        let aSR = superRes(alphaAsGrey(img).settingAlphaOne(in: img.extent), label: "sr_alpha")
        t = Date()
        write(withMask(colour, aLanczos), "\(dir)/\(name)-sr-alpha-lanczos.png")
        write(withMask(colour, aSR), "\(dir)/\(name)-sr-alpha-sr.png")
        if ProcessInfo.processInfo.environment["NOFILL"] != nil {
            // Premultiplied trick: colour was upscaled over black, so divide by the upscaled alpha.
            let straight = colour.applyingFilter("CIDivideBlendMode", parameters: [kCIInputBackgroundImageKey: colour, kCIInputImageKey: aLanczos.applyingFilter("CIColorClamp", parameters: ["inputMinComponents": CIVector(x: 0.004, y: 0.004, z: 0.004, w: 0), "inputMaxComponents": CIVector(x: 1, y: 1, z: 1, w: 1)])]).applyingFilter("CIColorClamp")
            write(withMask(straight.cropped(to: colour.extent), aLanczos), "\(dir)/\(name)-sr-alpha-divide.png")
        }
        // Naive: what you get without the fix (black transparent area fed straight in).
        let naive = superRes(img, label: "sr_naive")
        write(naive, "\(dir)/\(name)-sr-naive.png")
        out["ms_write"] = ms(t)
    }
    emit()

case "lifttext":
    // Subject mask plus every detected text line's box, so captions survive background removal.
    guard args.count >= 5 else { fail("usage: tkt8 lifttext IN OUTDIR NAME") }
    let (inPath, dir, name) = (args[2], args[3], args[4])
    var t = Date()
    let img = load(inPath)
    let W = img.extent.width, H = img.extent.height
    let handler = VNImageRequestHandler(ciImage: img, options: [:])
    let subj = VNGenerateForegroundInstanceMaskRequest()
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = (ProcessInfo.processInfo.environment["ACC"] != nil ? .accurate : .fast)
    text.usesLanguageCorrection = false
    do { try handler.perform([subj, text]) } catch { fail("perform: \(error)") }
    out["ms_vision_both"] = ms(t); t = Date()
    var mask = CIImage(color: .black).cropped(to: img.extent)
    if let obs = subj.results?.first {
        out["instances"] = obs.allInstances.count
        if let m = try? obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: handler) { mask = CIImage(cvPixelBuffer: m) }
    } else { out["instances"] = 0 }
    let lines = text.results ?? []
    out["text_lines"] = lines.count
    out["text"] = lines.compactMap { $0.topCandidates(1).first?.string }
    for l in lines {
        let b = l.boundingBox  // normalised, origin bottom-left, same as Core Image
        let pad = b.height * H * 0.25
        let r = CGRect(x: b.minX * W - pad, y: b.minY * H - pad, width: b.width * W + 2 * pad, height: b.height * H + 2 * pad)
        mask = CIImage(color: .white).cropped(to: r).composited(over: mask).cropped(to: img.extent)
    }
    let cut = img.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: CIImage.empty(), kCIInputMaskImageKey: mask])
    out["ms_text_compose"] = ms(t)
    write(cut, "\(dir)/\(name)-lifttext.png")
    emit()

case "chain":
    // TKT-13: two chained 4x passes (16x), 16x halved (8x), against Lanczos and one-pass-then-Lanczos.
    // For images with alpha, the transparency divide runs once at the end ("after") or after each pass ("between").
    guard args.count >= 5 else { fail("usage: tkt8 chain IN OUTDIR NAME [MAXSIDE]") }
    guard #available(macOS 26.0, *) else { fail("needs macOS 26", 3) }
    let (inPath, dir, name) = (args[2], args[3], args[4])
    var img = load(inPath)
    let alpha = hasAlpha(inPath)
    if args.count >= 6, let maxSide = Double(args[5]) {
        let s = maxSide / max(img.extent.width, img.extent.height)
        if s < 1 { img = lanczos(img, scale: s) }
    }
    write(img, "\(dir)/\(name)-input.png")
    out["w"] = Int(img.extent.width); out["h"] = Int(img.extent.height); out["has_alpha"] = alpha
    if max(img.extent.width, img.extent.height) > 256 { out["note"] = "over the 256 px limit for chained passes" }

    /// Straight colour from colour-upscaled-over-black divided by the upscaled alpha (clamped to >= 1/255), alpha put back.
    func divide(_ colour: CIImage, _ greyAlpha: CIImage) -> CIImage {
        let a = greyAlpha.applyingFilter("CIColorClamp", parameters: [
            "inputMinComponents": CIVector(x: 1 / 255, y: 1 / 255, z: 1 / 255, w: 0), "inputMaxComponents": CIVector(x: 1, y: 1, z: 1, w: 1)])
        let straight = colour.applyingFilter("CIDivideBlendMode", parameters: [kCIInputBackgroundImageKey: colour, kCIInputImageKey: a])
            .applyingFilter("CIColorClamp").cropped(to: colour.extent)
        return withMask(straight, greyAlpha)
    }
    /// Mean and standard deviation of luma over the whole image (0-255): a blank-output check.
    func stats(_ i: CIImage) -> [String: Double] {
        let w = Int(i.extent.width), h = Int(i.extent.height)
        var buf = [UInt8](repeating: 0, count: w * h * 4)
        ctx.render(i.settingAlphaOne(in: i.extent), toBitmap: &buf, rowBytes: w * 4, bounds: i.extent, format: .RGBA8, colorSpace: sRGB)
        var s = 0.0, s2 = 0.0
        for p in stride(from: 0, to: buf.count, by: 4) {
            let y = 0.2126 * Double(buf[p]) + 0.7152 * Double(buf[p + 1]) + 0.0722 * Double(buf[p + 2]); s += y; s2 += y * y
        }
        let n = Double(w * h), m = s / n
        return ["mean": (m * 10).rounded() / 10, "std": ((s2 / n - m * m).squareRoot() * 10).rounded() / 10]
    }
    func save(_ i: CIImage, _ suffix: String) {
        write(i, "\(dir)/\(name)-\(suffix).png")
        out["stats_\(suffix)"] = stats(i); out["size_\(suffix)"] = "\(Int(i.extent.width))x\(Int(i.extent.height))"
    }

    save(lanczos(img, scale: 16), "lz16")
    save(lanczos(img, scale: 8), "lz8")
    let opaque = img.settingAlphaOne(in: img.extent)   // premultiplied in Core Image, so transparent pixels are black
    var t = Date()
    let p1 = superRes(opaque, label: "pass1")
    let p2 = superRes(p1, label: "pass2")
    out["ms_two_passes"] = ms(t); t = Date()
    if !alpha {
        save(p2, "sr16")
        save(lanczos(p2, scale: 0.5), "sr8")
        save(lanczos(p1, scale: 4), "sr4lz16")
        save(lanczos(p1, scale: 2), "sr4lz8")
    } else {
        let a4 = alphaAsGrey(lanczos(img, scale: 4)), a16 = alphaAsGrey(lanczos(img, scale: 16))
        // After: chain the colour passes over black, divide once by the 16x Lanczos alpha.
        let after = divide(p2, a16)
        save(after, "sr16-after"); save(lanczos(after, scale: 0.5), "sr8-after")
        // Between: divide after pass 1, put the result back over black, second pass, divide by Lanczos 4x of the 4x alpha.
        let s1 = divide(p1, a4)
        let q2 = superRes(s1.settingAlphaOne(in: s1.extent), label: "pass2_between")
        let between = divide(q2, alphaAsGrey(lanczos(s1, scale: 4)))
        save(between, "sr16-between"); save(lanczos(between, scale: 0.5), "sr8-between")
        // One pass, divide, then Lanczos the rest of the way.
        save(lanczos(s1, scale: 4), "sr4lz16"); save(lanczos(s1, scale: 2), "sr4lz8")
    }
    out["ms_compose_and_write"] = ms(t)
    emit()

default:
    fail("unknown command \(args[1])")
}
