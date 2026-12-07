import Cocoa
import WebKit
import UniformTypeIdentifiers

// MARK: - Path & File Registry

final class DesktopFileRegistry {
    private var directories: [String: URL] = [:]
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
        for (existingId, existingURL) in directories where existingURL.path == canonical.path {
            return ["id": existingId, "name": canonical.lastPathComponent, "path": canonical.path]
        }
        let id = UUID().uuidString.lowercased()
        directories[id] = canonical
        return ["id": id, "name": canonical.lastPathComponent, "path": canonical.path]
    }

    func directoryURL(for id: String) -> URL? {
        directories[id]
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
        guard let root = directories[dirId] else {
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
        var totalBytes = 0
        var jsonBytes = 0
        var audioBytes = 0
        var audioCount = 0
        var mediaBytes = 0
        var mediaCount = 0
        var backupBytes = 0
        var backupCount = 0
        var otherBytes = 0
        var shows: [String: [String: Int]] = [:]
        var allPaths: [String] = []

        let audioExts: Set<String> = ["mp3", "m4a", "wav", "ogg", "aac"]
        let mediaExts: Set<String> = ["mp4", "webm", "mov", "jpg", "jpeg", "png", "webp"]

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
                let size = vals?.fileSize ?? 0
                totalBytes += size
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
                if ext == "json" {
                    jsonBytes += size
                } else if audioExts.contains(ext) {
                    audioBytes += size
                    audioCount += 1
                    if let sid = showId {
                        var entry = shows[sid] ?? ["bytes": 0, "files": 0, "mediaBytes": 0]
                        entry["mediaBytes"] = (entry["mediaBytes"] ?? 0) + size
                        shows[sid] = entry
                    }
                } else if mediaExts.contains(ext) {
                    mediaBytes += size
                    mediaCount += 1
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
        return [
            "path": info["path"] as? String ?? root.path,
            "defaultPath": info["defaultPath"] as? String ?? defaultStorageURL().path,
            "isDefault": info["isDefault"] as? Bool ?? true,
            "totalBytes": totalBytes,
            "jsonBytes": jsonBytes,
            "audioBytes": audioBytes,
            "audioCount": audioCount,
            "mediaBytes": mediaBytes,
            "mediaCount": mediaCount,
            "backupBytes": backupBytes,
            "backupCount": backupCount,
            "otherBytes": otherBytes,
            "shows": shows,
            "allPaths": allPaths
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

// MARK: - Custom Offline Scheme Handler (stagebook://app/Stagebook.html)

final class StagebookSchemeHandler: NSObject, WKURLSchemeHandler {
    private let resourceRoot: URL

    init(resourceRoot: URL) {
        self.resourceRoot = resourceRoot.resolvingSymlinksInPath().standardizedFileURL
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorBadURL))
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
        let mime: String
        switch fileURL.pathExtension.lowercased() {
        case "html", "htm": mime = "text/html; charset=utf-8"
        case "js": mime = "application/javascript; charset=utf-8"
        case "css": mime = "text/css; charset=utf-8"
        case "json": mime = "application/json; charset=utf-8"
        case "svg": mime = "image/svg+xml"
        case "png": mime = "image/png"
        case "mp3": mime = "audio/mpeg"
        default: mime = "application/octet-stream"
        }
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

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

// MARK: - Main Application Delegate

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private let smokeTestMode = CommandLine.arguments.contains("--smoke-test")
    private let smokeStorageDir: URL?
    private let registry: DesktopFileRegistry
    private var recentMenu: NSMenu!
    private var revealMenuItem: NSMenuItem?

    private var isDirty = false
    private var connectedFolderId: String?
    private var webReady = false
    private var pendingOpenURLs: [URL] = []
    private var allowingClose = false
    private var pendingQuitAfterClose = false
    private var activeDownloads: [WKDownload: URL] = [:]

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
        config.setURLSchemeHandler(StagebookSchemeHandler(resourceRoot: resourceRoot), forURLScheme: "stagebook")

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
            pickDirectory: () => invoke('pickDirectory'),
            openDirectoryByPath: (path) => invoke('openDirectoryByPath', { path }),
            openZipFile: () => invoke('openZipFile'),
            listDirectory: (dirId, relPath) => invoke('listDirectory', { dirId, relPath: relPath || '' }),
            statPath: (dirId, relPath) => invoke('statPath', { dirId, relPath: relPath || '' }),
            readFile: (dirId, relPath) => invoke('readFile', { dirId, relPath }),
            writeFile: (dirId, relPath, base64) => invoke('writeFile', { dirId, relPath, base64 }),
            mkdir: (dirId, relPath) => invoke('mkdir', { dirId, relPath }),
            deletePath: (dirId, relPath) => invoke('deletePath', { dirId, relPath }),
            getStorageInfo: () => invoke('getStorageInfo'),
            getStorageStats: () => invoke('getStorageStats'),
            pruneBackups: (keepCount) => invoke('pruneBackups', { keepCount }),
            changeStorageLocation: () => invoke('changeStorageLocation'),
            resetStorageLocation: () => invoke('resetStorageLocation'),
            revealStorage: () => invoke('revealStorage'),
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
        } else if url.pathExtension.lowercased() == "zip", let data = try? Data(contentsOf: url) {
            emitToWeb([
                "type": "open-zip-payload",
                "name": url.lastPathComponent,
                "base64": data.base64EncodedString()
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
            replyHandler(registry.getStorageStats(), nil)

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
          origin: location.origin
        };
        } catch (err) {
          return { ok: false, error: String(err && err.message || err), stack: String(err && err.stack || '') };
        }
        """
        webView.callAsyncJavaScript(script, arguments: ["dirId": dirId], in: nil, in: .page) { [weak self] result in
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
