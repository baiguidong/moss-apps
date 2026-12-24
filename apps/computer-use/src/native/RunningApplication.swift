import AppKit
import Darwin

// A new process sees current Launch Services state even when the host's
// main run loop is busy. Never pick an arbitrary instance of a bundle.
guard CommandLine.arguments.count == 2 else { exit(2) }
let bundleID = CommandLine.arguments[1]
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
  print("null")
  exit(0)
}
let identity: [String: Any] = [
  "pid": Int(app.processIdentifier),
  "started": info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec,
  "executable": executable.resolvingSymlinksInPath().path
]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: identity))
