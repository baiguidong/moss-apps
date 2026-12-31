// A UWP frame can be owned by ApplicationFrameHost. Its CoreWindow child
// belongs to the packaged app. Read that process's OS-assigned identity.
export const packagedWindowProbe = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class MossPackagedWindows {
  public sealed class Window {
    public long hwnd;
    public string aumid;
  }
  delegate bool Visit(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int length);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr process, ref uint length, StringBuilder id);

  static string Identity(int pid) {
    var process = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
    if (process == IntPtr.Zero) return null;
    try {
      uint length = 0;
      if (GetApplicationUserModelId(process, ref length, null) != 122 || length == 0) return null;
      var id = new StringBuilder((int)length);
      return GetApplicationUserModelId(process, ref length, id) == 0 ? id.ToString() : null;
    } finally { CloseHandle(process); }
  }
  static string ClassName(IntPtr hwnd) {
    var name = new StringBuilder(256);
    GetClassName(hwnd, name, name.Capacity);
    return name.ToString();
  }
  public static Dictionary<int,List<Window>> Read(int targetPid) {
    var windows = new Dictionary<int,List<Window>>();
    EnumWindows((hwnd, unused) => {
      if (!IsWindowVisible(hwnd)) return true;
      int owner;
      GetWindowThreadProcessId(hwnd, out owner);
      if (targetPid != 0 && owner != targetPid) return true;
      string id = Identity(owner);
      if (id == null && ClassName(hwnd) == "ApplicationFrameWindow") {
        var identities = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        EnumChildWindows(hwnd, (child, data) => {
          if (ClassName(child) == "Windows.UI.Core.CoreWindow") {
            int pid;
            GetWindowThreadProcessId(child, out pid);
            identities.Add(Identity(pid));
          }
          return true;
        }, IntPtr.Zero);
        if (identities.Count == 1) foreach (var identity in identities) id = identity;
      }
      if (id != null) {
        if (!windows.ContainsKey(owner)) windows.Add(owner, new List<Window>());
        windows[owner].Add(new Window { hwnd = hwnd.ToInt64(), aumid = id });
      }
      return true;
    }, IntPtr.Zero);
    return windows;
  }
}
'@
`;
