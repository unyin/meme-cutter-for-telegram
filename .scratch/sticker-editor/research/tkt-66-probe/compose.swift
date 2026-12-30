// Throwaway: lifts the subject out of each input and lays the cut-outs side by side on a pale background.
// usage: compose OUT.png GAP IN1 IN2 ...   (GAP in px; negative overlaps)
import CoreImage
import Foundation
import Vision

let a = CommandLine.arguments
let out = a[1], gap = CGFloat(Double(a[2])!)
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
let height: CGFloat = 600
var cuts: [CIImage] = []
for p in a.dropFirst(3) {
    let img = CIImage(contentsOf: URL(fileURLWithPath: p), options: [.colorSpace: sRGB])!
    let h = VNImageRequestHandler(ciImage: img)
    let r = VNGenerateForegroundInstanceMaskRequest()
    try h.perform([r])
    let o = r.results!.first!
    let buf = try o.generateMaskedImage(ofInstances: o.allInstances, from: h, croppedToInstancesExtent: true)
    var c = CIImage(cvPixelBuffer: buf)
    c = c.transformed(by: CGAffineTransform(scaleX: height / c.extent.height, y: height / c.extent.height))
    cuts.append(c.transformed(by: CGAffineTransform(translationX: -c.extent.minX, y: -c.extent.minY)))
}
let total = cuts.reduce(0) { $0 + $1.extent.width } + gap * CGFloat(cuts.count + 1)
let canvas = CGRect(x: 0, y: 0, width: max(total, 200).rounded(), height: height + 100)
var pic = CIImage(color: CIColor(red: 0.93, green: 0.92, blue: 0.88)).cropped(to: canvas)
var x = gap
for c in cuts {
    pic = c.transformed(by: CGAffineTransform(translationX: x, y: 50)).composited(over: pic)
    x += c.extent.width + gap
}
try CIContext().writePNGRepresentation(of: pic.cropped(to: canvas), to: URL(fileURLWithPath: out), format: .RGBA8, colorSpace: sRGB)
print("wrote \(out) \(canvas.size)")
