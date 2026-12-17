// mux <out.mp4> <audio.wav | -> <start>=<segment.mp4> ...   joins H.264 segments without re-encoding and adds the audio as AAC
import AVFoundation
import Foundation
func die(_ s: String) -> Never { FileHandle.standardError.write((s + "\n").data(using: .utf8)!); exit(1) }
let a = CommandLine.arguments; guard a.count > 3 else { die("mux <out> <audio|-> <start>=<segment> ...") }
let out = URL(fileURLWithPath: a[1]); let sem = DispatchSemaphore(value: 0)
Task {
  do {
    let comp = AVMutableComposition(); let v = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    var end = CMTime.zero
    // Starts are rounded to 1/60 s, one picture. A gap between two segments stays as an empty stretch, and a gap or an overlap is
    // only reported.
    for s in a[3...] {
      let p = s.split(separator: "=", maxSplits: 1); let at = CMTime(value: CMTimeValue((Double(p[0])! * 60).rounded()), timescale: 60)
      let asset = AVURLAsset(url: URL(fileURLWithPath: String(p[1])), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
      guard let t = try await asset.loadTracks(withMediaType: .video).first else { die("no video in \(p[1])") }
      let r = try await t.load(.timeRange)
      if CMTimeCompare(at, end) != 0 { print("note: gap or overlap of \(CMTimeGetSeconds(at) - CMTimeGetSeconds(end)) s before \(p[1])") }
      if CMTimeCompare(at, end) > 0 { v.insertEmptyTimeRange(CMTimeRange(start: end, end: at)) }
      try v.insertTimeRange(r, of: t, at: at); end = CMTimeAdd(at, CMTimeConvertScale(r.duration, timescale: 60, method: .roundHalfAwayFromZero))
    }
    // The sound becomes AAC (256 kbit/s) in a temporary file and is cut where the picture ends.
    if a[2] != "-" {
      let m4a = FileManager.default.temporaryDirectory.appendingPathComponent("receipts-mix-\(getpid()).m4a"); try? FileManager.default.removeItem(at: m4a)
      let c = Process(); c.executableURL = URL(fileURLWithPath: "/usr/bin/afconvert"); c.arguments = ["-f", "m4af", "-d", "aac", "-b", "256000", "-q", "127", a[2], m4a.path]; try c.run(); c.waitUntilExit(); if c.terminationStatus != 0 { die("afconvert failed") }
      let au = AVURLAsset(url: m4a, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true]); guard let t = try await au.loadTracks(withMediaType: .audio).first else { die("no audio") }
      defer { try? FileManager.default.removeItem(at: m4a) }
      let d = try await t.load(.timeRange); let w = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
      try w.insertTimeRange(CMTimeRange(start: d.start, duration: CMTimeMinimum(d.duration, end)), of: t, at: .zero)
    }
    try? FileManager.default.removeItem(at: out)
    guard let x = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough) else { die("no export session") }
    x.shouldOptimizeForNetworkUse = false // true writes the whole film twice and needs twice the free space; it only matters for streaming
    try await x.export(to: out, as: .mp4)
    let f = AVURLAsset(url: out); let d = try await f.load(.duration); print("\(out.path)  \(CMTimeGetSeconds(d)) s  \((try FileManager.default.attributesOfItem(atPath: out.path)[.size] as! Int) / 1_000_000) MB")
  } catch { die("\(error)") }
  sem.signal()
}
sem.wait()
