import AppKit
class Handler: NSObject, NSTextFieldDelegate {
  func controlTextDidChange(_ notification: Notification) {
    let field = notification.object as! NSTextField
    try? field.stringValue.write(toFile: CommandLine.arguments[1], atomically: true, encoding: .utf8)
  }
}
let app = NSApplication.shared
app.setActivationPolicy(.regular)
app.mainMenu = NSMenu()
let appItem = NSMenuItem()
app.mainMenu?.addItem(appItem)
appItem.submenu = NSMenu(title: "MossBench")
let edit = NSMenu(title: "Edit")
let item = NSMenuItem()
app.mainMenu?.addItem(item)
item.submenu = edit
edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
app.finishLaunching()
let window = NSWindow(contentRect:NSRect(x:240,y:240,width:700,height:360),styleMask:[.titled,.closable],backing:.buffered,defer:false)
window.title = "Moss native control test"
let field = NSTextField(frame:NSRect(x:60,y:170,width:580,height:40))
field.setAccessibilityLabel("Moss migration input")
field.placeholderString = "Moss migration input"
let handler = Handler(); field.delegate = handler
window.contentView?.addSubview(field)
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps:true)
app.run()
