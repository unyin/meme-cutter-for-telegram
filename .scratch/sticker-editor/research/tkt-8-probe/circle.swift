// circle OUT R G B : 256 px transparent PNG with an anti-aliased filled circle and a light label
import CoreGraphics; import Foundation; import ImageIO; import UniformTypeIdentifiers; import CoreText
let a = CommandLine.arguments; let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
let c = CGContext(data: nil, width: 256, height: 256, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
c.setShouldAntialias(true)
c.setFillColor(CGColor(srgbRed: Double(a[2])!/255, green: Double(a[3])!/255, blue: Double(a[4])!/255, alpha: 1))
c.fillEllipse(in: CGRect(x: 28, y: 28, width: 200, height: 200))
let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 44, nil)
let s = NSAttributedString(string: "beer", attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font,
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(srgbRed: 0.95, green: 0.95, blue: 0.95, alpha: 1)])
c.textPosition = CGPoint(x: 80, y: 112); CTLineDraw(CTLineCreateWithAttributedString(s), c)
let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(d, c.makeImage()!, nil); CGImageDestinationFinalize(d)
