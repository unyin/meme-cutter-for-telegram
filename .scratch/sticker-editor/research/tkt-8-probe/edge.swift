import CoreImage; import Foundation
let ctx = CIContext()
for p in CommandLine.arguments.dropFirst() {
  let i = CIImage(contentsOf: URL(fileURLWithPath: p), options: [.applyOrientationProperty: false])!
  let w = Int(i.extent.width), h = Int(i.extent.height)
  var b = [UInt8](repeating: 0, count: w*h*4)
  ctx.render(i.applyingFilter("CIUnpremultiply"), toBitmap: &b, rowBytes: w*4, bounds: i.extent, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
  var s = 0.0, n = 0.0
  for k in stride(from: 0, to: b.count, by: 4) where b[k+3] > 10 && b[k+3] < 245 { s += (Double(b[k]) + Double(b[k+1]) + Double(b[k+2])) / 3; n += 1 }
  print(p, "edge pixels:", Int(n), "mean brightness of edge colour:", Int(s/n))
}
