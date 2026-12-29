import AppKit
import Darwin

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
    guard let bundle = try? JSONDecoder().decode(String.self, from: Data(line.utf8)) else { exit(2) }
    DispatchQueue.main.sync {
      var output = lookup(bundle)
      output.append(10)
      FileHandle.standardOutput.write(output)
    }
  }
  exit(0)
}
RunLoop.main.run()
