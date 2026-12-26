import Foundation
import ImageIO
import Vision

struct TextBox: Encodable {
    let text: String
    let x, y, width, height: CGFloat
}

// No image paths or persistent files: a single bounded screenshot arrives on stdin.
let data = FileHandle.standardInput.readDataToEndOfFile()
guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let type = CGImageSourceGetType(source) as String?,
      ["public.jpeg", "public.png", "public.heic", "public.heif"].contains(type),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0, width <= 12000, height <= 12000, width * height <= 24000000
else { exit(2) }

let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: min(3500, max(width, height))
]
guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { exit(2) }

do {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: image).perform([request])
    let boxes = (request.results ?? []).compactMap { result -> TextBox? in
        guard let line = result.topCandidates(1).first else { return nil }
        let rect = result.boundingBox
        return TextBox(text: line.string, x: rect.minX, y: 1 - rect.maxY, width: rect.width, height: rect.height)
    }
    FileHandle.standardOutput.write(try JSONEncoder().encode(boxes))
} catch {
    exit(3)
}
