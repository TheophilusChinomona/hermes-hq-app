// The Windows stand-in for the Hermes command, in place of the shell script in fixture.ts.
// Compiled by the .NET Framework that comes with Windows. The gateway port is in hermes.port beside it.
using System;
using System.IO;

static class HermesFixture {
  static int Main(string[] args) {
    var port = File.ReadAllText(Path.ChangeExtension(typeof(HermesFixture).Assembly.Location, ".port"));
    var profile = args.Length > 1 ? args[1] : "";
    var command = args.Length > 2 ? args[2] : "";
    if (command == "gateway" && args.Length > 3 && args[3] == "tickets") {
      Say("{'type':'hello','protocol':1,'endpoint':{'api_origin':'http://127.0.0.1:" + port + "','profile_id':'" + profile + "','instance_id':'test'}}");
      Console.In.ReadLine();
      Say("{'ok':true,'id':1,'ticket':'fixture-" + profile + "'}");
      return 0;
    }
    if (command == "setup") {
      Console.Out.WriteLine("Interactive test on profile " + profile);
      Console.Out.WriteLine("Accepted " + Console.In.ReadLine());
      return 0;
    }
    Say("{'url':'ws://127.0.0.1:" + port + "/" + profile + "','protocols':['hermes-gateway-v1'],'instance_id':'test','profile_id':'" + profile + "'}");
    return 0;
  }
  static void Say(string json) {
    Console.Out.WriteLine(json.Replace('\'', '"'));
    Console.Out.Flush();
  }
}
