// Starts a program with Windows' documented policy for children of a packaged app. launch.exe POLICY PROGRAM ARGUMENTS
// 1 lets the program's own children leave the package, 2 keeps them in, 4 keeps only the program itself in.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

class Launch {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Startup {
    public int cb; public string a, b, c; public int x, y, w, h, cw, ch, fill, flags; public short show, reserved;
    public IntPtr more, input, output, error;
  }
  [StructLayout(LayoutKind.Sequential)] struct StartupEx { public Startup start; public IntPtr attributes; }
  [StructLayout(LayoutKind.Sequential)] struct Info { public IntPtr process, thread; public int id, threadId; }
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, ref int value, IntPtr size, IntPtr a, IntPtr b);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CreateProcess(string app, string command, IntPtr a, IntPtr b, bool inherit, int flags, IntPtr env, string dir,
    ref StartupEx start, out Info info);

  static int Main(string[] args) {
    int policy = int.Parse(args[0]);
    var size = IntPtr.Zero;
    InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
    var start = new StartupEx();
    start.start.cb = Marshal.SizeOf(typeof(StartupEx));
    start.attributes = Marshal.AllocHGlobal(size);
    Info info;
    if (!InitializeProcThreadAttributeList(start.attributes, 1, 0, ref size) ||
        !UpdateProcThreadAttribute(start.attributes, 0, (IntPtr)0x20012, ref policy, (IntPtr)4, IntPtr.Zero, IntPtr.Zero) ||
        !CreateProcess(null, "\"" + args[1] + "\" " + string.Join(" ", args, 2, args.Length - 2), IntPtr.Zero, IntPtr.Zero, false,
          0x80000 | 0x08000000, IntPtr.Zero, null, ref start, out info)) {
      Console.Error.WriteLine(new Win32Exception(Marshal.GetLastWin32Error()).Message);
      return 1;
    }
    return 0;
  }
}
