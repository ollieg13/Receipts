// practice <in.mp4> <film-copy.json> <out.mp4> [from to]   the film at 1280x720 with the presenter's lines in a band below the picture (1280x860, 30 fps)
import AVFoundation
import CoreImage
import AppKit
func die(_ s: String) -> Never { FileHandle.standardError.write((s + "\n").data(using: .utf8)!); exit(1) }
let a = CommandLine.arguments; guard a.count > 3 else { die("practice <in> <film-copy.json> <out> [from to]") }
let W = 1280.0, H = 720.0, B = 140.0
struct Line { let at: Double; let text: String }
guard let d = FileManager.default.contents(atPath: a[2]), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let say = j["say"] as? [[String: Any]] else { die("no lines in \(a[2])") }
let lines = say.map { Line(at: ($0["at"] as! NSNumber).doubleValue, text: $0["text"] as! String) }
func clock(_ t: Double) -> String { String(format: "%d:%02d", Int(t) / 60, Int(t) % 60) }
// One picture per line: the line to say now in white, the next one with its time in grey
func band(_ i: Int) -> CIImage {
  let c = CGContext(data: nil, width: Int(W), height: Int(B), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  c.setFillColor(CGColor(gray: 0.05, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: W, height: B))
  NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
  let p = NSMutableParagraphStyle(); p.lineBreakMode = .byWordWrapping
  if i >= 0 { (lines[i].text as NSString).draw(with: NSRect(x: 40, y: 44, width: W - 80, height: B - 54), options: [.usesLineFragmentOrigin], attributes: [.font: NSFont.systemFont(ofSize: 27, weight: .semibold), .foregroundColor: NSColor.white, .paragraphStyle: p]) }
  if i + 1 < lines.count { let q = NSMutableParagraphStyle(); q.lineBreakMode = .byTruncatingTail
    ("\(clock(lines[i + 1].at))   \(lines[i + 1].text)" as NSString).draw(with: NSRect(x: 40, y: 12, width: W - 80, height: 24), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 17, weight: .regular), .foregroundColor: NSColor(white: 0.66, alpha: 1), .paragraphStyle: q]) }
  NSGraphicsContext.restoreGraphicsState(); return CIImage(cgImage: c.makeImage()!)
}
// bands[0] is shown before the first line, bands[i + 1] while line i is the last one that has begun. The export below runs in
// the background; the program waits for it on sem.
let bands = (-1..<lines.count).map(band), sem = DispatchSemaphore(value: 0)
Task {
  do {
    let asset = AVURLAsset(url: URL(fileURLWithPath: a[1])), out = URL(fileURLWithPath: a[3])
    // for every picture: the film scaled to W, above the band that belongs to its second
    let comp = try await AVMutableVideoComposition.videoComposition(with: asset, applyingCIFiltersWithHandler: { r in
      let t = CMTimeGetSeconds(r.compositionTime), s = r.sourceImage, k = W / s.extent.width
      let i = lines.lastIndex { $0.at <= t + 0.001 } ?? -1
      let pic = s.transformed(by: CGAffineTransform(scaleX: k, y: k).concatenating(CGAffineTransform(translationX: 0, y: B)))
      r.finish(with: pic.composited(over: bands[i + 1]).cropped(to: CGRect(x: 0, y: 0, width: W, height: H + B)), context: nil)
    })
    comp.renderSize = CGSize(width: W, height: H + B); comp.frameDuration = CMTime(value: 1, timescale: 30)
    guard let x = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetHighestQuality) else { die("no export session") }
    x.videoComposition = comp; x.shouldOptimizeForNetworkUse = false
    let dur = CMTimeGetSeconds(try await asset.load(.duration)); var len = dur
    if a.count > 5, let f = Double(a[4]), let to = Double(a[5]) { len = min(to, dur) - f; x.timeRange = CMTimeRange(start: CMTime(seconds: f, preferredTimescale: 600), duration: CMTime(seconds: len, preferredTimescale: 600)) }
    x.fileLengthLimit = Int64(len * 500_000)  // about 4 Mbit/s
    try? FileManager.default.removeItem(at: out); try await x.export(to: out, as: .mp4)
    print("\(out.path)  \(String(format: "%.2f", len)) s  \((try FileManager.default.attributesOfItem(atPath: out.path)[.size] as! Int) / 1_000_000) MB")
  } catch { die("\(error)") }
  sem.signal()
}
sem.wait()
