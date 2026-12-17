// Makes scripts/demo/awake.mp4: 20 s of a black 16x16 picture with a silent sound track. An iPhone on plain http has no wake
// lock, and it doesn't lock while a video with sound plays; the audience's phones play this one (run.mjs GET
// /__follow/awake.mp4, follow.js keepAwake()). The file is committed; to make it again:
//   swift scripts/demo/awake.swift scripts/demo/awake.mp4
import AVFoundation

let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "awake.mp4")
let secs = 20, fps = 2, rate = 22050
try? FileManager.default.removeItem(at: out)
let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true // the index first: it plays from the first bytes

let video = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 16, AVVideoHeightKey: 16,
  AVVideoCompressionPropertiesKey: [AVVideoProfileLevelKey: AVVideoProfileLevelH264BaselineAutoLevel, AVVideoAverageBitRateKey: 4000]])
let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: video, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 16, kCVPixelBufferHeightKey as String: 16])
let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 16000])
for i in [video, audio] { i.expectsMediaDataInRealTime = false; writer.add(i) }
guard writer.startWriting() else { fatalError("\(writer.error!)") }
writer.startSession(atSourceTime: .zero)

func wait(_ i: AVAssetWriterInput) { while !i.isReadyForMoreMediaData { usleep(2000); if writer.status == .failed { fatalError("\(writer.error!)") } } }
var pcm = AudioStreamBasicDescription(mSampleRate: Double(rate), mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
  mBytesPerPacket: 2, mFramesPerPacket: 1, mBytesPerFrame: 2, mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
var format: CMAudioFormatDescription?
CMAudioFormatDescriptionCreate(allocator: nil, asbd: &pcm, layoutSize: 0, layout: nil, magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &format)
for s in 0..<secs { // a second at a time, both tracks
  for f in 0..<fps {
    var b: CVPixelBuffer?
    CVPixelBufferCreate(nil, 16, 16, kCVPixelFormatType_32BGRA, nil, &b)
    CVPixelBufferLockBaseAddress(b!, []); memset(CVPixelBufferGetBaseAddress(b!), 0, CVPixelBufferGetDataSize(b!)); CVPixelBufferUnlockBaseAddress(b!, [])
    wait(video)
    if !pixels.append(b!, withPresentationTime: CMTime(value: CMTimeValue(s * fps + f), timescale: CMTimeScale(fps))) { fatalError("\(writer.error!)") }
  }
  var block: CMBlockBuffer?, sample: CMSampleBuffer?
  CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: rate * 2, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: rate * 2, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
  CMBlockBufferFillDataBytes(with: 0, blockBuffer: block!, offsetIntoDestination: 0, dataLength: rate * 2)
  CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: format!, sampleCount: rate, presentationTimeStamp: CMTime(value: CMTimeValue(s * rate), timescale: CMTimeScale(rate)), packetDescriptions: nil, sampleBufferOut: &sample)
  wait(audio)
  if !audio.append(sample!) { fatalError("\(writer.error!)") }
}
writer.endSession(atSourceTime: CMTime(value: CMTimeValue(secs), timescale: 1))
video.markAsFinished(); audio.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
if writer.status != .completed { fatalError("\(writer.error!)") }
let a = AVURLAsset(url: out), g = DispatchSemaphore(value: 0)
Task { for t in try await a.load(.tracks) { print(t.mediaType.rawValue, try await t.load(.timeRange).duration.seconds) }; g.signal() }
g.wait()
