// compose IN OUTPREFIX : fit to 512 (Lanczos, like export), put on each background, plus a 4x nearest-neighbour zoom of one edge.
import CoreImage; import Foundation; import ImageIO; import UniformTypeIdentifiers
let a = CommandLine.arguments; let ctx = CIContext(); let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
var img = CIImage(contentsOf: URL(fileURLWithPath: a[1]))!
let s = 512 / max(img.extent.width, img.extent.height)
img = img.applyingFilter("CILanczosScaleTransform", parameters: [kCIInputScaleKey: s, kCIInputAspectRatioKey: 1.0])
img = img.cropped(to: CGRect(x: 0, y: 0, width: img.extent.width.rounded(.down), height: img.extent.height.rounded(.down)))
let cg = ctx.createCGImage(img, from: img.extent, format: .RGBA8, colorSpace: sRGB)!
let w = cg.width, h = cg.height
var buf = [UInt8](repeating: 0, count: w * h * 4)
let bc = CGContext(data: &buf, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
bc.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))  // buf row 0 = top
// edge point: semi-transparent pixel closest to the image centre
var best = (0, 0, Double.infinity)
for y in 0..<h { for x in 0..<w { let al = buf[(y * w + x) * 4 + 3]; if al > 60 && al < 200 {
    let d = hypot(Double(x - w / 2), Double(y - h / 2)); if d < best.2 { best = (x, y, d) } } } }
let zx = min(max(best.0 - 32, 0), w - 64), zy = min(max(best.1 - 32, 0), h - 64)
func save(_ i: CGImage, _ p: String) {
    let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: p) as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(d, i, nil); CGImageDestinationFinalize(d)
}
let bgs: [(String, CGColor)] = [("dark", CGColor(srgbRed: 0x0E/255.0, green: 0x16/255.0, blue: 0x21/255.0, alpha: 1)),
    ("black", CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1)), ("white", CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)),
    ("light", CGColor(srgbRed: 0xC8/255.0, green: 0xD8/255.0, blue: 0xB0/255.0, alpha: 1))]
for (name, c) in bgs {
    let fc = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    fc.setFillColor(c); fc.fill(CGRect(x: 0, y: 0, width: w, height: h)); fc.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    let full = fc.makeImage()!; save(full, "\(a[2])-\(name).png")
    let crop = full.cropping(to: CGRect(x: zx, y: zy, width: 64, height: 64))!  // CGImage crop is top-down
    let zc = CGContext(data: nil, width: 256, height: 256, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    zc.interpolationQuality = .none; zc.draw(crop, in: CGRect(x: 0, y: 0, width: 256, height: 256))
    save(zc.makeImage()!, "\(a[2])-\(name)-zoom.png")
}
