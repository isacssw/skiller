// Reads the text in each image with macOS Vision and prints it, one block per file:
//   ==> <file>
//   <recognized lines>
// run-flows.mjs compiles it once and runs it on frames sampled from every recording, so the privacy check also looks
// at the pixels a viewer sees, not only at the page's text. Local only: Vision runs on the Mac, nothing is uploaded.
import Foundation
import Vision
import AppKit

for path in CommandLine.arguments.dropFirst() {
  print("==> \(path)")
  guard let image = NSImage(contentsOfFile: path),
        let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print("(unreadable)"); continue }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  do {
    try VNImageRequestHandler(cgImage: cg, options: [:]).perform([request])
    for observation in request.results ?? [] {
      if let text = observation.topCandidates(1).first?.string { print(text) }
    }
  } catch { print("(failed: \(error.localizedDescription))") }
}
