// Throwaway: GenerateIterativeSegmentationRequest (macOS 27) asset status, and, when the model is there, a tap test.
// usage: iter IMAGE x y   (normalised, as passed to NormalizedPoint)
import CoreImage
import Foundation
import Vision
setvbuf(stdout, nil, _IOLBF, 0)

let a = CommandLine.arguments
let url = URL(fileURLWithPath: a[1])
let point = NormalizedPoint(x: Double(a[2])!, y: Double(a[3])!)
let done = DispatchSemaphore(value: 0)
Task.detached {
    do {
        let request = GenerateIterativeSegmentationRequest(seedPoint: point)
        let status = await request.assetStatus
        print("assetStatus \(status)")
        if case .ready = status {
            let handler = ImageRequestHandler(url)
            let t0 = Date()
            if let obs = try await handler.perform(request) {
                let cg = try obs.cgImage
                print("mask \(cg.width)x\(cg.height) conf \(obs.confidence) in \(String(format: "%.2f", Date().timeIntervalSince(t0))) s")
                let ci = CIImage(cgImage: cg)
                try CIContext().writePNGRepresentation(of: ci, to: URL(fileURLWithPath: a[1] + ".tap.png"), format: .L8, colorSpace: CGColorSpace(name: CGColorSpace.linearGray)!)
            } else { print("nil") }
        }
    } catch { print("error \(error)") }
    done.signal()
}
done.wait()
