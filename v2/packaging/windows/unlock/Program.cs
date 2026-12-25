using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Security.Credentials.UI;

namespace HQ
{
    // Asks Windows Hello (face, fingerprint or PIN) to confirm the person at this PC. The Mac app uses
    // electron/TerminalUnlock.swift for the same job, with the same exit codes: 0 approved, 1 declined, 2 unavailable.
    // Only a fixed purpose and the app window's handle cross this boundary. No credentials or account identifiers.
    internal static class Program
    {
        [ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
        private interface IUserConsentVerifierInterop
        {
            IAsyncOperation<UserConsentVerificationResult> RequestVerificationForWindowAsync(
                IntPtr window, [MarshalAs(UnmanagedType.HString)] string message, [In] ref Guid riid);
        }

        // The interface id of IAsyncOperation<UserConsentVerificationResult>, which Windows derives from its type name.
        private static readonly Guid ResultKind = new Guid("fd596ffd-2318-558f-9dbe-d21df43764a5");

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                if (args.Length != 2 || !(Reason(args[0]) is string reason)) return 2;
                if (!ulong.TryParse(args[1], NumberStyles.None, CultureInfo.InvariantCulture, out var window) || window == 0)
                    return 2;
                return Task.Run(() => AskAsync(reason, new IntPtr(unchecked((long)window)))).GetAwaiter().GetResult();
            }
            catch
            {
                return 2;
            }
        }

        private static string? Reason(string scope)
        {
            switch (scope)
            {
                case "terminal": return "Unlock Terminal in HQ Bot";
                case "reveal": return "Reveal one saved value in HQ Bot";
                case "deviceAccess": return "Allow Bots on this gateway to use the selected services on this PC";
                case "vault": return "Change password access in HQ Bot";
                case "management": return "Request OpenClaw management access on this PC";
                case "gatewayEdit": return "Approve a sensitive OpenClaw change in HQ Bot";
                case "phone": return "Approve a phone service change in HQ Bot";
                default: return null;
            }
        }

        private static async Task<int> AskAsync(string reason, IntPtr window)
        {
            if (await UserConsentVerifier.CheckAvailabilityAsync() != UserConsentVerifierAvailability.Available) return 2;
            var factory = (IUserConsentVerifierInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(UserConsentVerifier));
            var kind = ResultKind;
            switch (await factory.RequestVerificationForWindowAsync(window, reason, ref kind))
            {
                case UserConsentVerificationResult.Verified: return 0;
                case UserConsentVerificationResult.Canceled:
                case UserConsentVerificationResult.RetriesExhausted: return 1;
                default: return 2;
            }
        }
    }
}
