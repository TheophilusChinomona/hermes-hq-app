// A stand-in for the Hermes command. It notes who started it, then writes the way Hermes would: new files, a new
// folder, a change to an existing file, and a registry value. "serve" is the background gateway it leaves running.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

class Hermes {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern int GetCurrentPackageFullName(ref int length, StringBuilder name);

  // "mark LABEL" leaves a new folder and registry key, then starts one child that does the same.
  static void Mark(string label) {
    string roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
    Directory.CreateDirectory(Path.Combine(roaming, "hqmark-" + label));
    File.WriteAllText(Path.Combine(roaming, "hqmark-" + label, "x.txt"), "x");
    Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@"Software\HQMark-" + label).SetValue("a", "x");
    if (label.EndsWith("-child")) return;
    var start = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, "mark " + label + "-child");
    start.UseShellExecute = false;
    start.CreateNoWindow = true;
    Process.Start(start);
  }

  static void Main(string[] args) {
    if (args.Length == 2 && args[0] == "mark") { Mark(args[1]); return; }
    int length = 512;
    var name = new StringBuilder(length);
    string package = GetCurrentPackageFullName(ref length, name) == 0 ? name.ToString() : "none";
    string role = args.Length > 0 && args[0] == "serve" ? "gateway" : "command";
    string tag = role + "-" + (package == "none" ? "outside" : "package");
    string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "hermes");
    string log = @"C:\hqprobe\hermes.log";
    try {
      File.WriteAllText(Path.Combine(home, "new-" + tag + ".txt"), "x");
      Directory.CreateDirectory(Path.Combine(home, "sessions-" + tag));
      File.WriteAllText(Path.Combine(home, "sessions-" + tag, "chat.db"), "x");
      File.AppendAllText(Path.Combine(home, "config.yaml"), "# " + tag + "\n");
      // Many programs save by writing a new file and renaming it over the old one.
      string temp = Path.Combine(home, "state-" + tag + ".tmp"), state = Path.Combine(home, "state.json");
      File.WriteAllText(temp, tag);
      File.Delete(state);
      File.Move(temp, state);
      Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@"Software\HQProbe").SetValue(tag, "x");
      File.AppendAllText(log, tag + " args=" + string.Join(" ", args) + " package=" + package + "\n");
    } catch (Exception error) { File.AppendAllText(log, tag + " error " + error.Message + "\n"); }
    if (role == "command") {
      var start = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, "serve");
      start.UseShellExecute = false;
      start.CreateNoWindow = true;
      Process.Start(start);
      Console.WriteLine("Hermes Agent v1.1.0");
      Console.WriteLine("Install directory: C:\\hqprobe\\none");
    }
  }
}
