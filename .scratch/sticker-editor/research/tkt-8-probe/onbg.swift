import CoreImage; import Foundation
let a = CommandLine.arguments; let ctx = CIContext()
var img = CIImage(contentsOf: URL(fileURLWithPath: a[1]))!
let bg = CIImage(color: CIColor(red: 1, green: 0, blue: 1)).cropped(to: img.extent)
img = img.composited(over: bg)
let r = CGRect(x: Double(a[3])!, y: img.extent.height - Double(a[4])! - Double(a[5])!, width: Double(a[5])!, height: Double(a[5])!)
try! ctx.writePNGRepresentation(of: img.cropped(to: r), to: URL(fileURLWithPath: a[2]), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
