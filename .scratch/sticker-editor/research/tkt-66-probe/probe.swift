// Throwaway probe for TKT-66: per-instance data from VNGenerateForegroundInstanceMaskRequest and label stability.
// usage: probe <image> [runs] [margin] [variant]
//   variant: plain | shift (crop 8 px off the left) | flip (mirror horizontally) | big (scale 2x)
import CoreImage
import Foundation
import Vision
import CryptoKit
setvbuf(stdout, nil, _IOLBF, 0)

let args = CommandLine.arguments
let path = args[1]
let runs = args.count > 2 ? Int(args[2])! : 3
let marginArg = args.count > 3 ? Double(args[3])! : 0
let variant = args.count > 4 ? args[4] : "plain"

let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
var image = CIImage(contentsOf: URL(fileURLWithPath: path), options: [.colorSpace: sRGB])!
switch variant {
case "shift":
    image = image.cropped(to: image.extent.insetBy(dx: 4, dy: 0).offsetBy(dx: 4, dy: 0))
    image = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
case "flip":
    image = image.transformed(by: CGAffineTransform(scaleX: -1, y: 1))
    image = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: 0))
case "big":
    image = image.transformed(by: CGAffineTransform(scaleX: 2, y: 2))
default: break
}
if marginArg > 0 {
    let m = CGFloat(marginArg)
    let black = CIImage(color: .black).cropped(to: image.extent.insetBy(dx: -m, dy: -m))
    image = image.composited(over: black).transformed(by: CGAffineTransform(translationX: m, y: m))
}
let ctx = CIContext()
let cg = ctx.createCGImage(image, from: image.extent)!

struct Inst { var count = 0; var minX = Int.max, minY = Int.max, maxX = -1, maxY = -1; var sx = 0, sy = 0 }

for run in 0..<runs {
    let handler = VNImageRequestHandler(cgImage: cg)
    let req = VNGenerateForegroundInstanceMaskRequest()
    let t0 = Date()
    try handler.perform([req])
    let dt = Date().timeIntervalSince(t0)
    guard let obs = req.results?.first else { print("run \(run): no observation (\(String(format: "%.2f", dt)) s)"); continue }
    let buf = obs.instanceMask
    CVPixelBufferLockBaseAddress(buf, .readOnly)
    let w = CVPixelBufferGetWidth(buf), h = CVPixelBufferGetHeight(buf), bpr = CVPixelBufferGetBytesPerRow(buf)
    let fmt = CVPixelBufferGetPixelFormatType(buf)
    let base = CVPixelBufferGetBaseAddress(buf)!.assumingMemoryBound(to: UInt8.self)
    var insts: [Int: Inst] = [:]
    var raw = Data(capacity: w * h)
    for y in 0..<h {
        for x in 0..<w {
            let v = Int(base[y * bpr + x]); raw.append(UInt8(v))
            if v == 0 { continue }
            var i = insts[v] ?? Inst(); i.count += 1
            i.minX = min(i.minX, x); i.maxX = max(i.maxX, x); i.minY = min(i.minY, y); i.maxY = max(i.maxY, y)
            i.sx += x; i.sy += y; insts[v] = i
        }
    }
    if run == 0 {
        for (nx, ny) in [(0.5, 0.15), (0.5, 0.85), (0.3, 0.15), (0.3, 0.85)] {
            let x = Int(nx * Double(w))
            print("   instanceMask at (\(nx),\(ny)): row-from-top \(base[Int(ny * Double(h)) * bpr + x]), row-from-bottom \(base[Int((1 - ny) * Double(h)) * bpr + x])")
        }
    }
    CVPixelBufferUnlockBaseAddress(buf, .readOnly)
    let hash = SHA256.hash(data: raw).prefix(4).map { String(format: "%02x", $0) }.joined()
    let fourcc = String(bytes: [24, 16, 8, 0].map { UInt8((fmt >> $0) & 0xff) }, encoding: .ascii) ?? "\(fmt)"
    print("run \(run): \(String(format: "%.2f", dt)) s, conf \(obs.confidence), allInstances \(Array(obs.allInstances)), mask \(w)x\(h) '\(fourcc)' sha \(hash)")
    for (label, i) in insts.sorted(by: { $0.key < $1.key }) {
        // bounds normalised, origin top-left (the buffer's own rows)
        let b = String(format: "x %.3f-%.3f y %.3f-%.3f", Double(i.minX) / Double(w), Double(i.maxX + 1) / Double(w), Double(i.minY) / Double(h), Double(i.maxY + 1) / Double(h))
        let c = String(format: "centroid %.3f,%.3f", Double(i.sx) / Double(i.count) / Double(w), Double(i.sy) / Double(i.count) / Double(h))
        print("   label \(label): \(i.count) px (\(String(format: "%.1f", 100 * Double(i.count) / Double(w * h)))%), \(b), \(c)")
    }
    // the low-res and scaled masks for single instances: check they work per instance
    if run == 0 {
        for label in obs.allInstances {
            let low = try obs.generateMask(forInstances: IndexSet(integer: label))
            let hi = try obs.generateScaledMaskForImage(forInstances: IndexSet(integer: label), from: handler)
            print("   generateMask([\(label)]) \(CVPixelBufferGetWidth(low))x\(CVPixelBufferGetHeight(low)); scaled \(CVPixelBufferGetWidth(hi))x\(CVPixelBufferGetHeight(hi))")
        }
    }
}

// The Swift API (macOS 15+): instanceAtPoint and confidence.
if #available(macOS 15.0, *) {
    let req = GenerateForegroundInstanceMaskRequest()
    let sem = DispatchSemaphore(value: 0)
    nonisolated(unsafe) var out = ""
    Task.detached {
        do {
            if let obs = try await req.perform(on: cg) {
                out += "swift api: conf \(obs.confidence), allInstances \(Array(obs.allInstances)), mask \(obs.allInstancesMask.size)\n"
                for (nx, ny) in [(0.5, 0.5), (0.5, 0.15), (0.5, 0.85), (0.3, 0.15), (0.3, 0.85), (0.25, 0.5), (0.75, 0.5)] {
                    let hit = obs.instanceAtPoint(NormalizedPoint(x: nx, y: ny))
                    let px = obs.allInstancesMask.pixel(at: NormalizedPoint(x: nx, y: ny))
                    let m = obs.allInstancesMask
                    let buf = try m.cgImage
                    let w = buf.width, h = buf.height
                    let data = buf.dataProvider!.data! as Data
                    let bpr = buf.bytesPerRow
                    let topLeft = data[Int(ny * Double(h)) * bpr + Int(nx * Double(w))]
                    let bottomLeft = data[min(h - 1, Int((1 - ny) * Double(h))) * bpr + Int(nx * Double(w))]
                    out += "   instanceAtPoint(\(nx),\(ny)) = \(Array(hit)); pixel(at:) = \(px); cgImage row-from-top \(topLeft), row-from-bottom \(bottomLeft)\n"
                }
            } else { out += "swift api: nil\n" }
        } catch { out += "swift api error: \(error)\n" }
        sem.signal()
    }
    sem.wait()
    print(out, terminator: "")
}
