import AppKit
import Darwin
import ScreenCaptureKit

struct NameQuery: Decodable {
  let name: String
  let bundleIDs: [String]
}

struct PreviewQuery: Decodable {
  let bundleID: String
  let pid: pid_t
  let windowID: CGWindowID
  let width: Int
  let height: Int
}

// Stage Manager can transform the window server's bounds to a thumbnail.
// Capture only the independently composited window that the driver just read.
@MainActor func preview(_ query: PreviewQuery) async -> Data? {
  // Initialize the WindowServer connection before constructing the filter.
  NSApplication.shared.setActivationPolicy(.prohibited)
  guard !NSScreen.screens.isEmpty, CGPreflightScreenCaptureAccess(), (1...1440).contains(query.width),
        (1...1440).contains(query.height),
        let content = try? await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false),
        let window = content.windows.first(where: {
          $0.windowID == query.windowID && $0.owningApplication?.processID == query.pid &&
          $0.owningApplication?.bundleIdentifier == query.bundleID
        }), !window.frame.isEmpty, !window.frame.isInfinite else { return nil }
  let filter = SCContentFilter(desktopIndependentWindow: window)
  let config = SCStreamConfiguration()
  config.width = query.width
  config.height = query.height
  config.ignoreShadowsSingleWindow = true
  if #available(macOS 14.2, *) { config.includeChildWindows = false }
  config.showsCursor = false
  guard let image = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config),
        let bytes = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.85]),
        bytes.count <= 3 * 1024 * 1024 else { return nil }
  return try? JSONSerialization.data(withJSONObject: [
    "data": bytes.base64EncodedString(), "width": image.width, "height": image.height
  ])
}

// Launch Services may return an English name even when Finder shows a
// localized one. Restrict matches to the apps already discovered by Cua.
func matchingApps(_ query: NameQuery) -> Data {
  let running = NSWorkspace.shared.runningApplications
  let matches = query.bundleIDs.filter { id in
    if running.contains(where: { $0.bundleIdentifier == id && $0.localizedName == query.name }) { return true }
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id),
          let bundle = Bundle(url: url), bundle.bundleIdentifier == id else { return false }
    let keys = ["CFBundleDisplayName", "CFBundleName"]
    if keys.contains(where: { bundle.object(forInfoDictionaryKey: $0) as? String == query.name }) { return true }
    var languages = Locale.preferredLanguages
    if query.name.unicodeScalars.contains(where: { (0x4e00...0x9fff).contains($0.value) }) {
      languages += ["zh-Hans", "zh-Hant"]
    }
    for lang in Set(languages.flatMap({ Bundle.preferredLocalizations(from: bundle.localizations, forPreferences: [$0]).prefix(1) })) {
      guard let file = bundle.url(forResource: "InfoPlist", withExtension: "strings", subdirectory: nil, localization: lang),
            let data = try? Data(contentsOf: file),
            let strings = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any] else { continue }
      if keys.contains(where: { strings[$0] as? String == query.name }) { return true }
    }
    return false
  }
  return try! JSONSerialization.data(withJSONObject: matches)
}

func lookup(_ bundleID: String) -> Data {
  let matches = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
    .filter { !$0.isTerminated }
  // NSRunningApplication.launchDate is nil for some system apps, including Finder.
  var info = proc_bsdinfo()
  let size = Int32(MemoryLayout<proc_bsdinfo>.size)
  guard matches.count == 1, let app = matches.first,
        app.bundleIdentifier == bundleID, app.processIdentifier > 0,
        let executable = app.executableURL,
        proc_pidinfo(app.processIdentifier, PROC_PIDTBSDINFO, 0, &info, size) == size,
        info.pbi_start_tvsec > 0, !app.isTerminated else {
    return Data("null".utf8)
  }
  let identity: [String: Any] = [
    "pid": Int(app.processIdentifier),
    "started": info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec,
    "executable": executable.resolvingSymlinksInPath().path
  ]
  return try! JSONSerialization.data(withJSONObject: identity)
}

// Keep AppKit's main run loop responsive to launch and termination events.
// Only reuse the process. Re-enumerate applications for every request.
DispatchQueue.global().async {
  while let line = readLine() {
    let data = Data(line.utf8)
    if let query = try? JSONDecoder().decode(PreviewQuery.self, from: data) {
      Task {
        var result = await preview(query) ?? Data("null".utf8)
        result.append(10)
        FileHandle.standardOutput.write(result)
      }
      continue
    }
    DispatchQueue.main.sync {
      var output: Data
      if let bundle = try? JSONDecoder().decode(String.self, from: data) { output = lookup(bundle) }
      else if let query = try? JSONDecoder().decode(NameQuery.self, from: data) { output = matchingApps(query) }
      else { exit(2) }
      output.append(10)
      FileHandle.standardOutput.write(output)
    }
  }
  exit(0)
}
RunLoop.main.run()
