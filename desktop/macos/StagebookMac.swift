import Cocoa
import WebKit
import UniformTypeIdentifiers
import Network
import Darwin
import CryptoKit
import Compression

// MARK: - Streaming ZIP & Hashing Helpers

private let stagebookCRC32Table: [UInt32] = {
    (0..<256).map { i -> UInt32 in
        var c = UInt32(i)
        for _ in 0..<8 {
            c = (c & 1) != 0 ? (0xedb88320 ^ (c >> 1)) : (c >> 1)
        }
        return c
    }
}()

private func stagebookUpdateCRC32(_ crc: UInt32, data: Data) -> UInt32 {
    var c = crc
    data.withUnsafeBytes { raw in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
        for i in 0..<raw.count {
            c = stagebookCRC32Table[Int((c ^ UInt32(ptr[i])) & 0xff)] ^ (c >> 8)
        }
    }
    return c
}

private func stagebookSHA256File(_ url: URL) throws -> String {
    let fh = try FileHandle(forReadingFrom: url)
    defer { try? fh.close() }
    var hasher = SHA256()
    while true {
        let chunk = try fh.read(upToCount: 1024 * 1024) ?? Data()
        if chunk.isEmpty { break }
        hasher.update(data: chunk)
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
}

private func stagebookIsSafeArchivePath(_ relPath: String) -> Bool {
    if relPath.isEmpty || relPath.hasPrefix("/") || relPath.contains("\\") || relPath.contains("\0") {
        return false
    }
    if relPath.count >= 2 && relPath[relPath.index(after: relPath.startIndex)] == ":" {
        return false
    }
    let parts = relPath.split(separator: "/", omittingEmptySubsequences: false)
    for seg in parts {
        if seg.isEmpty || seg == "." || seg == ".." { return false }
    }
    return true
}

private func stagebookShouldStoreUncompressed(_ arcPath: String) -> Bool {
    let ext = (arcPath as NSString).pathExtension.lowercased()
    return ["mp3", "mp4", "m4a", "webm", "mov", "jpg", "jpeg", "png", "webp", "ogg", "aac", "flac"].contains(ext)
}

private func stagebookCompressRawDeflate(_ input: Data) -> Data? {
    if input.isEmpty { return Data() }
    var stream = compression_stream(dst_ptr: UnsafeMutablePointer<UInt8>.allocate(capacity: 1), dst_size: 0, src_ptr: UnsafePointer<UInt8>(bitPattern: 1)!, src_size: 0, state: nil)
    stream.dst_ptr.deallocate()
    guard compression_stream_init(&stream, COMPRESSION_STREAM_ENCODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
        return nil
    }
    defer { compression_stream_destroy(&stream) }
    let chunkCap = 65536
    let dstBuf = UnsafeMutablePointer<UInt8>.allocate(capacity: chunkCap)
    defer { dstBuf.deallocate() }
    var output = Data()
    return input.withUnsafeBytes { raw -> Data? in
        guard let srcBase = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return Data() }
        stream.src_ptr = srcBase
        stream.src_size = raw.count
        while true {
            stream.dst_ptr = dstBuf
            stream.dst_size = chunkCap
            let status = compression_stream_process(&stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
            let produced = chunkCap - stream.dst_size
            if produced > 0 { output.append(dstBuf, count: produced) }
            if status == COMPRESSION_STATUS_END { return output }
            if status != COMPRESSION_STATUS_OK { return nil }
        }
    }
}

private func stagebookInflateRawDeflate(_ input: Data, to outHandle: FileHandle) throws -> Int {
    if input.isEmpty { return 0 }
    var stream = compression_stream(dst_ptr: UnsafeMutablePointer<UInt8>.allocate(capacity: 1), dst_size: 0, src_ptr: UnsafePointer<UInt8>(bitPattern: 1)!, src_size: 0, state: nil)
    stream.dst_ptr.deallocate()
    guard compression_stream_init(&stream, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
        throw NSError(domain: "StagebookDesktop", code: 20, userInfo: [NSLocalizedDescriptionKey: "Failed to initialize ZIP inflate stream"])
    }
    defer { compression_stream_destroy(&stream) }
    let chunkCap = 131072
    let dstBuf = UnsafeMutablePointer<UInt8>.allocate(capacity: chunkCap)
    defer { dstBuf.deallocate() }
    var totalOut = 0
    try input.withUnsafeBytes { raw in
        guard let srcBase = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
        stream.src_ptr = srcBase
        stream.src_size = raw.count
        while true {
            stream.dst_ptr = dstBuf
            stream.dst_size = chunkCap
            let status = compression_stream_process(&stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
            let produced = chunkCap - stream.dst_size
            if produced > 0 {
                try outHandle.write(contentsOf: Data(bytesNoCopy: dstBuf, count: produced, deallocator: .none))
                totalOut += produced
            }
            if status == COMPRESSION_STATUS_END { break }
            if status != COMPRESSION_STATUS_OK {
                throw NSError(domain: "StagebookDesktop", code: 21, userInfo: [NSLocalizedDescriptionKey: "Corrupt compressed ZIP stream"])
            }
        }
    }
    return totalOut
}

private func readLE16(_ data: Data, _ off: Int) -> UInt16 {
    UInt16(data[off]) | (UInt16(data[off + 1]) << 8)
}
private func readLE32(_ data: Data, _ off: Int) -> UInt32 {
    UInt32(data[off]) | (UInt32(data[off + 1]) << 8) | (UInt32(data[off + 2]) << 16) | (UInt32(data[off + 3]) << 24)
}
private func readLE64(_ data: Data, _ off: Int) -> UInt64 {
    UInt64(readLE32(data, off)) | (UInt64(readLE32(data, off + 4)) << 32)
}
private func appendLE16(_ d: inout Data, _ v: UInt16) {
    var x = v.littleEndian; Swift.withUnsafeBytes(of: &x) { d.append(contentsOf: $0) }
}
private func appendLE32(_ d: inout Data, _ v: UInt32) {
    var x = v.littleEndian; Swift.withUnsafeBytes(of: &x) { d.append(contentsOf: $0) }
}
private func appendLE64(_ d: inout Data, _ v: UInt64) {
    var x = v.littleEndian; Swift.withUnsafeBytes(of: &x) { d.append(contentsOf: $0) }
}

private func stagebookLinkOrCopyAtomic(from src: URL, to dst: URL) throws {
    let fm = FileManager.default
    let parent = dst.deletingLastPathComponent()
    try fm.createDirectory(at: parent, withIntermediateDirectories: true)
    let tmp = parent.appendingPathComponent(".stagebook-link-\(UUID().uuidString)")
    defer { if fm.fileExists(atPath: tmp.path) { try? fm.removeItem(at: tmp) } }
    do {
        try fm.linkItem(at: src, to: tmp)
    } catch {
        try fm.copyItem(at: src, to: tmp)
    }
    if fm.fileExists(atPath: dst.path) {
        _ = try fm.replaceItemAt(dst, withItemAt: tmp, backupItemName: nil, options: [])
    } else {
        try fm.moveItem(at: tmp, to: dst)
    }
}

private func stagebookFileStat(_ path: String) -> stat? {
    var st = stat()
    guard lstat(path, &st) == 0 else { return nil }
    return st
}

// MARK: - Path & File Registry

final class DesktopFileRegistry {
    private final class ActiveWriteJob {
        let handle: FileHandle
        let tmpURL: URL
        let targetURL: URL
        let rootURL: URL
        let deduplicate: Bool
        var hasher: SHA256
        var bytesWritten: Int64

        init(handle: FileHandle, tmpURL: URL, targetURL: URL, rootURL: URL, deduplicate: Bool) {
            self.handle = handle
            self.tmpURL = tmpURL
            self.targetURL = targetURL
            self.rootURL = rootURL
            self.deduplicate = deduplicate
            self.hasher = SHA256()
            self.bytesWritten = 0
        }
    }

    private let stateLock = NSLock()
    private var directories: [String: URL] = [:]
    private var tempDirectories: Set<String> = []
    private var activeWrites: [String: ActiveWriteJob] = [:]
    private let fm = FileManager.default
    private let recentKey = "StagebookRecentProductionsV1"
    private let customStorageKey = "StagebookCustomStoragePathV1"
    private let defaultStorageOverride: URL?
    private var overrideCustomStoragePath: String?

    init(defaultStorageOverride: URL? = nil) {
        self.defaultStorageOverride = defaultStorageOverride
    }

    struct RecentEntry: Codable {
        let path: String
        let name: String
        let label: String
    }

    func registerDirectory(_ url: URL) -> [String: Any] {
        let canonical = url.resolvingSymlinksInPath().standardizedFileURL
        stateLock.lock()
        defer { stateLock.unlock() }
        for (existingId, existingURL) in directories where existingURL.path == canonical.path {
            return ["id": existingId, "name": canonical.lastPathComponent, "path": canonical.path]
        }
        let id = UUID().uuidString.lowercased()
        directories[id] = canonical
        return ["id": id, "name": canonical.lastPathComponent, "path": canonical.path]
    }

    func directoryURL(for id: String) -> URL? {
        stateLock.lock()
        defer { stateLock.unlock() }
        return directories[id]
    }

    func openDirectoryByPath(_ path: String) -> [String: Any]? {
        let url = URL(fileURLWithPath: path).resolvingSymlinksInPath().standardizedFileURL
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else {
            return nil
        }
        return registerDirectory(url)
    }

    func resolveSafeURL(dirId: String, relPath: String) throws -> URL {
        guard let root = directoryURL(for: dirId) else {
            throw NSError(domain: "StagebookDesktop", code: 1, userInfo: [NSLocalizedDescriptionKey: "Unknown directory handle"])
        }
        if relPath.isEmpty {
            return root
        }
        if relPath.hasPrefix("/") || relPath.contains("\\") || relPath.contains("\0") {
            throw NSError(domain: "StagebookDesktop", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid relative path"])
        }
        let segments = relPath.split(separator: "/", omittingEmptySubsequences: false)
        for seg in segments {
            if seg.isEmpty || seg == "." || seg == ".." {
                throw NSError(domain: "StagebookDesktop", code: 3, userInfo: [NSLocalizedDescriptionKey: "Unsafe path segment"])
            }
        }
        let candidate = root.appendingPathComponent(relPath).standardizedFileURL
        let rootPrefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        guard candidate.path == root.path || candidate.path.hasPrefix(rootPrefix) else {
            throw NSError(domain: "StagebookDesktop", code: 4, userInfo: [NSLocalizedDescriptionKey: "Path escapes authorized root"])
        }
        // Check symlink traversal on existing ancestor
        var probe = candidate
        while !fm.fileExists(atPath: probe.path) && probe.path != root.path && probe.path.count > root.path.count {
            probe = probe.deletingLastPathComponent()
        }
        let resolvedProbe = probe.resolvingSymlinksInPath().standardizedFileURL
        guard resolvedProbe.path == root.path || resolvedProbe.path.hasPrefix(rootPrefix) else {
            throw NSError(domain: "StagebookDesktop", code: 5, userInfo: [NSLocalizedDescriptionKey: "Symlink escapes authorized root"])
        }
        return candidate
    }

    func listDirectory(dirId: String, relPath: String) throws -> [[String: String]] {
        let dirURL = try resolveSafeURL(dirId: dirId, relPath: relPath)
        let items = try fm.contentsOfDirectory(at: dirURL, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: [])
        var out: [[String: String]] = []
        for item in items.sorted(by: { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }) {
            let name = item.lastPathComponent
            if name.hasPrefix(".") { continue }
            let vals = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            if vals?.isSymbolicLink == true { continue }
            let kind = (vals?.isDirectory == true) ? "directory" : "file"
            out.append(["name": name, "kind": kind])
        }
        return out
    }

    func statPath(dirId: String, relPath: String) throws -> [String: Any] {
        let url = try resolveSafeURL(dirId: dirId, relPath: relPath)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: url.path, isDirectory: &isDir) else {
            return ["exists": false]
        }
        return ["exists": true, "kind": isDir.boolValue ? "directory" : "file"]
    }

    func readFile(dirId: String, relPath: String) throws -> [String: Any]? {
        let url = try resolveSafeURL(dirId: dirId, relPath: relPath)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: url.path, isDirectory: &isDir), !isDir.boolValue else {
            return nil
        }
        let data = try Data(contentsOf: url)
        return ["base64": data.base64EncodedString(), "size": data.count]
    }

    func writeFile(dirId: String, relPath: String, base64: String) throws {
        let url = try resolveSafeURL(dirId: dirId, relPath: relPath)
        guard let data = Data(base64Encoded: base64) else {
            throw NSError(domain: "StagebookDesktop", code: 6, userInfo: [NSLocalizedDescriptionKey: "Invalid base64 payload"])
        }
        try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url, options: .atomic)
    }

    func statFileSize(dirId: String, relPath: String) throws -> Int64? {
        let url = try resolveSafeURL(dirId: dirId, relPath: relPath)
        guard let st = stagebookFileStat(url.path) else { return nil }
        let mode = st.st_mode & S_IFMT
        if mode != S_IFREG { return nil }
        return Int64(st.st_size)
    }

    func readTextBatch(dirId: String, relPaths: [String]) throws -> [String: Any] {
        var files: [String: String] = [:]
        var missing: [String] = []
        for relPath in relPaths {
            let url = try resolveSafeURL(dirId: dirId, relPath: relPath)
            guard let st = stagebookFileStat(url.path), (st.st_mode & S_IFMT) == S_IFREG else {
                missing.append(relPath)
                continue
            }
            let text = try String(contentsOf: url, encoding: .utf8)
            files[relPath] = text
        }
        return ["files": files, "missing": missing]
    }

    func writeTextBatch(dirId: String, entries: [[String: Any]]) throws -> [String: Any] {
        var written = 0
        for entry in entries {
            guard let relPath = entry["relPath"] as? String,
                  let text = entry["text"] as? String else {
                throw NSError(domain: "StagebookDesktop", code: 10, userInfo: [NSLocalizedDescriptionKey: "Invalid text batch entry"])
            }
            let url = try resolveSafeURL(dirId: dirId, relPath: relPath)
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: url, options: .atomic)
            written += 1
        }
        return ["written": written]
    }

    private func vaultURLForHash(rootURL: URL, sha256: String, ext: String) -> URL {
        let lower = ext.lowercased()
        let safeExt = (!lower.isEmpty && lower.count <= 8 && lower.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }) ? ".\(lower)" : ".bin"
        let prefix = String(sha256.prefix(2))
        return rootURL
            .appendingPathComponent(".stagebook-vault", isDirectory: true)
            .appendingPathComponent("sha256", isDirectory: true)
            .appendingPathComponent(prefix, isDirectory: true)
            .appendingPathComponent("\(sha256)\(safeExt)")
    }

    func beginFileWrite(dirId: String, relPath: String, deduplicate: Bool) throws -> [String: Any] {
        guard let rootURL = directoryURL(for: dirId) else {
            throw NSError(domain: "StagebookDesktop", code: 1, userInfo: [NSLocalizedDescriptionKey: "Unknown directory handle"])
        }
        let targetURL = try resolveSafeURL(dirId: dirId, relPath: relPath)
        let parentDir = targetURL.deletingLastPathComponent()
        try fm.createDirectory(at: parentDir, withIntermediateDirectories: true)
        let uploadId = UUID().uuidString.lowercased()
        let tmpURL = parentDir.appendingPathComponent(".stagebook-stream-\(uploadId).tmp")
        fm.createFile(atPath: tmpURL.path, contents: nil)
        let handle = try FileHandle(forWritingTo: tmpURL)
        let job = ActiveWriteJob(handle: handle, tmpURL: tmpURL, targetURL: targetURL, rootURL: rootURL, deduplicate: deduplicate)
        stateLock.lock()
        activeWrites[uploadId] = job
        stateLock.unlock()
        return ["uploadId": uploadId]
    }

    func appendFileChunk(uploadId: String, base64Chunk: String) throws -> [String: Any] {
        stateLock.lock()
        let job = activeWrites[uploadId]
        stateLock.unlock()
        guard let job = job else {
            throw NSError(domain: "StagebookDesktop", code: 11, userInfo: [NSLocalizedDescriptionKey: "Unknown upload handle"])
        }
        guard let chunk = Data(base64Encoded: base64Chunk) else {
            throw NSError(domain: "StagebookDesktop", code: 12, userInfo: [NSLocalizedDescriptionKey: "Invalid chunk payload"])
        }
        if !chunk.isEmpty {
            try job.handle.write(contentsOf: chunk)
            job.hasher.update(data: chunk)
            job.bytesWritten += Int64(chunk.count)
        }
        return ["bytesWritten": job.bytesWritten]
    }

    func commitFileWrite(uploadId: String) throws -> [String: Any] {
        stateLock.lock()
        let job = activeWrites.removeValue(forKey: uploadId)
        stateLock.unlock()
        guard let job = job else {
            throw NSError(domain: "StagebookDesktop", code: 11, userInfo: [NSLocalizedDescriptionKey: "Unknown upload handle"])
        }
        do {
            try job.handle.close()
            let sha256 = job.hasher.finalize().map { String(format: "%02x", $0) }.joined()
            var deduplicated = false
            if job.deduplicate {
                let vaultURL = vaultURLForHash(rootURL: job.rootURL, sha256: sha256, ext: job.targetURL.pathExtension)
                try fm.createDirectory(at: vaultURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                if fm.fileExists(atPath: vaultURL.path) {
                    deduplicated = true
                    try? fm.removeItem(at: job.tmpURL)
                } else {
                    try fm.moveItem(at: job.tmpURL, to: vaultURL)
                }
                try stagebookLinkOrCopyAtomic(from: vaultURL, to: job.targetURL)
            } else {
                if fm.fileExists(atPath: job.targetURL.path) {
                    _ = try fm.replaceItemAt(job.targetURL, withItemAt: job.tmpURL, backupItemName: nil, options: [])
                } else {
                    try fm.moveItem(at: job.tmpURL, to: job.targetURL)
                }
            }
            return ["ok": true, "size": job.bytesWritten, "sha256": sha256, "deduplicated": deduplicated] as [String: Any]
        } catch {
            try? job.handle.close()
            try? fm.removeItem(at: job.tmpURL)
            throw error
        }
    }

    func abortFileWrite(uploadId: String) -> Bool {
        stateLock.lock()
        let job = activeWrites.removeValue(forKey: uploadId)
        stateLock.unlock()
        guard let job = job else { return false }
        try? job.handle.close()
        try? fm.removeItem(at: job.tmpURL)
        return true
    }

    func copyAssetBetweenDirs(srcDirId: String, srcRel: String, dstDirId: String, dstRel: String, deduplicate: Bool) throws -> [String: Any] {
        let srcURL = try resolveSafeURL(dirId: srcDirId, relPath: srcRel)
        guard let dstRoot = directoryURL(for: dstDirId) else {
            throw NSError(domain: "StagebookDesktop", code: 1, userInfo: [NSLocalizedDescriptionKey: "Unknown destination directory handle"])
        }
        let dstURL = try resolveSafeURL(dirId: dstDirId, relPath: dstRel)
        guard let srcSt = stagebookFileStat(srcURL.path), (srcSt.st_mode & S_IFMT) == S_IFREG else {
            throw NSError(domain: "StagebookDesktop", code: 13, userInfo: [NSLocalizedDescriptionKey: "Source asset not found: \(srcRel)"])
        }
        let sha256 = try stagebookSHA256File(srcURL)
        var deduplicated = false
        if deduplicate {
            let vaultURL = vaultURLForHash(rootURL: dstRoot, sha256: sha256, ext: dstURL.pathExtension)
            try fm.createDirectory(at: vaultURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            if fm.fileExists(atPath: vaultURL.path) {
                deduplicated = true
            } else {
                try stagebookLinkOrCopyAtomic(from: srcURL, to: vaultURL)
            }
            try stagebookLinkOrCopyAtomic(from: vaultURL, to: dstURL)
        } else {
            try stagebookLinkOrCopyAtomic(from: srcURL, to: dstURL)
        }
        return ["ok": true, "size": Int64(srcSt.st_size), "sha256": sha256, "deduplicated": deduplicated] as [String: Any]
    }

    func extractZipFileToTempDir(_ zipURL: URL) throws -> [String: Any] {
        let canonicalZip = zipURL.resolvingSymlinksInPath().standardizedFileURL
        guard let st = stagebookFileStat(canonicalZip.path), (st.st_mode & S_IFMT) == S_IFREG else {
            throw NSError(domain: "StagebookDesktop", code: 22, userInfo: [NSLocalizedDescriptionKey: "ZIP file not found"])
        }
        let fileSize = UInt64(st.st_size)
        guard fileSize >= 22 else {
            throw NSError(domain: "StagebookDesktop", code: 23, userInfo: [NSLocalizedDescriptionKey: "Invalid ZIP archive"])
        }
        let fh = try FileHandle(forReadingFrom: canonicalZip)
        defer { try? fh.close() }

        let stagingDir = fm.temporaryDirectory.appendingPathComponent("stagebook-zip-import-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: stagingDir, withIntermediateDirectories: true)

        do {
            let tailLen = Int(min(fileSize, 65557))
            let tailOffset = fileSize - UInt64(tailLen)
            try fh.seek(toOffset: tailOffset)
            let tailData = try fh.read(upToCount: tailLen) ?? Data()
            var eocdPos = -1
            if tailData.count >= 22 {
                for i in stride(from: tailData.count - 22, through: 0, by: -1) {
                    if readLE32(tailData, i) == 0x06054b50 && i + 22 + Int(readLE16(tailData, i + 20)) == tailData.count {
                        eocdPos = i
                        break
                    }
                }
            }
            guard eocdPos >= 0 else {
                throw NSError(domain: "StagebookDesktop", code: 24, userInfo: [NSLocalizedDescriptionKey: "ZIP central directory not found"])
            }
            var entryCount = UInt64(readLE16(tailData, eocdPos + 10))
            var cdSize = UInt64(readLE32(tailData, eocdPos + 12))
            var cdOffset = UInt64(readLE32(tailData, eocdPos + 16))
            if entryCount == 0xffff || cdSize == 0xffffffff || cdOffset == 0xffffffff {
                let locPos = eocdPos - 20
                if locPos >= 0 && readLE32(tailData, locPos) == 0x07064b50 {
                    let z64Offset = readLE64(tailData, locPos + 8)
                    try fh.seek(toOffset: z64Offset)
                    let z64 = try fh.read(upToCount: 56) ?? Data()
                    if z64.count == 56 && readLE32(z64, 0) == 0x06064b50 {
                        entryCount = readLE64(z64, 32)
                        cdSize = readLE64(z64, 40)
                        cdOffset = readLE64(z64, 48)
                    }
                }
            }
            guard entryCount <= 25000, cdOffset + cdSize <= fileSize else {
                throw NSError(domain: "StagebookDesktop", code: 25, userInfo: [NSLocalizedDescriptionKey: "Corrupt ZIP central directory"])
            }
            try fh.seek(toOffset: cdOffset)
            let cdData = try fh.read(upToCount: Int(cdSize)) ?? Data()
            guard cdData.count == Int(cdSize) else {
                throw NSError(domain: "StagebookDesktop", code: 25, userInfo: [NSLocalizedDescriptionKey: "Corrupt ZIP central directory"])
            }

            let stagingPrefix = stagingDir.path.hasSuffix("/") ? stagingDir.path : stagingDir.path + "/"
            var pos = 0
            var fileCount = 0
            var totalBytes: Int64 = 0

            for _ in 0..<Int(entryCount) {
                guard pos + 46 <= cdData.count, readLE32(cdData, pos) == 0x02014b50 else {
                    throw NSError(domain: "StagebookDesktop", code: 26, userInfo: [NSLocalizedDescriptionKey: "Corrupt ZIP entry header"])
                }
                let method = readLE16(cdData, pos + 10)
                var compSize = UInt64(readLE32(cdData, pos + 20))
                var uncompSize = UInt64(readLE32(cdData, pos + 24))
                let nameLen = Int(readLE16(cdData, pos + 28))
                let extraLen = Int(readLE16(cdData, pos + 30))
                let commentLen = Int(readLE16(cdData, pos + 32))
                let extAttr = readLE32(cdData, pos + 38)
                var localOffset = UInt64(readLE32(cdData, pos + 42))
                let nameStart = pos + 46
                let extraStart = nameStart + nameLen
                pos = extraStart + extraLen + commentLen
                guard pos <= cdData.count else {
                    throw NSError(domain: "StagebookDesktop", code: 26, userInfo: [NSLocalizedDescriptionKey: "Corrupt ZIP entry bounds"])
                }

                if uncompSize == 0xffffffff || compSize == 0xffffffff || localOffset == 0xffffffff {
                    var ep = extraStart
                    let extraEnd = extraStart + extraLen
                    while ep + 4 <= extraEnd {
                        let hdrId = readLE16(cdData, ep)
                        let dataSz = Int(readLE16(cdData, ep + 2))
                        ep += 4
                        if hdrId == 0x0001 && ep + dataSz <= extraEnd {
                            var zp = ep
                            if uncompSize == 0xffffffff && zp + 8 <= ep + dataSz { uncompSize = readLE64(cdData, zp); zp += 8 }
                            if compSize == 0xffffffff && zp + 8 <= ep + dataSz { compSize = readLE64(cdData, zp); zp += 8 }
                            if localOffset == 0xffffffff && zp + 8 <= ep + dataSz { localOffset = readLE64(cdData, zp) }
                            break
                        }
                        ep += dataSz
                    }
                }

                let nameData = cdData.subdata(in: nameStart..<(nameStart + nameLen))
                guard let entryName = String(data: nameData, encoding: .utf8) else {
                    throw NSError(domain: "StagebookDesktop", code: 27, userInfo: [NSLocalizedDescriptionKey: "Invalid UTF-8 ZIP filename"])
                }
                if entryName.hasSuffix("/") { continue }
                if entryName.hasPrefix("__MACOSX/") || entryName.split(separator: "/").contains(where: { $0.hasPrefix("._") || $0 == ".DS_Store" }) {
                    continue
                }
                let unixMode = (extAttr >> 16) & 0o170000
                if unixMode == 0o120000 { continue }
                guard stagebookIsSafeArchivePath(entryName) else {
                    throw NSError(domain: "StagebookDesktop", code: 28, userInfo: [NSLocalizedDescriptionKey: "Unsafe path in ZIP: \(entryName)"])
                }

                try fh.seek(toOffset: localOffset)
                let localHdr = try fh.read(upToCount: 30) ?? Data()
                guard localHdr.count == 30, readLE32(localHdr, 0) == 0x04034b50 else {
                    throw NSError(domain: "StagebookDesktop", code: 29, userInfo: [NSLocalizedDescriptionKey: "Corrupt ZIP local header"])
                }
                let dataOffset = localOffset + 30 + UInt64(readLE16(localHdr, 26)) + UInt64(readLE16(localHdr, 28))
                guard dataOffset + compSize <= fileSize else {
                    throw NSError(domain: "StagebookDesktop", code: 29, userInfo: [NSLocalizedDescriptionKey: "Corrupt ZIP entry data bounds"])
                }

                let outURL = stagingDir.appendingPathComponent(entryName).standardizedFileURL
                guard outURL.path.hasPrefix(stagingPrefix) else {
                    throw NSError(domain: "StagebookDesktop", code: 28, userInfo: [NSLocalizedDescriptionKey: "ZIP path escapes staging directory"])
                }
                try fm.createDirectory(at: outURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                fm.createFile(atPath: outURL.path, contents: nil)
                let outFH = try FileHandle(forWritingTo: outURL)
                defer { try? outFH.close() }

                try fh.seek(toOffset: dataOffset)
                if method == 0 {
                    var remaining = compSize
                    while remaining > 0 {
                        let toRead = Int(min(remaining, 1024 * 1024))
                        let chunk = try fh.read(upToCount: toRead) ?? Data()
                        if chunk.isEmpty { throw NSError(domain: "StagebookDesktop", code: 30, userInfo: [NSLocalizedDescriptionKey: "Unexpected EOF in ZIP entry"]) }
                        try outFH.write(contentsOf: chunk)
                        remaining -= UInt64(chunk.count)
                    }
                } else if method == 8 {
                    let compData = try fh.read(upToCount: Int(compSize)) ?? Data()
                    guard UInt64(compData.count) == compSize else {
                        throw NSError(domain: "StagebookDesktop", code: 30, userInfo: [NSLocalizedDescriptionKey: "Unexpected EOF in compressed ZIP entry"])
                    }
                    let written = try stagebookInflateRawDeflate(compData, to: outFH)
                    if UInt64(written) != uncompSize {
                        throw NSError(domain: "StagebookDesktop", code: 31, userInfo: [NSLocalizedDescriptionKey: "ZIP entry size mismatch"])
                    }
                } else {
                    throw NSError(domain: "StagebookDesktop", code: 32, userInfo: [NSLocalizedDescriptionKey: "Unsupported ZIP compression method \(method)"])
                }
                fileCount += 1
                totalBytes += Int64(uncompSize)
            }

            let reg = registerDirectory(stagingDir)
            let dirId = reg["id"] as? String ?? ""
            stateLock.lock()
            tempDirectories.insert(dirId)
            stateLock.unlock()
            return [
                "dirId": dirId,
                "name": canonicalZip.deletingPathExtension().lastPathComponent,
                "zipName": canonicalZip.lastPathComponent,
                "path": reg["path"] as? String ?? stagingDir.path,
                "fileCount": fileCount,
                "totalBytes": totalBytes
            ] as [String: Any]
        } catch {
            try? fm.removeItem(at: stagingDir)
            throw error
        }
    }

    func releaseTempDirectory(dirId: String) -> Bool {
        stateLock.lock()
        let wasTemp = tempDirectories.remove(dirId) != nil
        let url = wasTemp ? directories.removeValue(forKey: dirId) : nil
        stateLock.unlock()
        if let dirURL = url {
            try? fm.removeItem(at: dirURL)
        }
        return wasTemp
    }

    func writeNativeZip(to outputURL: URL, spec: [String: Any]) throws -> [String: Any] {
        let textEntries = spec["textEntries"] as? [[String: Any]] ?? []
        let diskEntries = spec["diskEntries"] as? [[String: Any]] ?? []
        guard textEntries.count + diskEntries.count <= 25000 else {
            throw NSError(domain: "StagebookDesktop", code: 33, userInfo: [NSLocalizedDescriptionKey: "Too many ZIP entries"])
        }

        let parentDir = outputURL.deletingLastPathComponent()
        try fm.createDirectory(at: parentDir, withIntermediateDirectories: true)
        let tmpZip = parentDir.appendingPathComponent(".stagebook-zip-\(UUID().uuidString).tmp")
        fm.createFile(atPath: tmpZip.path, contents: nil)
        let outFH = try FileHandle(forWritingTo: tmpZip)

        struct CentralRec {
            let nameData: Data
            let method: UInt16
            let crc: UInt32
            let compSize: UInt64
            let uncompSize: UInt64
            let entryOffset: UInt64
            let useZip64: Bool
        }
        var central: [CentralRec] = []
        var offset: UInt64 = 0

        func writeLocalHeader(arcPath: String, method: UInt16, crc: UInt32, compSize: UInt64, uncompSize: UInt64) throws {
            let nameData = Data(arcPath.utf8)
            let useZip64 = offset >= 0xffffffff || compSize >= 0xffffffff || uncompSize >= 0xffffffff
            var extra = Data()
            if useZip64 {
                appendLE16(&extra, 0x0001)
                appendLE16(&extra, 16)
                appendLE64(&extra, uncompSize)
                appendLE64(&extra, compSize)
            }
            var hdr = Data(capacity: 30)
            appendLE32(&hdr, 0x04034b50)
            appendLE16(&hdr, useZip64 ? 45 : 20)
            appendLE16(&hdr, 0x0800)
            appendLE16(&hdr, method)
            appendLE16(&hdr, 0)
            appendLE16(&hdr, 0)
            appendLE32(&hdr, crc)
            appendLE32(&hdr, useZip64 ? 0xffffffff : UInt32(compSize))
            appendLE32(&hdr, useZip64 ? 0xffffffff : UInt32(uncompSize))
            appendLE16(&hdr, UInt16(nameData.count))
            appendLE16(&hdr, UInt16(extra.count))

            let entryOffset = offset
            try outFH.write(contentsOf: hdr)
            try outFH.write(contentsOf: nameData)
            if !extra.isEmpty { try outFH.write(contentsOf: extra) }
            offset += UInt64(hdr.count + nameData.count + extra.count)
            central.append(CentralRec(nameData: nameData, method: method, crc: crc, compSize: compSize, uncompSize: uncompSize, entryOffset: entryOffset, useZip64: useZip64))
        }

        func writeDataEntry(arcPath: String, raw: Data) throws {
            guard stagebookIsSafeArchivePath(arcPath) else {
                throw NSError(domain: "StagebookDesktop", code: 34, userInfo: [NSLocalizedDescriptionKey: "Unsafe archive path: \(arcPath)"])
            }
            let crc = stagebookUpdateCRC32(0xffffffff, data: raw) ^ 0xffffffff
            var method: UInt16 = 0
            var payload = raw
            if !stagebookShouldStoreUncompressed(arcPath) && raw.count >= 64,
               let deflated = stagebookCompressRawDeflate(raw),
               deflated.count < raw.count {
                method = 8
                payload = deflated
            }
            try writeLocalHeader(arcPath: arcPath, method: method, crc: crc, compSize: UInt64(payload.count), uncompSize: UInt64(raw.count))
            if !payload.isEmpty {
                try outFH.write(contentsOf: payload)
                offset += UInt64(payload.count)
            }
        }

        func writeDiskEntry(arcPath: String, fileURL: URL) throws {
            guard stagebookIsSafeArchivePath(arcPath) else {
                throw NSError(domain: "StagebookDesktop", code: 34, userInfo: [NSLocalizedDescriptionKey: "Unsafe archive path: \(arcPath)"])
            }
            guard let st = stagebookFileStat(fileURL.path), (st.st_mode & S_IFMT) == S_IFREG else {
                throw NSError(domain: "StagebookDesktop", code: 35, userInfo: [NSLocalizedDescriptionKey: "Missing export asset"])
            }
            let size = UInt64(st.st_size)
            if !stagebookShouldStoreUncompressed(arcPath) && size <= 32 * 1024 * 1024 {
                try writeDataEntry(arcPath: arcPath, raw: try Data(contentsOf: fileURL))
                return
            }
            let rfh = try FileHandle(forReadingFrom: fileURL)
            defer { try? rfh.close() }
            var crc: UInt32 = 0xffffffff
            while true {
                let chunk = try rfh.read(upToCount: 1024 * 1024) ?? Data()
                if chunk.isEmpty { break }
                crc = stagebookUpdateCRC32(crc, data: chunk)
            }
            crc ^= 0xffffffff
            try writeLocalHeader(arcPath: arcPath, method: 0, crc: crc, compSize: size, uncompSize: size)
            try rfh.seek(toOffset: 0)
            while true {
                let chunk = try rfh.read(upToCount: 1024 * 1024) ?? Data()
                if chunk.isEmpty { break }
                try outFH.write(contentsOf: chunk)
                offset += UInt64(chunk.count)
            }
        }

        do {
            for item in textEntries {
                guard let arcPath = item["arcPath"] as? String else { continue }
                let text = item["text"] as? String ?? ""
                try writeDataEntry(arcPath: arcPath, raw: Data(text.utf8))
            }
            for item in diskEntries {
                guard let arcPath = item["arcPath"] as? String,
                      let dirId = item["dirId"] as? String,
                      let relPath = item["relPath"] as? String else { continue }
                let srcURL = try resolveSafeURL(dirId: dirId, relPath: relPath)
                if let sidecarKey = item["sidecarKey"] as? String, !sidecarKey.isEmpty {
                    let mimeType = item["mimeType"] as? String ?? "application/octet-stream"
                    let start = UInt64(max(0, (item["chunkStart"] as? NSNumber)?.int64Value ?? 0))
                    let reqLen = (item["chunkLength"] as? NSNumber)?.intValue
                    let rfh = try FileHandle(forReadingFrom: srcURL)
                    defer { try? rfh.close() }
                    try rfh.seek(toOffset: start)
                    let slice: Data
                    if let len = reqLen {
                        slice = try rfh.read(upToCount: max(0, len)) ?? Data()
                    } else {
                        slice = try rfh.readToEnd() ?? Data()
                    }
                    let keyJson = String(data: try JSONSerialization.data(withJSONObject: [sidecarKey]), encoding: .utf8) ?? "[\"\"]"
                    let keyLiteral = String(keyJson.dropFirst().dropLast()).replacingOccurrences(of: "<", with: "\\u003c")
                    let objJson = String(data: try JSONSerialization.data(withJSONObject: ["mimeType": mimeType, "base64": slice.base64EncodedString()]), encoding: .utf8) ?? "{}"
                    let sidecar = "globalThis.StagebookLocalAssets=globalThis.StagebookLocalAssets||Object.create(null);globalThis.StagebookLocalAssets[\(keyLiteral)]=\(objJson);\n"
                    try writeDataEntry(arcPath: arcPath, raw: Data(sidecar.utf8))
                } else {
                    try writeDiskEntry(arcPath: arcPath, fileURL: srcURL)
                }
            }

            let cdStart = offset
            var cdSize: UInt64 = 0
            for rec in central {
                var extra = Data()
                if rec.useZip64 {
                    appendLE16(&extra, 0x0001)
                    appendLE16(&extra, 24)
                    appendLE64(&extra, rec.uncompSize)
                    appendLE64(&extra, rec.compSize)
                    appendLE64(&extra, rec.entryOffset)
                }
                var cd = Data(capacity: 46)
                appendLE32(&cd, 0x02014b50)
                appendLE16(&cd, rec.useZip64 ? 45 : 20)
                appendLE16(&cd, rec.useZip64 ? 45 : 20)
                appendLE16(&cd, 0x0800)
                appendLE16(&cd, rec.method)
                appendLE16(&cd, 0)
                appendLE16(&cd, 0)
                appendLE32(&cd, rec.crc)
                appendLE32(&cd, rec.useZip64 ? 0xffffffff : UInt32(rec.compSize))
                appendLE32(&cd, rec.useZip64 ? 0xffffffff : UInt32(rec.uncompSize))
                appendLE16(&cd, UInt16(rec.nameData.count))
                appendLE16(&cd, UInt16(extra.count))
                appendLE16(&cd, 0)
                appendLE16(&cd, 0)
                appendLE16(&cd, 0)
                appendLE32(&cd, 0)
                appendLE32(&cd, rec.useZip64 ? 0xffffffff : UInt32(rec.entryOffset))
                try outFH.write(contentsOf: cd)
                try outFH.write(contentsOf: rec.nameData)
                if !extra.isEmpty { try outFH.write(contentsOf: extra) }
                cdSize += UInt64(cd.count + rec.nameData.count + extra.count)
            }
            offset += cdSize

            let needZip64Eocd = central.count >= 0xffff || cdStart >= 0xffffffff || cdSize >= 0xffffffff
            if needZip64Eocd {
                let z64Off = offset
                var z64 = Data(capacity: 56)
                appendLE32(&z64, 0x06064b50)
                appendLE64(&z64, 44)
                appendLE16(&z64, 45)
                appendLE16(&z64, 45)
                appendLE32(&z64, 0)
                appendLE32(&z64, 0)
                appendLE64(&z64, UInt64(central.count))
                appendLE64(&z64, UInt64(central.count))
                appendLE64(&z64, cdSize)
                appendLE64(&z64, cdStart)
                try outFH.write(contentsOf: z64)
                offset += UInt64(z64.count)

                var loc = Data(capacity: 20)
                appendLE32(&loc, 0x07064b50)
                appendLE32(&loc, 0)
                appendLE64(&loc, z64Off)
                appendLE32(&loc, 1)
                try outFH.write(contentsOf: loc)
                offset += UInt64(loc.count)
            }

            var eocd = Data(capacity: 22)
            appendLE32(&eocd, 0x06054b50)
            appendLE16(&eocd, 0)
            appendLE16(&eocd, 0)
            appendLE16(&eocd, needZip64Eocd ? 0xffff : UInt16(central.count))
            appendLE16(&eocd, needZip64Eocd ? 0xffff : UInt16(central.count))
            appendLE32(&eocd, needZip64Eocd ? 0xffffffff : UInt32(cdSize))
            appendLE32(&eocd, needZip64Eocd ? 0xffffffff : UInt32(cdStart))
            appendLE16(&eocd, 0)
            try outFH.write(contentsOf: eocd)
            offset += UInt64(eocd.count)

            try outFH.close()
            if fm.fileExists(atPath: outputURL.path) {
                _ = try fm.replaceItemAt(outputURL, withItemAt: tmpZip, backupItemName: nil, options: [])
            } else {
                try fm.moveItem(at: tmpZip, to: outputURL)
            }
            return ["saved": true, "path": outputURL.path, "bytes": Int64(offset)] as [String: Any]
        } catch {
            try? outFH.close()
            try? fm.removeItem(at: tmpZip)
            throw error
        }
    }

    func mkdir(dirId: String, relPath: String) throws {
        let url = try resolveSafeURL(dirId: dirId, relPath: relPath)
        try fm.createDirectory(at: url, withIntermediateDirectories: true)
    }

    func recentProjects() -> [RecentEntry] {
        guard let data = UserDefaults.standard.data(forKey: recentKey),
              let list = try? JSONDecoder().decode([RecentEntry].self, from: data) else {
            return []
        }
        return list.filter { entry in
            var isDir: ObjCBool = false
            return fm.fileExists(atPath: entry.path, isDirectory: &isDir) && isDir.boolValue
        }
    }

    func recordRecent(dirId: String, label: String) {
        guard let url = directories[dirId] else { return }
        var list = recentProjects().filter { $0.path != url.path }
        let cleanLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
        list.insert(RecentEntry(path: url.path, name: url.lastPathComponent, label: cleanLabel.isEmpty ? url.lastPathComponent : cleanLabel), at: 0)
        if list.count > 10 { list = Array(list.prefix(10)) }
        if let data = try? JSONEncoder().encode(list) {
            UserDefaults.standard.set(data, forKey: recentKey)
        }
    }

    func clearRecent() {
        UserDefaults.standard.removeObject(forKey: recentKey)
    }

    // MARK: - Managed App Storage

    func deletePath(dirId: String, relPath: String) throws -> Bool {
        if relPath.isEmpty {
            throw NSError(domain: "StagebookDesktop", code: 7, userInfo: [NSLocalizedDescriptionKey: "Cannot delete root directory"])
        }
        let url = try resolveSafeURL(dirId: dirId, relPath: relPath)
        guard fm.fileExists(atPath: url.path) else {
            return false
        }
        try fm.removeItem(at: url)
        return true
    }

    func defaultStorageURL() -> URL {
        let base: URL
        if let override = defaultStorageOverride {
            base = override
        } else {
            let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support", isDirectory: true)
            base = appSupport.appendingPathComponent("Stagebook/Library", isDirectory: true)
        }
        try? fm.createDirectory(at: base, withIntermediateDirectories: true)
        return base.resolvingSymlinksInPath().standardizedFileURL
    }

    func activeStorageURL() -> URL {
        let defURL = defaultStorageURL()
        let savedPath: String? = defaultStorageOverride != nil
            ? overrideCustomStoragePath
            : UserDefaults.standard.string(forKey: customStorageKey)
        if let customPath = savedPath?.trimmingCharacters(in: .whitespacesAndNewlines), !customPath.isEmpty {
            let candidate = URL(fileURLWithPath: customPath, isDirectory: true)
            try? fm.createDirectory(at: candidate, withIntermediateDirectories: true)
            let canonical = candidate.resolvingSymlinksInPath().standardizedFileURL
            var isDir: ObjCBool = false
            if fm.fileExists(atPath: canonical.path, isDirectory: &isDir), isDir.boolValue {
                return canonical
            }
        }
        return defURL
    }

    func getStorageInfo() -> [String: Any] {
        let defURL = defaultStorageURL()
        let activeURL = activeStorageURL()
        let reg = registerDirectory(activeURL)
        let hasManifest = fm.fileExists(atPath: activeURL.appendingPathComponent("manifest.json").path)
        return [
            "dirId": reg["id"] as? String ?? "",
            "name": reg["name"] as? String ?? activeURL.lastPathComponent,
            "path": activeURL.path,
            "defaultPath": defURL.path,
            "isDefault": activeURL.path == defURL.path,
            "hasManifest": hasManifest
        ] as [String: Any]
    }

    private func dirBytesRecursive(_ dir: URL) -> Int {
        guard let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey], options: []) else {
            return 0
        }
        var total = 0
        for item in items {
            let vals = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey])
            if vals?.isSymbolicLink == true { continue }
            if vals?.isDirectory == true {
                total += dirBytesRecursive(item)
            } else {
                total += vals?.fileSize ?? 0
            }
        }
        return total
    }

    func getStorageStats() -> [String: Any] {
        let info = getStorageInfo()
        let root = activeStorageURL()
        var totalBytes: Int64 = 0
        var jsonBytes: Int64 = 0
        var audioBytes: Int64 = 0
        var audioCount = 0
        var mediaBytes: Int64 = 0
        var mediaCount = 0
        var logicalMediaBytes: Int64 = 0
        var uniqueMediaBytes: Int64 = 0
        var sidecarBytes: Int64 = 0
        var sidecarCount = 0
        var backupBytes: Int64 = 0
        var backupCount = 0
        var otherBytes: Int64 = 0
        var shows: [String: [String: Int64]] = [:]
        var allPaths: [String] = []
        var seenInodes: Set<String> = []
        var seenMediaInodes: Set<String> = []

        let audioExts: Set<String> = ["mp3", "m4a", "wav", "ogg", "aac", "flac"]
        let mediaExts: Set<String> = ["mp4", "webm", "mov", "jpg", "jpeg", "png", "webp"]

        let freeDiskBytes: Int64? = (try? root.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage)
            ?? (try? root.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity.map { Int64($0) })

        let backupsRoot = root.appendingPathComponent("backups", isDirectory: true)
        if let backupItems = try? fm.contentsOfDirectory(at: backupsRoot, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: []) {
            for item in backupItems {
                if item.lastPathComponent.hasPrefix(".") { continue }
                let vals = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                if vals?.isSymbolicLink == true { continue }
                if vals?.isDirectory == true { backupCount += 1 }
            }
        }

        func walk(_ dir: URL, relPrefix: String) {
            guard let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey], options: []) else {
                return
            }
            for item in items {
                let name = item.lastPathComponent
                if name.hasPrefix(".") { continue }
                let vals = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey])
                if vals?.isSymbolicLink == true { continue }
                let rel = relPrefix.isEmpty ? name : "\(relPrefix)/\(name)"
                if vals?.isDirectory == true {
                    walk(item, relPrefix: rel)
                    continue
                }
                let st = stagebookFileStat(item.path)
                let size = st.map { Int64($0.st_size) } ?? Int64(vals?.fileSize ?? 0)
                let inodeKey = st.map { "\($0.st_dev):\($0.st_ino)" } ?? rel
                if !seenInodes.contains(inodeKey) {
                    seenInodes.insert(inodeKey)
                    totalBytes += size
                }
                if rel == "backups" || rel.hasPrefix("backups/") {
                    backupBytes += size
                    continue
                }
                if rel.hasPrefix("shows/") {
                    allPaths.append(rel)
                }
                var showId: String?
                if rel.hasPrefix("shows/") {
                    let parts = rel.split(separator: "/")
                    if parts.count >= 3 {
                        let sid = String(parts[1])
                        showId = sid
                        var entry = shows[sid] ?? ["bytes": 0, "files": 0, "mediaBytes": 0]
                        entry["bytes"] = (entry["bytes"] ?? 0) + size
                        entry["files"] = (entry["files"] ?? 0) + 1
                        shows[sid] = entry
                    }
                }
                let ext = item.pathExtension.lowercased()
                if name.hasSuffix(".stagebook.js") {
                    sidecarBytes += size
                    sidecarCount += 1
                } else if ext == "json" {
                    jsonBytes += size
                } else if audioExts.contains(ext) {
                    audioBytes += size
                    audioCount += 1
                    logicalMediaBytes += size
                    if !seenMediaInodes.contains(inodeKey) {
                        seenMediaInodes.insert(inodeKey)
                        uniqueMediaBytes += size
                    }
                    if let sid = showId {
                        var entry = shows[sid] ?? ["bytes": 0, "files": 0, "mediaBytes": 0]
                        entry["mediaBytes"] = (entry["mediaBytes"] ?? 0) + size
                        shows[sid] = entry
                    }
                } else if mediaExts.contains(ext) {
                    mediaBytes += size
                    mediaCount += 1
                    logicalMediaBytes += size
                    if !seenMediaInodes.contains(inodeKey) {
                        seenMediaInodes.insert(inodeKey)
                        uniqueMediaBytes += size
                    }
                    if let sid = showId {
                        var entry = shows[sid] ?? ["bytes": 0, "files": 0, "mediaBytes": 0]
                        entry["mediaBytes"] = (entry["mediaBytes"] ?? 0) + size
                        shows[sid] = entry
                    }
                } else {
                    otherBytes += size
                }
            }
        }

        walk(root, relPrefix: "")
        let savedByDedup = max(Int64(0), logicalMediaBytes - uniqueMediaBytes)
        var out: [String: Any] = [
            "engine": "native-cas-streaming",
            "path": info["path"] as? String ?? root.path,
            "defaultPath": info["defaultPath"] as? String ?? defaultStorageURL().path,
            "isDefault": info["isDefault"] as? Bool ?? true,
            "totalBytes": totalBytes,
            "jsonBytes": jsonBytes,
            "audioBytes": audioBytes,
            "audioCount": audioCount,
            "mediaBytes": mediaBytes,
            "mediaCount": mediaCount,
            "logicalMediaBytes": logicalMediaBytes,
            "uniqueMediaBytes": uniqueMediaBytes,
            "savedByDedupBytes": savedByDedup,
            "sidecarBytes": sidecarBytes,
            "sidecarCount": sidecarCount,
            "backupBytes": backupBytes,
            "backupCount": backupCount,
            "otherBytes": otherBytes,
            "shows": shows,
            "allPaths": allPaths
        ]
        if let free = freeDiskBytes {
            out["freeDiskBytes"] = free
        }
        return out
    }

    func deduplicateStorage() -> [String: Any] {
        let root = activeStorageURL()
        let showsRoot = root.appendingPathComponent("shows", isDirectory: true)
        let vaultRoot = root.appendingPathComponent(".stagebook-vault/sha256", isDirectory: true)
        let mediaExts: Set<String> = ["mp3", "m4a", "wav", "ogg", "aac", "flac", "mp4", "webm", "mov", "jpg", "jpeg", "png", "webp"]
        var deduplicatedFiles = 0
        var removedSidecars = 0
        var prunedVaultFiles = 0
        var freedBytes: Int64 = 0

        func walkShows(_ dir: URL) {
            guard let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: []) else { return }
            for item in items {
                let name = item.lastPathComponent
                if name.hasPrefix(".") { continue }
                let vals = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                if vals?.isSymbolicLink == true { continue }
                if vals?.isDirectory == true {
                    walkShows(item)
                    continue
                }
                if name.hasSuffix(".stagebook.js") {
                    let sz = stagebookFileStat(item.path).map { Int64($0.st_size) } ?? 0
                    if (try? fm.removeItem(at: item)) != nil {
                        removedSidecars += 1
                        freedBytes += sz
                    }
                    continue
                }
                let ext = item.pathExtension.lowercased()
                guard mediaExts.contains(ext), let st = stagebookFileStat(item.path), (st.st_mode & S_IFMT) == S_IFREG else { continue }
                guard let sha = try? stagebookSHA256File(item) else { continue }
                let vaultURL = vaultURLForHash(rootURL: root, sha256: sha, ext: ext)
                try? fm.createDirectory(at: vaultURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                if !fm.fileExists(atPath: vaultURL.path) {
                    try? stagebookLinkOrCopyAtomic(from: item, to: vaultURL)
                } else if let vst = stagebookFileStat(vaultURL.path), (vst.st_ino != st.st_ino || vst.st_dev != st.st_dev) {
                    if (try? stagebookLinkOrCopyAtomic(from: vaultURL, to: item)) != nil {
                        deduplicatedFiles += 1
                        freedBytes += Int64(st.st_size)
                    }
                }
            }
        }
        walkShows(showsRoot)

        func walkVault(_ dir: URL) {
            guard let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: []) else { return }
            for item in items {
                if item.lastPathComponent.hasPrefix(".") { continue }
                let vals = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                if vals?.isSymbolicLink == true { continue }
                if vals?.isDirectory == true {
                    walkVault(item)
                    continue
                }
                if let st = stagebookFileStat(item.path), st.st_nlink <= 1 {
                    if (try? fm.removeItem(at: item)) != nil {
                        prunedVaultFiles += 1
                        freedBytes += Int64(st.st_size)
                    }
                }
            }
        }
        walkVault(vaultRoot)

        return [
            "deduplicatedFiles": deduplicatedFiles,
            "removedSidecars": removedSidecars,
            "prunedVaultFiles": prunedVaultFiles,
            "freedBytes": freedBytes
        ] as [String: Any]
    }

    func pruneBackups(keepCount: Int) -> [String: Any] {
        let keep = max(0, keepCount)
        let backupsRoot = activeStorageURL().appendingPathComponent("backups", isDirectory: true)
        guard let items = try? fm.contentsOfDirectory(at: backupsRoot, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: []) else {
            return ["removed": 0, "freedBytes": 0] as [String: Any]
        }
        let dirs = items.filter { item in
            if item.lastPathComponent.hasPrefix(".") { return false }
            let vals = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            return vals?.isSymbolicLink != true && vals?.isDirectory == true
        }.sorted { $0.lastPathComponent > $1.lastPathComponent }
        if dirs.count <= keep {
            return ["removed": 0, "freedBytes": 0] as [String: Any]
        }
        let stale = Array(dirs.dropFirst(keep))
        var freedBytes = 0
        for dir in stale {
            freedBytes += dirBytesRecursive(dir)
            try? fm.removeItem(at: dir)
        }
        return ["removed": stale.count, "freedBytes": freedBytes] as [String: Any]
    }

    private func copyDirectoryContents(from srcDir: URL, to dstDir: URL) throws {
        try fm.createDirectory(at: dstDir, withIntermediateDirectories: true)
        let items = try fm.contentsOfDirectory(at: srcDir, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: [])
        for item in items {
            let name = item.lastPathComponent
            if name.hasPrefix(".") { continue }
            let vals = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            if vals?.isSymbolicLink == true { continue }
            let dst = dstDir.appendingPathComponent(name)
            if vals?.isDirectory == true {
                try copyDirectoryContents(from: item, to: dst)
            } else {
                if fm.fileExists(atPath: dst.path) {
                    try fm.removeItem(at: dst)
                }
                try fm.copyItem(at: item, to: dst)
            }
        }
    }

    func setStorageLocation(_ newURL: URL, migrate: Bool = true) throws -> [String: Any] {
        let current = activeStorageURL()
        try fm.createDirectory(at: newURL, withIntermediateDirectories: true)
        let next = newURL.resolvingSymlinksInPath().standardizedFileURL
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: next.path, isDirectory: &isDir), isDir.boolValue else {
            throw NSError(domain: "StagebookDesktop", code: 8, userInfo: [NSLocalizedDescriptionKey: "Target storage location is not a directory"])
        }
        if next.path == current.path {
            return getStorageInfo()
        }
        let curPrefix = current.path.hasSuffix("/") ? current.path : current.path + "/"
        let nextPrefix = next.path.hasSuffix("/") ? next.path : next.path + "/"
        if next.path.hasPrefix(curPrefix) || current.path.hasPrefix(nextPrefix) {
            throw NSError(domain: "StagebookDesktop", code: 9, userInfo: [NSLocalizedDescriptionKey: "Cannot choose a nested storage folder inside or containing the current storage folder"])
        }
        let nextManifest = next.appendingPathComponent("manifest.json").path
        let curManifest = current.appendingPathComponent("manifest.json").path
        if migrate && !fm.fileExists(atPath: nextManifest) && fm.fileExists(atPath: curManifest) {
            try copyDirectoryContents(from: current, to: next)
        }
        if defaultStorageOverride != nil {
            overrideCustomStoragePath = next.path
        } else {
            UserDefaults.standard.set(next.path, forKey: customStorageKey)
        }
        return getStorageInfo()
    }

    func resetStorageLocation() -> [String: Any] {
        if defaultStorageOverride != nil {
            overrideCustomStoragePath = nil
        } else {
            UserDefaults.standard.removeObject(forKey: customStorageKey)
        }
        return getStorageInfo()
    }
}

// MARK: - Custom Offline Scheme Handler (stagebook://app/... & stagebook://asset/<dirId>/<relPath>)

final class StagebookSchemeHandler: NSObject, WKURLSchemeHandler {
    private let resourceRoot: URL
    private let registry: DesktopFileRegistry
    private let ioQueue = DispatchQueue(label: "io.stagebook.scheme-io", qos: .userInitiated, attributes: .concurrent)
    private let lock = NSLock()
    private var cancelledTasks: Set<ObjectIdentifier> = []

    init(resourceRoot: URL, registry: DesktopFileRegistry) {
        self.resourceRoot = resourceRoot.resolvingSymlinksInPath().standardizedFileURL
        self.registry = registry
    }

    private func isCancelled(_ task: WKURLSchemeTask) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelledTasks.contains(ObjectIdentifier(task))
    }

    private func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "mp3": return "audio/mpeg"
        case "m4a": return "audio/mp4"
        case "wav": return "audio/wav"
        case "ogg": return "audio/ogg"
        case "aac": return "audio/aac"
        case "flac": return "audio/flac"
        case "mp4": return "video/mp4"
        case "webm": return "video/webm"
        case "mov": return "video/quicktime"
        default: return "application/octet-stream"
        }
    }

    private func respondNotFound(_ task: WKURLSchemeTask, url: URL) {
        DispatchQueue.main.async {
            if self.isCancelled(task) { return }
            let resp = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain; charset=utf-8"])!
            task.didReceive(resp)
            task.didReceive(Data("Not found".utf8))
            task.didFinish()
        }
    }

    private func parseByteRange(_ header: String, total: Int64) -> (start: Int64, end: Int64, openEnded: Bool)? {
        let trimmed = header.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.lowercased().hasPrefix("bytes=") else { return nil }
        let spec = String(trimmed.dropFirst(6)).split(separator: ",").first.map(String.init) ?? ""
        let parts = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }
        let startStr = String(parts[0]).trimmingCharacters(in: .whitespaces)
        let endStr = String(parts[1]).trimmingCharacters(in: .whitespaces)
        if startStr.isEmpty {
            guard let suffix = Int64(endStr), suffix > 0 else { return nil }
            let start = max(Int64(0), total - suffix)
            return (start, total - 1, false)
        }
        guard let start = Int64(startStr), start >= 0, start < total else { return nil }
        if endStr.isEmpty {
            return (start, total - 1, true)
        }
        guard let reqEnd = Int64(endStr), reqEnd >= start else { return nil }
        return (start, min(reqEnd, total - 1), false)
    }

    private func serveAsset(url: URL, request: URLRequest, task: WKURLSchemeTask) {
        let rawPath = url.path
        let allParts = rawPath.split(separator: "/", omittingEmptySubsequences: true)
        let rawParts: ArraySlice<Substring> = (allParts.first == "__stagebook_asset__") ? allParts.dropFirst() : allParts[...]
        guard rawParts.count >= 2 else {
            respondNotFound(task, url: url)
            return
        }
        let dirIdRaw = rawParts[rawParts.startIndex]
        let dirId = String(dirIdRaw).removingPercentEncoding ?? String(dirIdRaw)
        let relSegments = rawParts.dropFirst().map { String($0).removingPercentEncoding ?? String($0) }
        let relPath = relSegments.joined(separator: "/")

        ioQueue.async { [weak self] in
            guard let self = self else { return }
            if self.isCancelled(task) { return }
            guard let fileURL = try? self.registry.resolveSafeURL(dirId: dirId, relPath: relPath),
                  let st = stagebookFileStat(fileURL.path),
                  (st.st_mode & S_IFMT) == S_IFREG else {
                self.respondNotFound(task, url: url)
                return
            }
            let total = Int64(st.st_size)
            let mime = self.mimeType(for: fileURL.pathExtension)
            let rangeHeader = request.value(forHTTPHeaderField: "Range")
            var statusCode = 200
            var start: Int64 = 0
            var end: Int64 = max(Int64(0), total - 1)
            var headers: [String: String] = [
                "Content-Type": mime,
                "Accept-Ranges": "bytes",
                "Cache-Control": mime.hasPrefix("video/") || mime.hasPrefix("audio/") ? "private, max-age=3600" : "no-cache"
            ]

            if let rangeHeader = rangeHeader, total > 0 {
                if let parsed = self.parseByteRange(rangeHeader, total: total) {
                    statusCode = 206
                    start = parsed.start
                    // Cap open-ended video Range windows to 4 MiB so AVFoundation buffers on-demand without flooding the main thread
                    if parsed.openEnded && mime.hasPrefix("video/") {
                        end = min(parsed.end, start + 4 * 1024 * 1024 - 1)
                    } else {
                        end = parsed.end
                    }
                    headers["Content-Range"] = "bytes \(start)-\(end)/\(total)"
                    headers["Content-Length"] = String(end - start + 1)
                } else {
                    DispatchQueue.main.async {
                        if self.isCancelled(task) { return }
                        let resp = HTTPURLResponse(url: url, statusCode: 416, httpVersion: "HTTP/1.1", headerFields: ["Content-Range": "bytes */\(total)"])!
                        task.didReceive(resp)
                        task.didFinish()
                    }
                    return
                }
            } else {
                headers["Content-Length"] = String(total)
            }

            let response = HTTPURLResponse(url: url, statusCode: statusCode, httpVersion: "HTTP/1.1", headerFields: headers)!
            let sendHeaderSem = DispatchSemaphore(value: 0)
            var aborted = false
            DispatchQueue.main.async {
                if self.isCancelled(task) {
                    aborted = true
                } else {
                    task.didReceive(response)
                }
                sendHeaderSem.signal()
            }
            sendHeaderSem.wait()
            if aborted { return }

            if total == 0 {
                DispatchQueue.main.async {
                    if !self.isCancelled(task) { task.didFinish() }
                }
                return
            }

            guard let fh = try? FileHandle(forReadingFrom: fileURL) else {
                DispatchQueue.main.async {
                    if !self.isCancelled(task) {
                        task.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotOpenFile))
                    }
                }
                return
            }
            defer { try? fh.close() }
            do {
                try fh.seek(toOffset: UInt64(start))
                var remaining = end - start + 1
                let chunkSize = mime.hasPrefix("video/") ? 1024 * 1024 : 512 * 1024
                while remaining > 0 {
                    if self.isCancelled(task) { return }
                    let toRead = Int(min(Int64(chunkSize), remaining))
                    guard let chunk = try fh.read(upToCount: toRead), !chunk.isEmpty else { break }
                    remaining -= Int64(chunk.count)
                    let chunkSem = DispatchSemaphore(value: 0)
                    DispatchQueue.main.async {
                        if self.isCancelled(task) {
                            aborted = true
                        } else {
                            task.didReceive(chunk)
                        }
                        chunkSem.signal()
                    }
                    chunkSem.wait()
                    if aborted { return }
                }
                DispatchQueue.main.async {
                    if !self.isCancelled(task) { task.didFinish() }
                }
            } catch {
                DispatchQueue.main.async {
                    if !self.isCancelled(task) { task.didFailWithError(error) }
                }
            }
        }
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorBadURL))
            return
        }
        if url.host == "asset" || url.path.hasPrefix("/__stagebook_asset__/") {
            serveAsset(url: url, request: urlSchemeTask.request, task: urlSchemeTask)
            return
        }
        var rel = url.path
        if rel.isEmpty || rel == "/" { rel = "/Stagebook.html" }
        while rel.hasPrefix("/") { rel.removeFirst() }
        let fileURL = resourceRoot.appendingPathComponent(rel).standardizedFileURL
        let rootPrefix = resourceRoot.path.hasSuffix("/") ? resourceRoot.path : resourceRoot.path + "/"
        guard fileURL.path.hasPrefix(rootPrefix), let data = try? Data(contentsOf: fileURL) else {
            let notFound = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain; charset=utf-8"])!
            urlSchemeTask.didReceive(notFound)
            urlSchemeTask.didReceive(Data("Not found".utf8))
            urlSchemeTask.didFinish()
            return
        }
        let mime = mimeType(for: fileURL.pathExtension)
        let response = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": mime,
                "Content-Length": String(data.count),
                "Cache-Control": "no-cache"
            ]
        )!
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        let id = ObjectIdentifier(urlSchemeTask)
        lock.lock()
        cancelledTasks.insert(id)
        lock.unlock()
    }
}

// MARK: - Native LAN Rehearsal Room Server (Network.framework HTTP + Range + SSE)

final class MacLanRoomServer {
    private struct SSEClient {
        let id: String
        var name: String
        var role: String
        let connectedAt: Int64
        let connection: NWConnection
    }

    private let registry: DesktopFileRegistry
    private let resourceRoot: URL
    private let appVersion: String
    private let queue = DispatchQueue(label: "io.stagebook.lanroom")

    private var listener: NWListener?
    private var running = false
    private var port: UInt16 = 0
    private var token = ""
    private var rev = 1
    private var libraryJson = "{}"
    private var showTitle = ""
    private var songTitle = ""
    private var showId = ""
    private var songId = ""
    private var activeDirId: String?
    private var followEnabled = true
    private var playbackState: [String: Any] = [
        "rev": 1, "showId": "", "songId": "", "time": 0.0,
        "playing": false, "rate": 1.0, "mode": "edit", "followEnabled": true, "sentAt": 0
    ]
    private var stagedAssets: [String: Data] = [:]
    private var stagedTotalBytes = 0
    private let maxStagedBytes = 150 * 1024 * 1024
    private var sseClients: [String: SSEClient] = [:]
    private var pingTimer: DispatchSourceTimer?

    var onStatusChange: (([String: Any]) -> Void)?

    private static let allowedMediaMimes: [String: String] = [
        "mp3": "audio/mpeg", "m4a": "audio/mp4", "wav": "audio/wav",
        "ogg": "audio/ogg", "aac": "audio/aac", "flac": "audio/flac",
        "mp4": "video/mp4", "webm": "video/webm", "mov": "video/quicktime",
        "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"
    ]

    init(registry: DesktopFileRegistry, resourceRoot: URL, appVersion: String) {
        self.registry = registry
        self.resourceRoot = resourceRoot.resolvingSymlinksInPath().standardizedFileURL
        self.appVersion = appVersion
    }

    private func constantTimeEquals(_ a: String, _ b: String) -> Bool {
        let ab = Array(a.utf8)
        let bb = Array(b.utf8)
        guard ab.count == bb.count, !ab.isEmpty else { return false }
        var diff: UInt8 = 0
        for i in 0..<ab.count { diff |= ab[i] ^ bb[i] }
        return diff == 0
    }

    private func enumerateLanIPs() -> [(name: String, address: String)] {
        var result: [(name: String, address: String)] = []
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else {
            return [("loopback", "127.0.0.1")]
        }
        defer { freeifaddrs(ifaddr) }
        var ptr: UnsafeMutablePointer<ifaddrs>? = first
        while let current = ptr {
            let flags = Int32(current.pointee.ifa_flags)
            let isUp = (flags & IFF_UP) != 0
            let isLoopback = (flags & IFF_LOOPBACK) != 0
            if isUp && !isLoopback, let addr = current.pointee.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) {
                var hostBuf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &hostBuf, socklen_t(hostBuf.count), nil, 0, NI_NUMERICHOST) == 0 {
                    let ip = String(cString: hostBuf)
                    let name = String(cString: current.pointee.ifa_name)
                    if !ip.hasPrefix("169.254.") {
                        result.append((name: name, address: ip))
                    }
                }
            }
            ptr = current.pointee.ifa_next
        }
        result.sort { lhs, rhs in
            let lPri = lhs.name == "en0" ? 0 : (lhs.name.hasPrefix("en") ? 1 : 2)
            let rPri = rhs.name == "en0" ? 0 : (rhs.name.hasPrefix("en") ? 1 : 2)
            if lPri != rPri { return lPri < rPri }
            return lhs.name < rhs.name
        }
        if result.isEmpty {
            result.append((name: "loopback", address: "127.0.0.1"))
        }
        return result
    }

    private func publicClientsLocked() -> [[String: Any]] {
        sseClients.values.sorted { $0.connectedAt < $1.connectedAt }.map { c in
            ["id": c.id, "name": c.name, "role": c.role, "connectedAt": c.connectedAt] as [String: Any]
        }
    }

    private func statusLocked() -> [String: Any] {
        let ips = enumerateLanIPs()
        let interfaces: [[String: Any]] = running ? ips.map { item in
            let url = "http://\(item.address):\(port)/?room=\(token)"
            return ["name": item.name, "address": item.address, "url": url] as [String: Any]
        } : []
        let urls = interfaces.compactMap { $0["url"] as? String }
        return [
            "running": running,
            "port": Int(port),
            "token": running ? token : "",
            "rev": rev,
            "interfaces": interfaces,
            "urls": urls,
            "primaryUrl": urls.first ?? "",
            "followEnabled": followEnabled,
            "showTitle": showTitle,
            "songTitle": songTitle,
            "showId": showId,
            "songId": songId,
            "clients": publicClientsLocked()
        ] as [String: Any]
    }

    func getStatus(completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            let st = self.statusLocked()
            DispatchQueue.main.async { completion(st) }
        }
    }

    private func notifyStatusLocked() {
        let st = statusLocked()
        if let cb = onStatusChange {
            DispatchQueue.main.async { cb(st) }
        }
    }

    func startRoom(payload: [String: Any], completion: @escaping ([String: Any]?, String?) -> Void) {
        queue.async {
            self.applyRoomPayloadLocked(payload, incrementRev: false)
            if self.running {
                let st = self.statusLocked()
                self.notifyStatusLocked()
                DispatchQueue.main.async { completion(st, nil) }
                return
            }
            self.token = String(Int.random(in: 1000...9999))
            self.rev = 1
            let requestedPort: UInt16
            if let num = payload["port"] as? NSNumber {
                requestedPort = UInt16(max(0, min(65535, num.intValue)))
            } else {
                requestedPort = 47821
            }
            self.startListenerLocked(preferredPort: requestedPort, allowFallback: requestedPort != 0, completion: completion)
        }
    }

    private func applyRoomPayloadLocked(_ payload: [String: Any], incrementRev: Bool) {
        if let libStr = payload["libraryJson"] as? String, !libStr.isEmpty {
            libraryJson = libStr
        }
        if let v = payload["showTitle"] as? String { showTitle = v }
        if let v = payload["songTitle"] as? String { songTitle = v }
        if let v = payload["showId"] as? String { showId = v }
        if let v = payload["songId"] as? String { songId = v }
        if let v = payload["activeDirId"] as? String, !v.isEmpty { activeDirId = v }
        if let v = payload["followEnabled"] as? Bool { followEnabled = v }
        if incrementRev { rev += 1 }
        playbackState["rev"] = rev
        playbackState["showId"] = showId
        playbackState["songId"] = songId
        playbackState["followEnabled"] = followEnabled
        playbackState["sentAt"] = Int64(Date().timeIntervalSince1970 * 1000)
    }

    private func startListenerLocked(preferredPort: UInt16, allowFallback: Bool, completion: @escaping ([String: Any]?, String?) -> Void) {
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        let nwPort: NWEndpoint.Port? = preferredPort > 0 ? NWEndpoint.Port(rawValue: preferredPort) : nil
        let newListener: NWListener
        do {
            if let p = nwPort {
                newListener = try NWListener(using: params, on: p)
            } else {
                newListener = try NWListener(using: params)
            }
        } catch {
            if allowFallback {
                startListenerLocked(preferredPort: 0, allowFallback: false, completion: completion)
            } else {
                DispatchQueue.main.async { completion(nil, error.localizedDescription) }
            }
            return
        }

        var settled = false
        newListener.stateUpdateHandler = { [weak self] state in
            guard let self = self else { return }
            switch state {
            case .ready:
                guard !settled else { return }
                settled = true
                self.listener = newListener
                self.running = true
                self.port = newListener.port?.rawValue ?? preferredPort
                self.startPingTimerLocked()
                let st = self.statusLocked()
                self.notifyStatusLocked()
                DispatchQueue.main.async { completion(st, nil) }
            case .failed(let err):
                newListener.cancel()
                if !settled {
                    settled = true
                    if allowFallback {
                        self.startListenerLocked(preferredPort: 0, allowFallback: false, completion: completion)
                    } else {
                        DispatchQueue.main.async { completion(nil, err.localizedDescription) }
                    }
                }
            default:
                break
            }
        }
        newListener.newConnectionHandler = { [weak self] conn in
            self?.handleConnectionLocked(conn)
        }
        newListener.start(queue: queue)
    }

    private func startPingTimerLocked() {
        pingTimer?.cancel()
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 15, repeating: 15)
        timer.setEventHandler { [weak self] in
            self?.sendRawToAllSSELocked(": ping\n\n")
        }
        timer.resume()
        pingTimer = timer
    }

    func stopRoom(completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            self.stopRoomLocked()
            let st = self.statusLocked()
            DispatchQueue.main.async { completion(st) }
        }
    }

    func stopRoomSync() {
        queue.sync {
            self.stopRoomLocked()
        }
    }

    private func stopRoomLocked() {
        pingTimer?.cancel()
        pingTimer = nil
        broadcastSSELocked(event: "closed", payload: ["reason": "host-stopped"])
        for (_, client) in sseClients {
            client.connection.cancel()
        }
        sseClients.removeAll()
        listener?.cancel()
        listener = nil
        running = false
        port = 0
        stagedAssets.removeAll()
        stagedTotalBytes = 0
        notifyStatusLocked()
    }

    func updateLibrary(payload: [String: Any], completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            self.applyRoomPayloadLocked(payload, incrementRev: true)
            let summary = payload["summary"] as? String ?? ""
            let eventPayload: [String: Any] = [
                "rev": self.rev,
                "updatedAt": Int64(Date().timeIntervalSince1970 * 1000),
                "showTitle": self.showTitle,
                "songTitle": self.songTitle,
                "summary": summary
            ]
            self.broadcastSSELocked(event: "library", payload: eventPayload)
            let st = self.statusLocked()
            self.notifyStatusLocked()
            DispatchQueue.main.async { completion(st) }
        }
    }

    func stageAsset(relPath: String, base64: String, completion: @escaping ([String: Any]?, String?) -> Void) {
        queue.async {
            guard self.isSafeMediaRelPath(relPath) else {
                DispatchQueue.main.async { completion(nil, "Invalid media path") }
                return
            }
            guard let data = Data(base64Encoded: base64) else {
                DispatchQueue.main.async { completion(nil, "Invalid base64 payload") }
                return
            }
            let existing = self.stagedAssets[relPath]?.count ?? 0
            if self.stagedTotalBytes - existing + data.count > self.maxStagedBytes {
                DispatchQueue.main.async { completion(nil, "Staged media memory limit exceeded") }
                return
            }
            self.stagedTotalBytes = self.stagedTotalBytes - existing + data.count
            self.stagedAssets[relPath] = data
            DispatchQueue.main.async { completion(["ok": true, "bytes": data.count] as [String: Any], nil) }
        }
    }

    func broadcastState(payload: [String: Any], completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            if let v = payload["showId"] as? String { self.playbackState["showId"] = v; self.showId = v }
            if let v = payload["songId"] as? String { self.playbackState["songId"] = v; self.songId = v }
            if let v = payload["time"] as? NSNumber { self.playbackState["time"] = v.doubleValue }
            if let v = payload["playing"] as? Bool { self.playbackState["playing"] = v }
            if let v = payload["rate"] as? NSNumber { self.playbackState["rate"] = v.doubleValue }
            if let v = payload["mode"] as? String { self.playbackState["mode"] = v }
            if let v = payload["followEnabled"] as? Bool {
                self.followEnabled = v
                self.playbackState["followEnabled"] = v
            }
            self.playbackState["rev"] = self.rev
            self.playbackState["sentAt"] = Int64(Date().timeIntervalSince1970 * 1000)
            self.broadcastSSELocked(event: "state", payload: self.playbackState)
            let snap = self.playbackState
            DispatchQueue.main.async { completion(snap) }
        }
    }

    private func isSafeMediaRelPath(_ relPath: String) -> Bool {
        if !relPath.hasPrefix("shows/") || relPath.contains("\\") || relPath.contains("\0") { return false }
        let parts = relPath.split(separator: "/", omittingEmptySubsequences: false)
        for p in parts {
            if p.isEmpty || p == "." || p == ".." { return false }
        }
        let ext = URL(fileURLWithPath: relPath).pathExtension.lowercased()
        return Self.allowedMediaMimes[ext] != nil
    }

    private func handleConnectionLocked(_ conn: NWConnection) {
        conn.start(queue: queue)
        receiveHTTPRequestLocked(conn, buffer: Data())
    }

    private func receiveHTTPRequestLocked(_ conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] content, _, isComplete, error in
            guard let self = self else { return }
            if error != nil {
                conn.cancel()
                return
            }
            var nextBuf = buffer
            if let chunk = content { nextBuf.append(chunk) }
            if nextBuf.count > 65536 {
                self.sendHTTPResponseLocked(conn, status: "413 Payload Too Large", contentType: "application/json; charset=utf-8", body: Data("{\"ok\":false,\"error\":\"Request too large\"}".utf8))
                return
            }
            let sep = Data("\r\n\r\n".utf8)
            if let headerRange = nextBuf.range(of: sep) {
                let headerData = nextBuf.subdata(in: 0..<headerRange.lowerBound)
                let bodyStart = headerRange.upperBound
                let headerText = String(data: headerData, encoding: .utf8) ?? ""
                let lines = headerText.components(separatedBy: "\r\n")
                var contentLength = 0
                for line in lines.dropFirst() {
                    if let idx = line.firstIndex(of: ":") {
                        let k = line[..<idx].trimmingCharacters(in: .whitespaces).lowercased()
                        if k == "content-length" {
                            contentLength = Int(line[line.index(after: idx)...].trimmingCharacters(in: .whitespaces)) ?? 0
                        }
                    }
                }
                if nextBuf.count - bodyStart >= contentLength || isComplete {
                    let bodyData = nextBuf.subdata(in: bodyStart..<min(nextBuf.count, bodyStart + contentLength))
                    self.routeHTTPRequestLocked(conn, headerLines: lines, body: bodyData)
                    return
                }
            }
            if isComplete {
                conn.cancel()
            } else {
                self.receiveHTTPRequestLocked(conn, buffer: nextBuf)
            }
        }
    }

    private func routeHTTPRequestLocked(_ conn: NWConnection, headerLines: [String], body: Data) {
        guard let reqLine = headerLines.first else { conn.cancel(); return }
        let parts = reqLine.split(separator: " ", maxSplits: 2)
        guard parts.count >= 2 else { conn.cancel(); return }
        let method = String(parts[0]).uppercased()
        let rawTarget = String(parts[1])

        var headers: [String: String] = [:]
        for line in headerLines.dropFirst() {
            if let idx = line.firstIndex(of: ":") {
                let k = line[..<idx].trimmingCharacters(in: .whitespaces).lowercased()
                let v = line[line.index(after: idx)...].trimmingCharacters(in: .whitespaces)
                headers[k] = v
            }
        }

        if method == "OPTIONS" {
            sendHTTPResponseLocked(conn, status: "204 No Content", contentType: "text/plain", body: Data())
            return
        }

        let comps = URLComponents(string: "http://localhost" + rawTarget)
        let path = comps?.path ?? "/"
        var query: [String: String] = [:]
        for item in comps?.queryItems ?? [] {
            query[item.name] = item.value ?? ""
        }

        // Public HTML entry
        if (method == "GET" || method == "HEAD") && (path == "/" || path == "/Stagebook.html") {
            let htmlURL = resourceRoot.appendingPathComponent("Stagebook.html")
            if let data = try? Data(contentsOf: htmlURL) {
                sendHTTPResponseLocked(conn, status: "200 OK", contentType: "text/html; charset=utf-8", body: method == "HEAD" ? Data() : data, extraHeaders: ["Content-Length": "\(data.count)"])
            } else {
                sendJSONLocked(conn, status: "404 Not Found", object: ["ok": false, "error": "Stagebook.html not found"])
            }
            return
        }

        // Authenticated /api/* routes
        let suppliedToken = headers["x-stagebook-token"] ?? query["token"] ?? ""
        guard constantTimeEquals(suppliedToken, token) else {
            sendJSONLocked(conn, status: "401 Unauthorized", object: ["ok": false, "error": "Invalid room code"])
            return
        }

        if method == "GET" && path == "/api/info" {
            let info: [String: Any] = [
                "ok": true,
                "version": appVersion,
                "platform": "macos-native",
                "rev": rev,
                "showTitle": showTitle,
                "songTitle": songTitle,
                "showId": showId,
                "songId": songId,
                "followEnabled": followEnabled,
                "state": playbackState,
                "clients": publicClientsLocked()
            ]
            sendJSONLocked(conn, status: "200 OK", object: info)
            return
        }

        if method == "GET" && path == "/api/library" {
            let data = Data(libraryJson.utf8)
            sendHTTPResponseLocked(conn, status: "200 OK", contentType: "application/json; charset=utf-8", body: data, extraHeaders: ["X-Stagebook-Rev": "\(rev)"])
            return
        }

        if (method == "GET" || method == "HEAD") && path.hasPrefix("/api/asset/") {
            let encodedRel = String(path.dropFirst("/api/asset/".count))
            let relPath = encodedRel.removingPercentEncoding ?? encodedRel
            serveMediaAssetLocked(conn, method: method, relPath: relPath, rangeHeader: headers["range"])
            return
        }

        if method == "GET" && path == "/api/events" {
            let cid = (query["clientId"]?.isEmpty == false) ? String(query["clientId"]!.prefix(64)) : UUID().uuidString.lowercased()
            let rawName = (query["name"] ?? "Member").trimmingCharacters(in: .whitespacesAndNewlines)
            let name = rawName.isEmpty ? "Member" : String(rawName.prefix(60))
            let role = String((query["role"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
            openSSEStreamLocked(conn, clientId: cid, name: name, role: role)
            return
        }

        if method == "POST" && path == "/api/client-meta" {
            if let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
               let cid = json["clientId"] as? String,
               var existing = sseClients[cid] {
                if let n = json["name"] as? String {
                    let trimmed = n.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty { existing.name = String(trimmed.prefix(60)) }
                }
                if let r = json["role"] as? String {
                    existing.role = String(r.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
                }
                sseClients[cid] = existing
                broadcastClientsLocked()
            }
            sendJSONLocked(conn, status: "200 OK", object: ["ok": true])
            return
        }

        sendJSONLocked(conn, status: "404 Not Found", object: ["ok": false, "error": "Not found"])
    }

    private func serveMediaAssetLocked(_ conn: NWConnection, method: String, relPath: String, rangeHeader: String?) {
        guard isSafeMediaRelPath(relPath) else {
            sendJSONLocked(conn, status: "400 Bad Request", object: ["ok": false, "error": "Invalid asset path"])
            return
        }
        let ext = URL(fileURLWithPath: relPath).pathExtension.lowercased()
        let mime = Self.allowedMediaMimes[ext] ?? "application/octet-stream"

        let fileData: Data?
        if let staged = stagedAssets[relPath] {
            fileData = staged
        } else {
            let dirId = activeDirId ?? (registry.getStorageInfo()["dirId"] as? String)
            if let did = dirId {
                var resolved: Data?
                for candidateRel in [relPath, "演出资料/" + relPath] {
                    if let url = try? registry.resolveSafeURL(dirId: did, relPath: candidateRel) {
                        let vals = try? url.resourceValues(forKeys: [.isSymbolicLinkKey, .isRegularFileKey])
                        if vals?.isSymbolicLink != true && vals?.isRegularFile == true,
                           let d = try? Data(contentsOf: url, options: .mappedIfSafe) {
                            resolved = d
                            break
                        }
                    }
                }
                fileData = resolved
            } else {
                fileData = nil
            }
        }

        guard let data = fileData else {
            sendJSONLocked(conn, status: "404 Not Found", object: ["ok": false, "error": "Asset not found"])
            return
        }

        let total = data.count
        var extra: [String: String] = [
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=60"
        ]

        if let rh = rangeHeader, rh.lowercased().hasPrefix("bytes="), total > 0 {
            let spec = rh.dropFirst(6).split(separator: ",", maxSplits: 1).first.map(String.init) ?? ""
            let bounds = spec.split(separator: "-", omittingEmptySubsequences: false)
            if bounds.count == 2 {
                var start: Int?
                var end: Int?
                if bounds[0].isEmpty, let suffix = Int(bounds[1]), suffix > 0 {
                    start = max(0, total - suffix)
                    end = total - 1
                } else if let s = Int(bounds[0]) {
                    start = s
                    end = bounds[1].isEmpty ? (total - 1) : Int(bounds[1])
                }
                if let s = start, let e = end, s >= 0 && s < total && e >= s {
                    let clampedEnd = min(e, total - 1)
                    let slice = data.subdata(in: s..<(clampedEnd + 1))
                    extra["Content-Range"] = "bytes \(s)-\(clampedEnd)/\(total)"
                    extra["Content-Length"] = "\(slice.count)"
                    sendHTTPResponseLocked(conn, status: "206 Partial Content", contentType: mime, body: method == "HEAD" ? Data() : slice, extraHeaders: extra)
                    return
                }
            }
            extra["Content-Range"] = "bytes */\(total)"
            sendHTTPResponseLocked(conn, status: "416 Range Not Satisfiable", contentType: "text/plain", body: Data(), extraHeaders: extra)
            return
        }

        extra["Content-Length"] = "\(total)"
        sendHTTPResponseLocked(conn, status: "200 OK", contentType: mime, body: method == "HEAD" ? Data() : data, extraHeaders: extra)
    }

    private func openSSEStreamLocked(_ conn: NWConnection, clientId: String, name: String, role: String) {
        if let prev = sseClients[clientId] {
            prev.connection.cancel()
        }
        let header =
            "HTTP/1.1 200 OK\r\n" +
            "Content-Type: text/event-stream; charset=utf-8\r\n" +
            "Cache-Control: no-cache\r\n" +
            "Connection: keep-alive\r\n" +
            "Access-Control-Allow-Origin: *\r\n\r\n"
        let client = SSEClient(id: clientId, name: name, role: role, connectedAt: Int64(Date().timeIntervalSince1970 * 1000), connection: conn)
        sseClients[clientId] = client

        conn.stateUpdateHandler = { [weak self] st in
            guard let self = self else { return }
            switch st {
            case .cancelled, .failed:
                if self.sseClients[clientId]?.connection === conn {
                    self.sseClients.removeValue(forKey: clientId)
                    self.broadcastClientsLocked()
                }
            default:
                break
            }
        }
        // Keep reading to detect remote FIN cleanly
        watchSSECloseLocked(conn, clientId: clientId)

        conn.send(content: Data(header.utf8), completion: .contentProcessed { [weak self] err in
            guard let self = self else { return }
            if err != nil {
                self.sseClients.removeValue(forKey: clientId)
                conn.cancel()
                self.broadcastClientsLocked()
                return
            }
            if let stateFrame = self.formatSSE(event: "state", payload: self.playbackState) {
                conn.send(content: Data(stateFrame.utf8), completion: .idempotent)
            }
            self.broadcastClientsLocked()
        })
    }

    private func watchSSECloseLocked(_ conn: NWConnection, clientId: String) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 256) { [weak self] _, _, isComplete, error in
            guard let self = self else { return }
            if isComplete || error != nil {
                if self.sseClients[clientId]?.connection === conn {
                    self.sseClients.removeValue(forKey: clientId)
                    self.broadcastClientsLocked()
                }
                conn.cancel()
            } else {
                self.watchSSECloseLocked(conn, clientId: clientId)
            }
        }
    }

    private func broadcastClientsLocked() {
        let list = publicClientsLocked()
        broadcastSSELocked(event: "clients", payload: ["count": list.count, "list": list])
        notifyStatusLocked()
    }

    private func formatSSE(event: String, payload: [String: Any]) -> String? {
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return nil }
        return "event: \(event)\ndata: \(json)\n\n"
    }

    private func broadcastSSELocked(event: String, payload: [String: Any]) {
        guard let frame = formatSSE(event: event, payload: payload) else { return }
        sendRawToAllSSELocked(frame)
    }

    private func sendRawToAllSSELocked(_ text: String) {
        let data = Data(text.utf8)
        for (cid, client) in sseClients {
            client.connection.send(content: data, completion: .contentProcessed { [weak self] err in
                guard let self = self, err != nil else { return }
                if self.sseClients[cid]?.connection === client.connection {
                    self.sseClients.removeValue(forKey: cid)
                    client.connection.cancel()
                    self.broadcastClientsLocked()
                }
            })
        }
    }

    private func sendJSONLocked(_ conn: NWConnection, status: String, object: [String: Any]) {
        let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{}".utf8)
        sendHTTPResponseLocked(conn, status: status, contentType: "application/json; charset=utf-8", body: data)
    }

    private func sendHTTPResponseLocked(_ conn: NWConnection, status: String, contentType: String, body: Data, extraHeaders: [String: String] = [:]) {
        var hdrs = extraHeaders
        if hdrs["Cache-Control"] == nil { hdrs["Cache-Control"] = "no-store" }
        if hdrs["Content-Length"] == nil { hdrs["Content-Length"] = "\(body.count)" }
        hdrs["Access-Control-Allow-Origin"] = "*"
        hdrs["Access-Control-Allow-Headers"] = "Content-Type, X-Stagebook-Token"
        hdrs["Access-Control-Allow-Methods"] = "GET, POST, HEAD, OPTIONS"
        hdrs["Connection"] = "close"

        var head = "HTTP/1.1 \(status)\r\nContent-Type: \(contentType)\r\n"
        for (k, v) in hdrs {
            head += "\(k): \(v)\r\n"
        }
        head += "\r\n"
        var full = Data(head.utf8)
        full.append(body)
        conn.send(content: full, completion: .contentProcessed { _ in
            conn.cancel()
        })
    }
}

// MARK: - Native Git / GitHub Sync Helper

final class MacGitSyncService {
    private let fm = FileManager.default
    private let queue = DispatchQueue(label: "io.stagebook.gitsync")

    private func runGit(_ args: [String], in dir: URL) -> (code: Int32, stdout: String, stderr: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        proc.arguments = ["git"] + args
        proc.currentDirectoryURL = dir
        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = errPipe
        do {
            try proc.run()
        } catch {
            return (-1, "", error.localizedDescription)
        }
        let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
        let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
        proc.waitUntilExit()
        return (
            proc.terminationStatus,
            String(data: outData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
            String(data: errData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        )
    }

    private func statusSync(in dir: URL) -> [String: Any] {
        let ver = runGit(["--version"], in: dir)
        if ver.code != 0 {
            return ["gitAvailable": false, "isRepo": false, "path": dir.path, "error": "Git is not installed"] as [String: Any]
        }
        let top = runGit(["rev-parse", "--show-toplevel"], in: dir)
        let canonicalDir = dir.resolvingSymlinksInPath().standardizedFileURL.path
        let topPath = top.code == 0 ? URL(fileURLWithPath: top.stdout).resolvingSymlinksInPath().standardizedFileURL.path : ""
        guard top.code == 0 && topPath == canonicalDir else {
            return ["gitAvailable": true, "isRepo": false, "path": canonicalDir] as [String: Any]
        }
        let branchRes = runGit(["rev-parse", "--abbrev-ref", "HEAD"], in: dir)
        let branch = (branchRes.code == 0 && !branchRes.stdout.isEmpty && branchRes.stdout != "HEAD") ? branchRes.stdout : "main"
        let remoteRes = runGit(["remote", "get-url", "origin"], in: dir)
        let remoteUrl = remoteRes.code == 0 ? remoteRes.stdout : ""
        let porcelain = runGit(["status", "--porcelain"], in: dir)
        let dirtyCount = porcelain.stdout.isEmpty ? 0 : porcelain.stdout.split(separator: "\n").count
        var ahead = 0
        var behind = 0
        let ab = runGit(["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], in: dir)
        if ab.code == 0 {
            let cols = ab.stdout.split(whereSeparator: { $0 == "\t" || $0 == " " })
            if cols.count == 2 {
                ahead = Int(cols[0]) ?? 0
                behind = Int(cols[1]) ?? 0
            }
        }
        var lastCommit: [String: String]?
        let logRes = runGit(["log", "-1", "--format=%h%n%s%n%cI"], in: dir)
        if logRes.code == 0 && !logRes.stdout.isEmpty {
            let lines = logRes.stdout.components(separatedBy: "\n")
            if lines.count >= 3 {
                lastCommit = ["hash": lines[0], "subject": lines[1], "date": lines[2]]
            }
        }
        var out: [String: Any] = [
            "gitAvailable": true,
            "isRepo": true,
            "path": canonicalDir,
            "branch": branch,
            "remoteUrl": remoteUrl,
            "dirtyCount": dirtyCount,
            "ahead": ahead,
            "behind": behind
        ]
        if let lc = lastCommit { out["lastCommit"] = lc }
        return out
    }

    func getStatus(dir: URL, completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            let res = self.statusSync(in: dir)
            DispatchQueue.main.async { completion(res) }
        }
    }

    func initRepo(dir: URL, remoteUrl: String, branch: String, completion: @escaping ([String: Any]?, String?) -> Void) {
        queue.async {
            let cleanBranch = branch.trimmingCharacters(in: .whitespacesAndNewlines)
            let finalBranch = cleanBranch.isEmpty ? "main" : cleanBranch
            let branchPattern = "^[A-Za-z0-9._/-]+$"
            if finalBranch.hasPrefix("-") || finalBranch.range(of: branchPattern, options: .regularExpression) == nil {
                DispatchQueue.main.async { completion(nil, "Invalid branch name") }
                return
            }
            let cleanRemote = remoteUrl.trimmingCharacters(in: .whitespacesAndNewlines)
            if cleanRemote.hasPrefix("-") || cleanRemote.contains("\n") || cleanRemote.contains("\r") || cleanRemote.contains("\0") {
                DispatchQueue.main.async { completion(nil, "Invalid remote repository URL") }
                return
            }

            let giURL = dir.appendingPathComponent(".gitignore")
            let required = ["backups/", ".DS_Store", ".stagebook-tmp-*", "Thumbs.db"]
            var existing = (try? String(contentsOf: giURL, encoding: .utf8)) ?? ""
            var changed = false
            for entry in required where !existing.contains(entry) {
                if !existing.isEmpty && !existing.hasSuffix("\n") { existing += "\n" }
                existing += entry + "\n"
                changed = true
            }
            if changed || !self.fm.fileExists(atPath: giURL.path) {
                try? existing.write(to: giURL, atomically: true, encoding: .utf8)
            }

            let currentStatus = self.statusSync(in: dir)
            if (currentStatus["isRepo"] as? Bool) != true {
                let initRes = self.runGit(["init", "-b", finalBranch], in: dir)
                if initRes.code != 0 {
                    _ = self.runGit(["init"], in: dir)
                    _ = self.runGit(["checkout", "-B", finalBranch], in: dir)
                }
            }

            if !cleanRemote.isEmpty {
                let hasOrigin = self.runGit(["remote", "get-url", "origin"], in: dir).code == 0
                let remRes = self.runGit(hasOrigin ? ["remote", "set-url", "origin", cleanRemote] : ["remote", "add", "origin", cleanRemote], in: dir)
                if remRes.code != 0 {
                    DispatchQueue.main.async { completion(nil, remRes.stderr.isEmpty ? "Failed to configure remote" : remRes.stderr) }
                    return
                }
            }

            let st = self.statusSync(in: dir)
            DispatchQueue.main.async { completion(st, nil) }
        }
    }

    func pull(dir: URL, completion: @escaping ([String: Any]?, String?) -> Void) {
        queue.async {
            let st = self.statusSync(in: dir)
            guard (st["isRepo"] as? Bool) == true else {
                DispatchQueue.main.async { completion(nil, "Current storage folder is not a Git repository") }
                return
            }
            let remote = st["remoteUrl"] as? String ?? ""
            guard !remote.isEmpty else {
                DispatchQueue.main.async { completion(nil, "No remote repository configured") }
                return
            }
            if (st["dirtyCount"] as? Int ?? 0) > 0 {
                DispatchQueue.main.async {
                    completion(["ok": false, "dirty": true, "error": "Uncommitted local changes exist; push or commit before pulling."] as [String: Any], nil)
                }
                return
            }
            let branch = st["branch"] as? String ?? "main"
            let before = self.runGit(["rev-parse", "HEAD"], in: dir).stdout
            let fetch = self.runGit(["fetch", "origin"], in: dir)
            if fetch.code != 0 {
                DispatchQueue.main.async { completion(nil, fetch.stderr.isEmpty ? "git fetch failed" : fetch.stderr) }
                return
            }
            let pullRes = self.runGit(["pull", "--ff-only", "origin", branch], in: dir)
            if pullRes.code != 0 {
                if pullRes.stderr.contains("couldn't find remote ref") {
                    let after = self.statusSync(in: dir)
                    DispatchQueue.main.async { completion(["ok": true, "updated": false, "summary": "Remote branch has no commits yet.", "status": after] as [String: Any], nil) }
                    return
                }
                DispatchQueue.main.async { completion(nil, pullRes.stderr.isEmpty ? "git pull failed" : pullRes.stderr) }
                return
            }
            let afterHash = self.runGit(["rev-parse", "HEAD"], in: dir).stdout
            let updated = !afterHash.isEmpty && afterHash != before
            let afterStatus = self.statusSync(in: dir)
            DispatchQueue.main.async {
                completion(["ok": true, "updated": updated, "summary": pullRes.stdout.isEmpty ? (updated ? "Updated from remote" : "Already up to date") : pullRes.stdout, "status": afterStatus] as [String: Any], nil)
            }
        }
    }

    func commitAndPush(dir: URL, message: String, completion: @escaping ([String: Any]?, String?) -> Void) {
        queue.async {
            let st = self.statusSync(in: dir)
            guard (st["isRepo"] as? Bool) == true else {
                DispatchQueue.main.async { completion(nil, "Current storage folder is not a Git repository") }
                return
            }
            _ = self.runGit(["add", "-A"], in: dir)
            let porcelain = self.runGit(["status", "--porcelain"], in: dir)
            var committed = false
            if !porcelain.stdout.isEmpty {
                let trimmedMsg = message.trimmingCharacters(in: .whitespacesAndNewlines)
                let msg = trimmedMsg.isEmpty ? "Stagebook sync update" : String(trimmedMsg.prefix(200))
                var commitArgs: [String] = []
                if self.runGit(["config", "user.name"], in: dir).code != 0 {
                    commitArgs += ["-c", "user.name=Stagebook"]
                }
                if self.runGit(["config", "user.email"], in: dir).code != 0 {
                    commitArgs += ["-c", "user.email=stagebook@local"]
                }
                commitArgs += ["commit", "-m", msg]
                let commitRes = self.runGit(commitArgs, in: dir)
                if commitRes.code != 0 {
                    DispatchQueue.main.async { completion(nil, commitRes.stderr.isEmpty ? "git commit failed" : commitRes.stderr) }
                    return
                }
                committed = true
            }
            let branch = st["branch"] as? String ?? "main"
            let remote = st["remoteUrl"] as? String ?? ""
            var pushed = false
            if !remote.isEmpty {
                let pushRes = self.runGit(["push", "-u", "origin", branch], in: dir)
                if pushRes.code != 0 {
                    DispatchQueue.main.async { completion(nil, pushRes.stderr.isEmpty ? "git push failed" : pushRes.stderr) }
                    return
                }
                pushed = true
            }
            let headHash = self.runGit(["rev-parse", "--short", "HEAD"], in: dir).stdout
            let afterStatus = self.statusSync(in: dir)
            let summary = pushed ? "Committed and pushed" : (committed ? "Committed locally" : "Nothing to commit")
            DispatchQueue.main.async {
                completion(["ok": true, "committed": committed, "pushed": pushed, "commit": headHash, "summary": summary, "status": afterStatus] as [String: Any], nil)
            }
        }
    }
}

// MARK: - Native GitHub Releases Update Service

final class MacUpdateService: NSObject, URLSessionDownloadDelegate {
    private let latestAPI = URL(string: "https://api.github.com/repos/YiChenLu0119-prog/stagebook/releases/latest")!
    private let listAPI = URL(string: "https://api.github.com/repos/YiChenLu0119-prog/stagebook/releases?per_page=1")!
    private let lock = NSLock()
    private var approvedFiles = Set<String>()
    private var activeCompletion: (([String: Any]?, String?) -> Void)?
    private var activeFilename: String = "Stagebook-update.dmg"
    private var activeSession: URLSession?
    private var lastProgressSent: CFAbsoluteTime = 0
    var onProgress: (([String: Any]) -> Void)?

    func isAllowedGitHubURL(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", let host = url.host?.lowercased() else { return false }
        return host == "github.com" || host == "api.github.com" || host.hasSuffix(".githubusercontent.com")
    }

    func checkLatestRelease(appVersion: String, smokeSkipped: Bool, completion: @escaping ([String: Any]) -> Void) {
        if smokeSkipped {
            completion(["ok": false, "offline": true, "smokeSkipped": true])
            return
        }
        fetchReleaseJSON(url: latestAPI, appVersion: appVersion) { [weak self] obj, status in
            if let obj = obj {
                completion(self?.formatRelease(obj) ?? ["ok": false, "error": "Parse failed"])
                return
            }
            if status == 404, let self = self {
                self.fetchReleaseJSON(url: self.listAPI, appVersion: appVersion) { listObj, _ in
                    if let arr = listObj as? [[String: Any]], let first = arr.first(where: { ($0["draft"] as? Bool) != true }) {
                        completion(self.formatRelease(first))
                    } else {
                        completion(["ok": false, "offline": false, "error": "No release published"])
                    }
                }
                return
            }
            completion(["ok": false, "offline": status == 0, "error": status == 0 ? "Offline" : "HTTP \(status)"])
        }
    }

    private func fetchReleaseJSON(url: URL, appVersion: String, retries: Int = 1, completion: @escaping (Any?, Int) -> Void) {
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12.0)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("Stagebook/\(appVersion) (macOS)", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { [weak self] data, resp, err in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if err != nil || data == nil || code < 200 || code >= 300 {
                if retries > 0 && (code == 0 || code >= 500), let self = self {
                    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 1.0) {
                        self.fetchReleaseJSON(url: url, appVersion: appVersion, retries: retries - 1, completion: completion)
                    }
                    return
                }
                DispatchQueue.main.async { completion(nil, code) }
                return
            }
            let obj = try? JSONSerialization.jsonObject(with: data!, options: [])
            DispatchQueue.main.async { completion(obj, code) }
        }.resume()
    }

    private func formatRelease(_ raw: Any) -> [String: Any] {
        guard let dict = raw as? [String: Any] else { return ["ok": false, "error": "Invalid JSON"] }
        let rawAssets = dict["assets"] as? [[String: Any]] ?? []
        var assets: [[String: Any]] = []
        for a in rawAssets {
            guard let name = a["name"] as? String,
                  let dl = a["browser_download_url"] as? String,
                  let dlURL = URL(string: dl), isAllowedGitHubURL(dlURL) else { continue }
            assets.append([
                "name": name,
                "url": dl,
                "size": (a["size"] as? NSNumber)?.int64Value ?? 0
            ])
        }
        return [
            "ok": true,
            "tag": dict["tag_name"] as? String ?? "",
            "name": dict["name"] as? String ?? "",
            "body": dict["body"] as? String ?? "",
            "htmlUrl": dict["html_url"] as? String ?? "",
            "publishedAt": dict["published_at"] as? String ?? "",
            "assets": assets
        ]
    }

    private func sanitizedFilename(_ raw: String) -> String {
        let base = URL(fileURLWithPath: raw).lastPathComponent
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return base.isEmpty ? "Stagebook-update.dmg" : base
    }

    func downloadReleaseAsset(urlString: String, filename: String, appVersion: String, completion: @escaping ([String: Any]?, String?) -> Void) {
        guard let url = URL(string: urlString), isAllowedGitHubURL(url) else {
            completion(nil, "Only HTTPS GitHub release downloads are allowed.")
            return
        }
        lock.lock()
        if activeCompletion != nil {
            lock.unlock()
            completion(nil, "A download is already in progress.")
            return
        }
        activeCompletion = completion
        activeFilename = sanitizedFilename(filename)
        lastProgressSent = 0
        lock.unlock()

        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 600
        let session = URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
        lock.lock()
        activeSession = session
        lock.unlock()

        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        req.setValue("Stagebook/\(appVersion) (macOS)", forHTTPHeaderField: "User-Agent")
        session.downloadTask(with: req).resume()
    }

    func isApprovedDownload(_ path: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return approvedFiles.contains(path)
    }

    private func finishDownload(_ result: [String: Any]?, _ error: String?) {
        lock.lock()
        let cb = activeCompletion
        let sess = activeSession
        activeCompletion = nil
        activeSession = nil
        lock.unlock()
        sess?.finishTasksAndInvalidate()
        DispatchQueue.main.async {
            cb?(result, error)
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        let now = CFAbsoluteTimeGetCurrent()
        lock.lock()
        let shouldEmit = (now - lastProgressSent) >= 0.14 || (totalBytesExpectedToWrite > 0 && totalBytesWritten >= totalBytesExpectedToWrite)
        if shouldEmit { lastProgressSent = now }
        lock.unlock()
        guard shouldEmit else { return }
        let pct = totalBytesExpectedToWrite > 0 ? Int((Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)) * 100.0) : 0
        let payload: [String: Any] = [
            "type": "update-download-progress",
            "received": totalBytesWritten,
            "total": max(0, totalBytesExpectedToWrite),
            "percent": min(100, max(0, pct))
        ]
        DispatchQueue.main.async { [weak self] in
            self?.onProgress?(payload)
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        let fm = FileManager.default
        let downloadsDir = fm.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Downloads", isDirectory: true)
        try? fm.createDirectory(at: downloadsDir, withIntermediateDirectories: true)

        lock.lock()
        let desiredName = activeFilename
        lock.unlock()

        let baseURL = downloadsDir.appendingPathComponent(desiredName)
        let stem = baseURL.deletingPathExtension().lastPathComponent
        let ext = baseURL.pathExtension
        var destURL = baseURL
        var idx = 1
        while fm.fileExists(atPath: destURL.path) {
            let candidate = ext.isEmpty ? "\(stem) (\(idx))" : "\(stem) (\(idx)).\(ext)"
            destURL = downloadsDir.appendingPathComponent(candidate)
            idx += 1
        }
        do {
            try fm.moveItem(at: location, to: destURL)
            let bytes = (try? fm.attributesOfItem(atPath: destURL.path)[.size] as? NSNumber)?.int64Value ?? 0
            lock.lock()
            approvedFiles.insert(destURL.path)
            lock.unlock()
            finishDownload(["ok": true, "path": destURL.path, "filename": destURL.lastPathComponent, "bytes": bytes], nil)
        } catch {
            finishDownload(nil, error.localizedDescription)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let err = error {
            finishDownload(nil, err.localizedDescription)
        }
    }
}

// MARK: - Main Application Delegate

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private let smokeTestMode = CommandLine.arguments.contains("--smoke-test")
    private let smokeStorageDir: URL?
    private let registry: DesktopFileRegistry
    private let storageQueue = DispatchQueue(label: "io.stagebook.storage-io", qos: .userInitiated)
    private lazy var lanServer: MacLanRoomServer = {
        let resourceRoot = Bundle.main.resourceURL ?? Bundle.main.bundleURL
        let srv = MacLanRoomServer(registry: registry, resourceRoot: resourceRoot, appVersion: appVersion)
        srv.onStatusChange = { [weak self] status in
            self?.emitToWeb(["type": "lan-status", "status": status])
        }
        return srv
    }()
    private let gitSync = MacGitSyncService()
    private lazy var updateService: MacUpdateService = {
        let svc = MacUpdateService()
        svc.onProgress = { [weak self] progress in
            self?.emitToWeb(progress)
        }
        return svc
    }()
    private var recentMenu: NSMenu!
    private var revealMenuItem: NSMenuItem?

    private var isDirty = false
    private var connectedFolderId: String?
    private var webReady = false
    private var pendingOpenURLs: [URL] = []
    private var allowingClose = false
    private var pendingQuitAfterClose = false
    private var activeDownloads: [WKDownload: URL] = [:]
    private var magnifyMonitor: Any?

    override init() {
        if CommandLine.arguments.contains("--smoke-test") {
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("stagebook-macos-storage-smoke-\(UUID().uuidString)", isDirectory: true)
            self.smokeStorageDir = dir
            self.registry = DesktopFileRegistry(defaultStorageOverride: dir)
        } else {
            self.smokeStorageDir = nil
            self.registry = DesktopFileRegistry()
        }
        super.init()
    }
    private var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "10.1.2"
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(smokeTestMode ? .accessory : .regular)
        setupMenus()
        setupWindowAndWebView()
        if !smokeTestMode {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        loadStagebook()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let monitor = magnifyMonitor {
            NSEvent.removeMonitor(monitor)
            magnifyMonitor = nil
        }
        lanServer.stopRoomSync()
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls {
            if webReady {
                openExternalFileOrFolder(url)
            } else {
                pendingOpenURLs.append(url)
            }
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if smokeTestMode || allowingClose || !isDirty {
            return .terminateNow
        }
        pendingQuitAfterClose = true
        promptUnsavedChanges { [weak self] shouldClose in
            guard let self = self else { return }
            if shouldClose {
                self.allowingClose = true
                NSApp.reply(toApplicationShouldTerminate: true)
            } else {
                self.pendingQuitAfterClose = false
                NSApp.reply(toApplicationShouldTerminate: false)
            }
        }
        return .terminateLater
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if smokeTestMode || allowingClose || !isDirty {
            return true
        }
        promptUnsavedChanges { [weak self] shouldClose in
            guard let self = self else { return }
            if shouldClose {
                self.allowingClose = true
                self.window.close()
            }
        }
        return false
    }

    // MARK: - Window & WebView Setup

    private func setupWindowAndWebView() {
        let contentRect = NSRect(x: 0, y: 0, width: 1400, height: 880)
        window = NSWindow(
            contentRect: contentRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Stagebook"
        window.minSize = NSSize(width: 760, height: 560)
        window.center()
        window.setFrameAutosaveName("StagebookMainWindow")
        window.delegate = self
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(calibratedRed: 0.102, green: 0.094, blue: 0.078, alpha: 1.0)
        window.collectionBehavior = [.fullScreenPrimary]

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        if #available(macOS 12.3, *) {
            config.preferences.isElementFullscreenEnabled = true
        }
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let resourceRoot = Bundle.main.resourceURL ?? Bundle.main.bundleURL
        config.setURLSchemeHandler(StagebookSchemeHandler(resourceRoot: resourceRoot, registry: registry), forURLScheme: "stagebook")

        let controller = WKUserContentController()
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "stagebookDesktop")
        controller.addUserScript(WKUserScript(source: makeBridgeBootstrapScript(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController = controller

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView?.addSubview(webView)
        installTrackpadPinchMonitor()
    }

    private func installTrackpadPinchMonitor() {
        if let existing = magnifyMonitor {
            NSEvent.removeMonitor(existing)
            magnifyMonitor = nil
        }
        magnifyMonitor = NSEvent.addLocalMonitorForEvents(matching: .magnify) { [weak self] event in
            guard let self = self,
                  let win = self.window,
                  event.window === win,
                  let wv = self.webView else {
                return event
            }
            let pt = wv.convert(event.locationInWindow, from: nil)
            guard wv.bounds.contains(pt) else { return event }
            let cssX = Double(pt.x)
            let cssY = Double(wv.isFlipped ? pt.y : (wv.bounds.height - pt.y))
            let phase: String
            if event.phase.contains(.began) {
                phase = "began"
            } else if event.phase.contains(.ended) {
                phase = "ended"
            } else if event.phase.contains(.cancelled) {
                phase = "cancelled"
            } else {
                phase = "changed"
            }
            let mag = Double(event.magnification)
            let js = "window.__stagebookTrackpadPinch && window.__stagebookTrackpadPinch('\(phase)', \(mag), \(cssX), \(cssY));"
            wv.evaluateJavaScript(js, completionHandler: nil)
            return nil
        }
    }

    private func makeBridgeBootstrapScript() -> String {
        let escapedVersion = appVersion.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        return """
        (function(){
          const listeners = new Set();
          function invoke(op, payload) {
            return window.webkit.messageHandlers.stagebookDesktop.postMessage({ op: op, payload: payload || {} });
          }
          window.__stagebookDesktopEmit = function(cmd) {
            for (const fn of listeners) {
              try { fn(cmd); } catch (err) { console.error(err); }
            }
          };
          window.StagebookDesktop = Object.freeze({
            platform: 'macos-native',
            version: '\(escapedVersion)',
            assetUrlBase: 'stagebook://app/__stagebook_asset__/',
            pickDirectory: () => invoke('pickDirectory'),
            openDirectoryByPath: (path) => invoke('openDirectoryByPath', { path }),
            openZipFile: () => invoke('openZipFile'),
            openZipAsDirectory: () => invoke('openZipAsDirectory'),
            extractZipByPath: (path) => invoke('extractZipByPath', { path }),
            releaseTempDirectory: (dirId) => invoke('releaseTempDirectory', { dirId }),
            listDirectory: (dirId, relPath) => invoke('listDirectory', { dirId, relPath: relPath || '' }),
            statPath: (dirId, relPath) => invoke('statPath', { dirId, relPath: relPath || '' }),
            statFileSize: (dirId, relPath) => invoke('statFileSize', { dirId, relPath: relPath || '' }),
            readFile: (dirId, relPath) => invoke('readFile', { dirId, relPath }),
            writeFile: (dirId, relPath, base64) => invoke('writeFile', { dirId, relPath, base64 }),
            readTextBatch: (dirId, relPaths) => invoke('readTextBatch', { dirId, relPaths: relPaths || [] }),
            writeTextBatch: (dirId, entries) => invoke('writeTextBatch', { dirId, entries: entries || [] }),
            beginFileWrite: (dirId, relPath, options) => invoke('beginFileWrite', { dirId, relPath, options: options || {} }),
            appendFileChunk: (uploadId, base64Chunk) => invoke('appendFileChunk', { uploadId, base64Chunk }),
            commitFileWrite: (uploadId) => invoke('commitFileWrite', { uploadId }),
            abortFileWrite: (uploadId) => invoke('abortFileWrite', { uploadId }),
            copyAssetBetweenDirs: (srcDirId, srcRel, dstDirId, dstRel, options) => invoke('copyAssetBetweenDirs', { srcDirId, srcRel, dstDirId, dstRel, options: options || {} }),
            exportNativeZip: (spec) => invoke('exportNativeZip', spec || {}),
            mkdir: (dirId, relPath) => invoke('mkdir', { dirId, relPath }),
            deletePath: (dirId, relPath) => invoke('deletePath', { dirId, relPath }),
            getStorageInfo: () => invoke('getStorageInfo'),
            getStorageStats: () => invoke('getStorageStats'),
            deduplicateStorage: () => invoke('deduplicateStorage'),
            pruneBackups: (keepCount) => invoke('pruneBackups', { keepCount }),
            changeStorageLocation: () => invoke('changeStorageLocation'),
            resetStorageLocation: () => invoke('resetStorageLocation'),
            revealStorage: () => invoke('revealStorage'),
            lanStartRoom: (payload) => invoke('lanStartRoom', payload || {}),
            lanStopRoom: () => invoke('lanStopRoom'),
            lanGetStatus: () => invoke('lanGetStatus'),
            lanUpdateLibrary: (payload) => invoke('lanUpdateLibrary', payload || {}),
            lanStageAsset: (relPath, base64) => invoke('lanStageAsset', { relPath, base64 }),
            lanBroadcastState: (state) => invoke('lanBroadcastState', state || {}),
            gitSyncStatus: () => invoke('gitSyncStatus'),
            gitSyncInit: (opts) => invoke('gitSyncInit', opts || {}),
            gitSyncPull: () => invoke('gitSyncPull'),
            gitSyncPush: (opts) => invoke('gitSyncPush', opts || {}),
            checkForUpdates: () => invoke('checkForUpdates'),
            downloadUpdate: (url, filename) => invoke('downloadUpdate', { url, filename }),
            openDownloadedUpdate: (path) => invoke('openDownloadedUpdate', { path }),
            revealDownloadedUpdate: (path) => invoke('revealDownloadedUpdate', { path }),
            openExternalUrl: (url) => invoke('openExternalUrl', { url }),
            saveDownload: (filename, base64, mimeType) => invoke('saveDownload', { filename, base64, mimeType: mimeType || 'application/octet-stream' }),
            revealDirectory: (dirId) => invoke('revealDirectory', { dirId }),
            recordRecent: (dirId, label) => invoke('recordRecent', { dirId, label: label || '' }),
            setDirtyState: (state) => { void invoke('setDirtyState', state || {}); },
            onCommand: (fn) => { if (typeof fn === 'function') listeners.add(fn); }
          });
        })();
        """
    }

    private func loadStagebook() {
        guard let url = URL(string: "stagebook://app/Stagebook.html") else { return }
        webView.load(URLRequest(url: url))
    }

    // MARK: - Menus

    private func setupMenus() {
        let mainMenu = NSMenu()

        // App menu
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu(title: "Stagebook")
        appMenu.addItem(withTitle: "About Stagebook", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(makeCommandItem("Check for Updates…", command: "check-updates", key: ""))
        appMenu.addItem(.separator())
        appMenu.addItem(makeCommandItem("Appearance…", command: "appearance", key: ","))
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Stagebook", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Stagebook", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        // File menu
        let fileItem = NSMenuItem()
        mainMenu.addItem(fileItem)
        let fileMenu = NSMenu(title: "File")
        let storageMgr = makeCommandItem("Storage Manager…", command: "storage-manager", key: "l")
        storageMgr.keyEquivalentModifierMask = [.command, .option]
        fileMenu.addItem(storageMgr)
        let teamSync = makeCommandItem("Team Sync & Rehearsal Room…", command: "team-sync", key: "t")
        teamSync.keyEquivalentModifierMask = [.command, .option]
        fileMenu.addItem(teamSync)
        fileMenu.addItem(makeCommandItem("Open App Storage", command: "open-app-storage", key: ""))
        fileMenu.addItem(makeCommandItem("Reveal App Storage in Finder", command: "reveal-storage", key: ""))
        fileMenu.addItem(.separator())
        fileMenu.addItem(makeCommandItem("Open Production Folder…", command: "open-folder", key: "o"))
        let openZip = makeCommandItem("Open Production ZIP…", command: "open-zip", key: "o")
        openZip.keyEquivalentModifierMask = [.command, .shift]
        fileMenu.addItem(openZip)

        let recentItem = NSMenuItem(title: "Open Recent", action: nil, keyEquivalent: "")
        recentMenu = NSMenu(title: "Open Recent")
        recentItem.submenu = recentMenu
        fileMenu.addItem(recentItem)

        fileMenu.addItem(.separator())
        fileMenu.addItem(makeCommandItem("Save", command: "save", key: "s"))
        let saveFolder = makeCommandItem("Save to Folder…", command: "save-folder", key: "s")
        saveFolder.keyEquivalentModifierMask = [.command, .shift]
        fileMenu.addItem(saveFolder)
        let saveCopy = makeCommandItem("Export Library ZIP…", command: "save-copy", key: "s")
        saveCopy.keyEquivalentModifierMask = [.command, .option]
        fileMenu.addItem(saveCopy)
        let shareCast = makeCommandItem("Share with Cast…", command: "export-cast", key: "e")
        shareCast.keyEquivalentModifierMask = [.command, .shift]
        fileMenu.addItem(shareCast)

        fileMenu.addItem(.separator())
        fileMenu.addItem(makeCommandItem("Reload from Folder", command: "reload", key: "r"))
        let revealItem = makeCommandItem("Reveal Production Folder in Finder", command: "reveal-folder", key: "")
        revealItem.isEnabled = false
        revealMenuItem = revealItem
        fileMenu.addItem(revealItem)
        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        fileItem.submenu = fileMenu

        // Edit menu (standard clipboard; leave Cmd+Z / Shift+Cmd+Z to Stagebook & WebKit)
        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenu.addItem(.separator())
        editMenu.addItem(makeCommandItem("Search Production…", command: "search", key: "k"))
        editItem.submenu = editMenu

        // View menu
        let viewItem = NSMenuItem()
        mainMenu.addItem(viewItem)
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(makeCommandItem("Edit", command: "mode-edit", key: "1"))
        viewMenu.addItem(makeCommandItem("Walkthrough", command: "mode-rehearse", key: "2"))
        viewMenu.addItem(makeCommandItem("Sing", command: "mode-sing", key: "3"))
        viewMenu.addItem(makeCommandItem("Rehearsal Video", command: "mode-song-video", key: "4"))
        viewMenu.addItem(makeCommandItem("Light Cues", command: "mode-reminder", key: "5"))
        viewMenu.addItem(.separator())
        let fullScreen = NSMenuItem(title: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fullScreen)
        viewItem.submenu = viewMenu

        // Window menu
        let windowItem = NSMenuItem()
        mainMenu.addItem(windowItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        windowItem.submenu = windowMenu

        // Help menu
        let helpItem = NSMenuItem()
        mainMenu.addItem(helpItem)
        let helpMenu = NSMenu(title: "Help")
        helpMenu.addItem(makeCommandItem("Quick Guide", command: "mode-guide", key: ""))
        helpMenu.addItem(makeCommandItem("Shortcuts & Context Menus", command: "edit-shortcuts", key: ""))
        helpMenu.addItem(makeCommandItem("Stagebook Help & AI Guide", command: "help", key: ""))
        helpItem.submenu = helpMenu

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
        NSApp.helpMenu = helpMenu
        rebuildRecentMenu()
    }

    private func makeCommandItem(_ title: String, command: String, key: String) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(handleMenuCommand(_:)), keyEquivalent: key)
        item.target = self
        item.representedObject = command
        return item
    }

    @objc private func handleMenuCommand(_ sender: NSMenuItem) {
        guard let cmd = sender.representedObject as? String else { return }
        emitToWeb(["type": cmd])
    }

    private func rebuildRecentMenu() {
        recentMenu.removeAllItems()
        let recents = registry.recentProjects()
        if recents.isEmpty {
            let empty = NSMenuItem(title: "No Recent Productions", action: nil, keyEquivalent: "")
            empty.isEnabled = false
            recentMenu.addItem(empty)
            return
        }
        for entry in recents {
            let item = NSMenuItem(title: "\(entry.label) — \(entry.name)", action: #selector(handleOpenRecent(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = entry.path
            recentMenu.addItem(item)
        }
        recentMenu.addItem(.separator())
        let clear = NSMenuItem(title: "Clear Menu", action: #selector(handleClearRecent(_:)), keyEquivalent: "")
        clear.target = self
        recentMenu.addItem(clear)
    }

    @objc private func handleOpenRecent(_ sender: NSMenuItem) {
        guard let path = sender.representedObject as? String else { return }
        emitToWeb(["type": "open-recent", "path": path])
    }

    @objc private func handleClearRecent(_ sender: NSMenuItem) {
        registry.clearRecent()
        rebuildRecentMenu()
    }

    private func emitToWeb(_ payload: [String: Any]) {
        guard webReady,
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__stagebookDesktopEmit && window.__stagebookDesktopEmit(\(json));", completionHandler: nil)
    }

    private func openExternalFileOrFolder(_ url: URL) {
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) else { return }
        if isDir.boolValue {
            emitToWeb(["type": "open-recent", "path": url.path])
        } else if url.pathExtension.lowercased() == "zip" {
            emitToWeb([
                "type": "open-zip-path",
                "path": url.path
            ])
        }
    }

    private func promptUnsavedChanges(completion: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "You have unsaved changes in Stagebook."
        alert.informativeText = "Save your changes before closing, or discard them to close without saving."
        alert.addButton(withTitle: "Save")
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Don't Save")
        let response = alert.runModal()
        switch response {
        case .alertFirstButtonReturn:
            webView.callAsyncJavaScript(
                "return await window.StagebookDesktopBridge.saveBeforeClose();",
                arguments: [:],
                in: nil,
                in: .page
            ) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    if case .success(let val) = result,
                       let dict = val as? [String: Any],
                       let saved = dict["saved"] as? Bool, saved {
                        self.isDirty = false
                        completion(true)
                    } else {
                        completion(!self.isDirty)
                    }
                }
            }
        case .alertThirdButtonReturn:
            completion(true)
        default:
            completion(false)
        }
    }

    // MARK: - WKScriptMessageHandlerWithReply

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any],
              let op = body["op"] as? String else {
            replyHandler(nil, "Malformed desktop bridge request")
            return
        }
        let payload = body["payload"] as? [String: Any] ?? [:]

        switch op {
        case "pickDirectory":
            let panel = NSOpenPanel()
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.canCreateDirectories = true
            panel.allowsMultipleSelection = false
            panel.prompt = "Select"
            panel.beginSheetModal(for: window) { [weak self] result in
                guard let self = self else { return }
                if result == .OK, let url = panel.url {
                    replyHandler(self.registry.registerDirectory(url), nil)
                } else {
                    replyHandler(NSNull(), nil)
                }
            }

        case "openDirectoryByPath":
            guard let path = payload["path"] as? String else {
                replyHandler(NSNull(), nil)
                return
            }
            if let info = registry.openDirectoryByPath(path) {
                replyHandler(info, nil)
            } else {
                replyHandler(NSNull(), nil)
            }

        case "openZipFile":
            let panel = NSOpenPanel()
            panel.canChooseFiles = true
            panel.canChooseDirectories = false
            panel.allowsMultipleSelection = false
            panel.allowedContentTypes = [UTType.zip]
            panel.beginSheetModal(for: window) { result in
                if result == .OK, let url = panel.url {
                    do {
                        let data = try Data(contentsOf: url)
                        replyHandler(["name": url.lastPathComponent, "base64": data.base64EncodedString()], nil)
                    } catch {
                        replyHandler(nil, error.localizedDescription)
                    }
                } else {
                    replyHandler(NSNull(), nil)
                }
            }

        case "openZipAsDirectory":
            let panel = NSOpenPanel()
            panel.canChooseFiles = true
            panel.canChooseDirectories = false
            panel.allowsMultipleSelection = false
            panel.allowedContentTypes = [UTType.zip]
            panel.beginSheetModal(for: window) { [weak self] result in
                guard let self = self else { return }
                if result == .OK, let url = panel.url {
                    self.storageQueue.async {
                        do {
                            let res = try self.registry.extractZipFileToTempDir(url)
                            DispatchQueue.main.async { replyHandler(res, nil) }
                        } catch {
                            DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                        }
                    }
                } else {
                    replyHandler(NSNull(), nil)
                }
            }

        case "extractZipByPath":
            guard let zipPath = payload["path"] as? String else {
                replyHandler(nil, "Missing ZIP path")
                return
            }
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                do {
                    let res = try self.registry.extractZipFileToTempDir(URL(fileURLWithPath: zipPath))
                    DispatchQueue.main.async { replyHandler(res, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                }
            }

        case "releaseTempDirectory":
            guard let dirId = payload["dirId"] as? String else {
                replyHandler(false, nil)
                return
            }
            replyHandler(registry.releaseTempDirectory(dirId: dirId), nil)

        case "statFileSize":
            guard let dirId = payload["dirId"] as? String,
                  let relPath = payload["relPath"] as? String else {
                replyHandler(nil, "Missing dirId or relPath")
                return
            }
            do {
                if let sz = try registry.statFileSize(dirId: dirId, relPath: relPath) {
                    replyHandler(sz, nil)
                } else {
                    replyHandler(NSNull(), nil)
                }
            } catch {
                replyHandler(nil, error.localizedDescription)
            }

        case "readTextBatch":
            guard let dirId = payload["dirId"] as? String,
                  let relPaths = payload["relPaths"] as? [String] else {
                replyHandler(nil, "Missing readTextBatch parameters")
                return
            }
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                do {
                    let res = try self.registry.readTextBatch(dirId: dirId, relPaths: relPaths)
                    DispatchQueue.main.async { replyHandler(res, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                }
            }

        case "writeTextBatch":
            guard let dirId = payload["dirId"] as? String,
                  let entries = payload["entries"] as? [[String: Any]] else {
                replyHandler(nil, "Missing writeTextBatch parameters")
                return
            }
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                do {
                    let res = try self.registry.writeTextBatch(dirId: dirId, entries: entries)
                    DispatchQueue.main.async { replyHandler(res, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                }
            }

        case "beginFileWrite":
            guard let dirId = payload["dirId"] as? String,
                  let relPath = payload["relPath"] as? String else {
                replyHandler(nil, "Missing beginFileWrite parameters")
                return
            }
            let opts = payload["options"] as? [String: Any] ?? [:]
            let dedup = opts["deduplicate"] as? Bool ?? false
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                do {
                    let res = try self.registry.beginFileWrite(dirId: dirId, relPath: relPath, deduplicate: dedup)
                    DispatchQueue.main.async { replyHandler(res, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                }
            }

        case "appendFileChunk":
            guard let uploadId = payload["uploadId"] as? String,
                  let base64Chunk = payload["base64Chunk"] as? String else {
                replyHandler(nil, "Missing appendFileChunk parameters")
                return
            }
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                do {
                    let res = try self.registry.appendFileChunk(uploadId: uploadId, base64Chunk: base64Chunk)
                    DispatchQueue.main.async { replyHandler(res, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                }
            }

        case "commitFileWrite":
            guard let uploadId = payload["uploadId"] as? String else {
                replyHandler(nil, "Missing uploadId")
                return
            }
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                do {
                    let res = try self.registry.commitFileWrite(uploadId: uploadId)
                    DispatchQueue.main.async { replyHandler(res, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                }
            }

        case "abortFileWrite":
            guard let uploadId = payload["uploadId"] as? String else {
                replyHandler(false, nil)
                return
            }
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                let ok = self.registry.abortFileWrite(uploadId: uploadId)
                DispatchQueue.main.async { replyHandler(ok, nil) }
            }

        case "copyAssetBetweenDirs":
            guard let srcDirId = payload["srcDirId"] as? String,
                  let srcRel = payload["srcRel"] as? String,
                  let dstDirId = payload["dstDirId"] as? String,
                  let dstRel = payload["dstRel"] as? String else {
                replyHandler(nil, "Missing copyAssetBetweenDirs parameters")
                return
            }
            let opts = payload["options"] as? [String: Any] ?? [:]
            let dedup = (opts["deduplicate"] as? Bool) ?? true
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                do {
                    let res = try self.registry.copyAssetBetweenDirs(srcDirId: srcDirId, srcRel: srcRel, dstDirId: dstDirId, dstRel: dstRel, deduplicate: dedup)
                    DispatchQueue.main.async { replyHandler(res, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                }
            }

        case "exportNativeZip":
            let suggestedName = (payload["suggestedName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "Stagebook.zip"
            if smokeTestMode, let smokeOut = payload["smokeOutputPath"] as? String {
                let smokeTmpPrefix = FileManager.default.temporaryDirectory.resolvingSymlinksInPath().path
                let outURL = URL(fileURLWithPath: smokeOut).resolvingSymlinksInPath().standardizedFileURL
                guard outURL.path.hasPrefix(smokeTmpPrefix) else {
                    replyHandler(nil, "Invalid smoke output path")
                    return
                }
                storageQueue.async { [weak self] in
                    guard let self = self else { return }
                    do {
                        let res = try self.registry.writeNativeZip(to: outURL, spec: payload)
                        DispatchQueue.main.async { replyHandler(res, nil) }
                    } catch {
                        DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                    }
                }
                return
            }
            let panel = NSSavePanel()
            panel.nameFieldStringValue = suggestedName.isEmpty ? "Stagebook.zip" : suggestedName
            panel.canCreateDirectories = true
            panel.beginSheetModal(for: window) { [weak self] result in
                guard let self = self else { return }
                if result == .OK, let url = panel.url {
                    self.storageQueue.async {
                        do {
                            let res = try self.registry.writeNativeZip(to: url, spec: payload)
                            DispatchQueue.main.async { replyHandler(res, nil) }
                        } catch {
                            DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                        }
                    }
                } else {
                    replyHandler(["saved": false, "cancelled": true], nil)
                }
            }

        case "deduplicateStorage":
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                let res = self.registry.deduplicateStorage()
                DispatchQueue.main.async { replyHandler(res, nil) }
            }

        case "listDirectory":
            guard let dirId = payload["dirId"] as? String else {
                replyHandler(nil, "Missing dirId")
                return
            }
            let relPath = payload["relPath"] as? String ?? ""
            do {
                replyHandler(try registry.listDirectory(dirId: dirId, relPath: relPath), nil)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }

        case "statPath":
            guard let dirId = payload["dirId"] as? String else {
                replyHandler(nil, "Missing dirId")
                return
            }
            let relPath = payload["relPath"] as? String ?? ""
            do {
                replyHandler(try registry.statPath(dirId: dirId, relPath: relPath), nil)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }

        case "readFile":
            guard let dirId = payload["dirId"] as? String,
                  let relPath = payload["relPath"] as? String else {
                replyHandler(nil, "Missing dirId or relPath")
                return
            }
            do {
                if let res = try registry.readFile(dirId: dirId, relPath: relPath) {
                    replyHandler(res, nil)
                } else {
                    replyHandler(NSNull(), nil)
                }
            } catch {
                replyHandler(nil, error.localizedDescription)
            }

        case "writeFile":
            guard let dirId = payload["dirId"] as? String,
                  let relPath = payload["relPath"] as? String,
                  let base64 = payload["base64"] as? String else {
                replyHandler(nil, "Missing write parameters")
                return
            }
            do {
                try registry.writeFile(dirId: dirId, relPath: relPath, base64: base64)
                replyHandler(true, nil)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }

        case "mkdir":
            guard let dirId = payload["dirId"] as? String,
                  let relPath = payload["relPath"] as? String else {
                replyHandler(nil, "Missing mkdir parameters")
                return
            }
            do {
                try registry.mkdir(dirId: dirId, relPath: relPath)
                replyHandler(true, nil)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }

        case "deletePath":
            guard let dirId = payload["dirId"] as? String,
                  let relPath = payload["relPath"] as? String else {
                replyHandler(nil, "Missing deletePath parameters")
                return
            }
            do {
                replyHandler(try registry.deletePath(dirId: dirId, relPath: relPath), nil)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }

        case "getStorageInfo":
            replyHandler(registry.getStorageInfo(), nil)

        case "getStorageStats":
            storageQueue.async { [weak self] in
                guard let self = self else { return }
                let res = self.registry.getStorageStats()
                DispatchQueue.main.async { replyHandler(res, nil) }
            }

        case "pruneBackups":
            let keepCount = (payload["keepCount"] as? NSNumber)?.intValue ?? 3
            replyHandler(registry.pruneBackups(keepCount: keepCount), nil)

        case "changeStorageLocation":
            let panel = NSOpenPanel()
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.canCreateDirectories = true
            panel.allowsMultipleSelection = false
            panel.prompt = "Select"
            panel.beginSheetModal(for: window) { [weak self] result in
                guard let self = self else { return }
                if result == .OK, let url = panel.url {
                    do {
                        replyHandler(try self.registry.setStorageLocation(url, migrate: true), nil)
                    } catch {
                        replyHandler(nil, error.localizedDescription)
                    }
                } else {
                    replyHandler(["cancelled": true], nil)
                }
            }

        case "resetStorageLocation":
            replyHandler(registry.resetStorageLocation(), nil)

        case "revealStorage":
            NSWorkspace.shared.open(registry.activeStorageURL())
            replyHandler(true, nil)

        case "lanStartRoom":
            lanServer.startRoom(payload: payload) { status, err in
                replyHandler(status, err)
            }

        case "lanStopRoom":
            lanServer.stopRoom { status in
                replyHandler(status, nil)
            }

        case "lanGetStatus":
            lanServer.getStatus { status in
                replyHandler(status, nil)
            }

        case "lanUpdateLibrary":
            lanServer.updateLibrary(payload: payload) { status in
                replyHandler(status, nil)
            }

        case "lanStageAsset":
            guard let relPath = payload["relPath"] as? String,
                  let base64 = payload["base64"] as? String else {
                replyHandler(nil, "Missing stage asset parameters")
                return
            }
            lanServer.stageAsset(relPath: relPath, base64: base64) { res, err in
                replyHandler(res, err)
            }

        case "lanBroadcastState":
            lanServer.broadcastState(payload: payload) { state in
                replyHandler(state, nil)
            }

        case "gitSyncStatus":
            let dir = (connectedFolderId.flatMap { registry.directoryURL(for: $0) }) ?? registry.activeStorageURL()
            gitSync.getStatus(dir: dir) { status in
                replyHandler(status, nil)
            }

        case "gitSyncInit":
            let dir = (connectedFolderId.flatMap { registry.directoryURL(for: $0) }) ?? registry.activeStorageURL()
            let remoteUrl = payload["remoteUrl"] as? String ?? ""
            let branch = payload["branch"] as? String ?? "main"
            gitSync.initRepo(dir: dir, remoteUrl: remoteUrl, branch: branch) { status, err in
                replyHandler(status, err)
            }

        case "gitSyncPull":
            let dir = (connectedFolderId.flatMap { registry.directoryURL(for: $0) }) ?? registry.activeStorageURL()
            gitSync.pull(dir: dir) { res, err in
                replyHandler(res, err)
            }

        case "gitSyncPush":
            let dir = (connectedFolderId.flatMap { registry.directoryURL(for: $0) }) ?? registry.activeStorageURL()
            let message = payload["message"] as? String ?? ""
            gitSync.commitAndPush(dir: dir, message: message) { res, err in
                replyHandler(res, err)
            }

        case "checkForUpdates":
            updateService.checkLatestRelease(appVersion: appVersion, smokeSkipped: smokeTestMode) { res in
                replyHandler(res, nil)
            }

        case "downloadUpdate":
            guard let urlStr = payload["url"] as? String,
                  let filename = payload["filename"] as? String else {
                replyHandler(nil, "Missing update download parameters")
                return
            }
            updateService.downloadReleaseAsset(urlString: urlStr, filename: filename, appVersion: appVersion) { res, err in
                replyHandler(res, err)
            }

        case "openDownloadedUpdate":
            if let path = payload["path"] as? String, updateService.isApprovedDownload(path) {
                NSWorkspace.shared.open(URL(fileURLWithPath: path))
                replyHandler(true, nil)
            } else {
                replyHandler(false, nil)
            }

        case "revealDownloadedUpdate":
            if let path = payload["path"] as? String, updateService.isApprovedDownload(path) {
                NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
                replyHandler(true, nil)
            } else {
                replyHandler(false, nil)
            }

        case "openExternalUrl":
            if let urlStr = payload["url"] as? String, let url = URL(string: urlStr), updateService.isAllowedGitHubURL(url) {
                NSWorkspace.shared.open(url)
                replyHandler(true, nil)
            } else {
                replyHandler(false, nil)
            }

        case "saveDownload":
            guard let filename = payload["filename"] as? String,
                  let base64 = payload["base64"] as? String,
                  let data = Data(base64Encoded: base64) else {
                replyHandler(nil, "Invalid download payload")
                return
            }
            let panel = NSSavePanel()
            panel.nameFieldStringValue = filename
            panel.canCreateDirectories = true
            panel.beginSheetModal(for: window) { result in
                if result == .OK, let url = panel.url {
                    do {
                        try data.write(to: url, options: .atomic)
                        replyHandler(["saved": true, "path": url.path] as [String: Any], nil)
                    } catch {
                        replyHandler(nil, error.localizedDescription)
                    }
                } else {
                    replyHandler(["saved": false, "cancelled": true], nil)
                }
            }

        case "revealDirectory":
            if let dirId = payload["dirId"] as? String, let url = registry.directoryURL(for: dirId) {
                NSWorkspace.shared.activateFileViewerSelecting([url])
            }
            replyHandler(true, nil)

        case "recordRecent":
            if let dirId = payload["dirId"] as? String {
                let label = payload["label"] as? String ?? ""
                registry.recordRecent(dirId: dirId, label: label)
                rebuildRecentMenu()
            }
            replyHandler(true, nil)

        case "setDirtyState":
            isDirty = payload["dirty"] as? Bool ?? false
            let showTitle = (payload["showTitle"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let folderName = (payload["folderName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            connectedFolderId = payload["folderId"] as? String
            revealMenuItem?.isEnabled = connectedFolderId != nil
            window.isDocumentEdited = isDirty
            var title = "Stagebook"
            if !showTitle.isEmpty { title += " — \(showTitle)" }
            if !folderName.isEmpty { title += " (\(folderName))" }
            window.title = title
            replyHandler(true, nil)

        default:
            replyHandler(nil, "Unknown desktop operation: \(op)")
        }
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webReady = true
        if !pendingOpenURLs.isEmpty {
            let queued = pendingOpenURLs
            pendingOpenURLs.removeAll()
            for url in queued { openExternalFileOrFolder(url) }
        }
        if smokeTestMode {
            runSmokeTest()
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "stagebook" || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "https" || url.scheme == "http" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    // MARK: - WKDownloadDelegate

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { [weak self] result in
            if result == .OK, let url = panel.url {
                self?.activeDownloads[download] = url
                completionHandler(url)
            } else {
                completionHandler(nil)
            }
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        activeDownloads.removeValue(forKey: download)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        activeDownloads.removeValue(forKey: download)
    }

    // MARK: - WKUIDelegate (Native File Input & Alerts)

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = !parameters.allowsDirectories
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { resp in
            completionHandler(resp == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { resp in
            completionHandler(resp == .alertFirstButtonReturn ? field.stringValue : nil)
        }
    }

    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let proto = origin.protocol.lowercased()
        let host = origin.host.lowercased()
        let trusted = proto == "stagebook" || host == "localhost" || host == "127.0.0.1"
        if trusted && type == .microphone {
            decisionHandler(.grant)
        } else {
            decisionHandler(.deny)
        }
    }

    // MARK: - Automated Smoke Test (--smoke-test)

    private func runSmokeTest() {
        let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("stagebook-macos-smoke-\(UUID().uuidString)")
        try? FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
        let dirInfo = registry.registerDirectory(tmpDir)
        let dirId = dirInfo["id"] as! String

        let script = """
        try {
        const d = window.StagebookDesktop;
        const b = window.StagebookDesktopBridge;
        const sm = window.StagebookStorage;
        if (!d || d.platform !== 'macos-native') throw new Error('Missing macos-native bridge');
        if (!sm || !sm.isDesktopManaged()) throw new Error('Missing desktop managed storage');
        if (typeof window.showDirectoryPicker !== 'function') throw new Error('showDirectoryPicker not installed');
        const actors = document.querySelectorAll('#stage g[data-entity]').length;
        if (actors < 1) throw new Error('Stage did not render actors');
        localStorage.setItem('stagebook-smoke-check', 'ok');
        if (localStorage.getItem('stagebook-smoke-check') !== 'ok') throw new Error('localStorage unavailable');
        localStorage.removeItem('stagebook-smoke-check');
        // Wait for boot() auto-init saveFolder() to finish writing manifest.json
        let storageInfo = await d.getStorageInfo();
        for (let t = 0; t < 80 && (!sm.isConnectedToManagedStorage() || !storageInfo?.hasManifest); t++) {
          await new Promise(r => setTimeout(r, 50));
          const latest = await d.getStorageInfo();
          if (latest?.hasManifest && sm.isConnectedToManagedStorage()) {
            Object.assign(storageInfo, latest);
            break;
          }
        }
        if (!sm.isConnectedToManagedStorage()) throw new Error('boot() did not auto-connect managed app storage');
        if (!storageInfo?.hasManifest) throw new Error('Managed app storage missing manifest.json');
        // Write 5 synthetic backups & an orphan media file, then verify stats + prune + deletePath
        for (let i = 1; i <= 5; i++) {
          await d.writeFile(storageInfo.dirId, 'backups/2026-01-0' + i + 'T00-00-00Z/manifest.json', btoa('{"bak":' + i + '}'));
        }
        await d.writeFile(storageInfo.dirId, 'shows/orphan-show/songs/s1/assets/unused.mp3', btoa('fake-mp3'));
        const statsBefore = await d.getStorageStats();
        if (statsBefore.backupCount < 5) throw new Error('Expected >=5 backups, got ' + statsBefore.backupCount);
        const orphans = sm.computeOrphans(statsBefore);
        if (!orphans.includes('shows/orphan-show/songs/s1/assets/unused.mp3')) throw new Error('Orphan not detected');
        const pruned = await d.pruneBackups(3);
        if (pruned.removed < 2) throw new Error('Expected >=2 backups pruned');
        await d.deletePath(storageInfo.dirId, orphans[0]);
        const statsAfter = await d.getStorageStats();
        if (sm.computeOrphans(statsAfter).length !== 0) throw new Error('Orphan still present after deletePath');
        // Test standard DesktopDirectoryHandle + path-traversal guard + saveFolder/openDirectory round-trip
        const handle = new b.DesktopDirectoryHandle(d, dirId, '', 'smoke');
        const sub = await handle.getDirectoryHandle('nested', { create: true });
        const fh = await sub.getFileHandle('hello.txt', { create: true });
        const w = await fh.createWritable();
        await w.write('Stagebook macOS OK');
        await w.close();
        const readBack = await (await (await sub.getFileHandle('hello.txt')).getFile()).text();
        if (readBack !== 'Stagebook macOS OK') throw new Error('Read mismatch: ' + readBack);
        let traversalBlocked = false;
        try { await d.readFile(dirId, '../escape.txt'); } catch (e) { traversalBlocked = true; }
        if (!traversalBlocked) throw new Error('Path traversal was not blocked');
        const projDir = await handle.getDirectoryHandle('demo-project', { create: true });
        rootDir = projDir;
        appRootDir = null;
        diskSnapshots = new Map();
        await saveFolder();
        const manifestStat = await d.statPath(dirId, 'demo-project/manifest.json');
        if (!manifestStat?.exists) throw new Error('saveFolder did not write manifest.json');
        await openDirectory(projDir);
        const dirtyAfterOpen = b.isDirty();
        // Test native Swift LAN Rehearsal Room HTTP + Auth + Range 206 + Git Sync status
        const lanStatus = await d.lanStartRoom({ port: 0, showTitle: 'Smoke Show', songTitle: 'Smoke Song', showId: 's1', songId: 'q1', libraryJson: JSON.stringify({ version: 1, shows: lib.shows }) });
        if (!lanStatus?.running || !lanStatus?.port || !lanStatus?.token) throw new Error('Native LAN room failed to start');
        const base = 'http://127.0.0.1:' + lanStatus.port;
        const unauth = await fetch(base + '/api/info?token=0000');
        if (unauth.status !== 401) throw new Error('Expected 401 on bad room token, got ' + unauth.status);
        const infoResp = await fetch(base + '/api/info?token=' + lanStatus.token);
        if (infoResp.status !== 200) throw new Error('Expected 200 on /api/info, got ' + infoResp.status);
        const infoJson = await infoResp.json();
        await d.lanStageAsset('shows/s1/songs/q1/assets/test.mp3', btoa('0123456789ABCDEF'));
        const rangeResp = await fetch(base + '/api/asset/shows/s1/songs/q1/assets/test.mp3?token=' + lanStatus.token, { headers: { Range: 'bytes=0-3' } });
        if (rangeResp.status !== 206) throw new Error('Expected 206 Range response, got ' + rangeResp.status);
        const rangeSlice = await rangeResp.text();
        if (rangeSlice !== '0123') throw new Error('Range slice mismatch: ' + rangeSlice);
        const lanStopped = await d.lanStopRoom();
        if (lanStopped?.running) throw new Error('Native LAN room did not stop');
        const gitStat = await d.gitSyncStatus();
        const updCheck = await d.checkForUpdates();
        if (!updCheck?.smokeSkipped) throw new Error('Expected update check to skip network in smoke-test');
        // Test Storage Architecture v2: chunked CAS dedup writes, stagebook://asset/ Range 206 streaming,
        // batch UTF-8 I/O, optimizer sidecar cleanup, and native streaming ZIP round-trip!
        const chunkPayload = new Uint8Array(128 * 1024);
        for (let i = 0; i < chunkPayload.length; i++) chunkPayload[i] = i & 0xff;
        const c1 = await b.writeBlobChunked(storageInfo.dirId, 'shows/cas-smoke/songs/s1/assets/a.mp3', chunkPayload, { deduplicate: true });
        const c2 = await b.writeBlobChunked(storageInfo.dirId, 'shows/cas-smoke/songs/s2/assets/b.mp3', chunkPayload, { deduplicate: true });
        if (!c1?.ok || !c2?.ok || !c2?.deduplicated) throw new Error('Expected CAS deduplication on second identical asset');
        const streamResp = await fetch(d.assetUrlBase + encodeURIComponent(storageInfo.dirId) + '/shows/cas-smoke/songs/s1/assets/a.mp3', { headers: { Range: 'bytes=10-19' } });
        if (streamResp.status !== 206) throw new Error('Expected 206 from stagebook://asset/, got ' + streamResp.status);
        const streamBytes = new Uint8Array(await streamResp.arrayBuffer());
        if (streamBytes.length !== 10 || streamBytes[0] !== 10 || streamBytes[9] !== 19) throw new Error('stagebook://asset/ range slice mismatch');
        await d.writeTextBatch(storageInfo.dirId, [{ relPath: 'shows/cas-smoke/batch.json', text: '{"batch":true}' }]);
        const batchBack = await d.readTextBatch(storageInfo.dirId, ['shows/cas-smoke/batch.json']);
        if (batchBack?.files?.['shows/cas-smoke/batch.json'] !== '{"batch":true}') throw new Error('Batch text round-trip mismatch');
        await d.writeFile(storageInfo.dirId, 'shows/cas-smoke/songs/s1/assets/a.mp3.stagebook.js', btoa('old-sidecar'));
        const optRes = await d.deduplicateStorage();
        if (optRes.removedSidecars < 1) throw new Error('Optimizer did not remove legacy sidecar');
        const v2Stats = await d.getStorageStats();
        if (v2Stats.engine !== 'native-cas-streaming' || v2Stats.savedByDedupBytes < chunkPayload.length) throw new Error('Expected CAS dedup savings in stats');
        const smokeZipPath = tmpPath + '/smoke-native.zip';
        const zipExp = await d.exportNativeZip({
          suggestedName: 'smoke-native.zip',
          smokeOutputPath: smokeZipPath,
          textEntries: [{ arcPath: 'hello.json', text: '{"zip":"native-ok"}' }],
          diskEntries: [{ arcPath: 'media/a.mp3', dirId: storageInfo.dirId, relPath: 'shows/cas-smoke/songs/s1/assets/a.mp3' }]
        });
        if (!zipExp?.saved) throw new Error('Native streaming ZIP export failed');
        const zipExt = await d.extractZipByPath(smokeZipPath);
        const zipRead = await d.readTextBatch(zipExt.dirId, ['hello.json']);
        if (zipRead?.files?.['hello.json'] !== '{"zip":"native-ok"}') throw new Error('Native ZIP round-trip text mismatch');
        const zipMediaSize = await d.statFileSize(zipExt.dirId, 'media/a.mp3');
        if (zipMediaSize !== chunkPayload.length) throw new Error('Native ZIP round-trip media size mismatch');
        await d.releaseTempDirectory(zipExt.dirId);
        return {
          ok: true,
          platform: d.platform,
          version: d.version,
          actors,
          managedStorageReady: storageInfo.hasManifest,
          backupsPruned: pruned.removed,
          orphansCleaned: orphans.length,
          readBack,
          traversalBlocked,
          manifestSaved: manifestStat.exists,
          dirtyAfterOpen,
          lanRoomVerified: infoJson.ok === true && rangeSlice === '0123',
          gitAvailable: Boolean(gitStat?.gitAvailable),
          updaterBridgeReady: Boolean(window.StagebookUpdater && updCheck.smokeSkipped),
          storageV2Verified: Boolean(c2.deduplicated && streamResp.status === 206 && optRes.removedSidecars >= 1 && v2Stats.savedByDedupBytes >= chunkPayload.length && zipMediaSize === chunkPayload.length),
          origin: location.origin
        };
        } catch (err) {
          return { ok: false, error: String(err && err.message || err), stack: String(err && err.stack || '') };
        }
        """
        webView.callAsyncJavaScript(script, arguments: ["dirId": dirId, "tmpPath": tmpDir.path], in: nil, in: .page) { [weak self] result in
            try? FileManager.default.removeItem(at: tmpDir)
            if let storageDir = self?.smokeStorageDir {
                try? FileManager.default.removeItem(at: storageDir)
            }
            switch result {
            case .success(let value):
                let obj: Any = value
                if JSONSerialization.isValidJSONObject(obj),
                   let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]),
                   let text = String(data: data, encoding: .utf8) {
                    print(text)
                }
                if let dict = value as? [String: Any], (dict["ok"] as? Bool) == true {
                    exit(0)
                }
                fputs("SMOKE TEST RETURNED FAILURE\n", stderr)
                exit(1)
            case .failure(let error):
                fputs("SMOKE TEST FAILED: \(error.localizedDescription)\n", stderr)
                exit(1)
            }
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
