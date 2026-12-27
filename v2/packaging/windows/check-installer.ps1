# On a throwaway test machine only: it trusts a made-up certificate and points gethqapp.com at this PC.
# Installs a signed build, lets it update itself to the next version, then uninstalls it.
param([ValidateSet('x64','arm64')][string]$Arch = 'x64')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type -Namespace HQ -Name Mouse -MemberDefinition @'
[DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, System.UIntPtr extra);
public static void Click(int x, int y) {
  SetCursorPos(x, y);
  mouse_event(2, 0, 0, 0, System.UIntPtr.Zero);
  mouse_event(4, 0, 0, 0, System.UIntPtr.Zero);
}
'@
$name = 'HQ 2 Preview'
$app = "$env:LOCALAPPDATA\Programs\$name\$name.exe"
$link = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\$name.lnk"
$shots = New-Item -ItemType Directory -Force 'test-results/installer'

function Save-Screen([string]$file) {
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  $graphics = [System.Drawing.Graphics]::FromImage($image)
  try { $graphics.CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size) } catch { Write-Warning "$_" }
  $image.Save("$shots\$file.png"); $graphics.Dispose(); $image.Dispose()
}
function Wait-For([int]$seconds, [string]$problem, [scriptblock]$ready) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) {
    $found = & $ready
    if ($found) { return $found }
    Start-Sleep -Milliseconds 500
  }
  Save-Screen 'problem'
  throw $problem
}
function Installed-Version { if (Test-Path $app) { (Get-Item $app).VersionInfo.ProductVersion } }
function Running { Get-Process -Name $name -ErrorAction SilentlyContinue }
function Run-Setup([string]$file) {
  $setup = Start-Process $file "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=`"$shots\setup.log`"" -PassThru -Wait
  if ($setup.ExitCode) { throw "The installer stopped with $($setup.ExitCode)." }
}

# Sign with a made-up publisher this machine trusts.
$password = ConvertTo-SecureString 'test' -AsPlainText -Force
function New-Trusted([hashtable]$options, [string]$file) {
  $made = New-SelfSignedCertificate -CertStoreLocation Cert:\CurrentUser\My @options
  Export-PfxCertificate $made -FilePath $file -Password $password | Out-Null
  Import-PfxCertificate $file -CertStoreLocation Cert:\LocalMachine\Root -Password $password | Out-Null
  $made
}
$temp = $env:RUNNER_TEMP
$publisher = New-Trusted @{ Subject = 'CN=HQ Test Publisher'; Type = 'CodeSigningCert' } "$temp\publisher.pfx"
New-Trusted @{ Subject = 'CN=gethqapp.com'; DnsName = 'gethqapp.com' } "$temp\site.pfx" | Out-Null
$signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1
$env:HQ_WINDOWS_SIGN = '"' + $signtool.FullName + '" sign /q /fd sha256 /sha1 ' + $publisher.Thumbprint + ' $f'

$first = (Get-Content scripts/beta.json | ConvertFrom-Json).version
$parts = $first.Split('.')
$second = "$($parts[0]).$($parts[1]).$([int]$parts[2] + 1)"
foreach ($version in $first, $second) {
  Set-Content scripts/beta.json "{`"version`":`"$version`"}"
  node scripts/package-windows.mjs --arch=$Arch --installer
  if ($LASTEXITCODE) { throw "Could not package $version." }
}
Set-Content scripts/beta.json "{`"version`":`"$first`"}"

Run-Setup "release\HQ-2-Preview-$first-$Arch-setup.exe"
if ((Installed-Version) -ne $first) { throw "Installed $(Installed-Version), expected $first." }
if (!(Test-Path $link)) { throw 'There is no Start menu shortcut.' }
Write-Output "Installed $first."

Add-Content "$env:SystemRoot\System32\drivers\etc\hosts" "`n127.0.0.1 gethqapp.com"
$node = (Get-Command node).Source
$feed = Start-Process $node "packaging/windows/feed.mjs release/HQ-2-Preview-$second-$Arch-setup.exe $temp\site.pfx" -PassThru `
  -RedirectStandardOutput "$shots\feed.log" -RedirectStandardError "$shots\feed-errors.log"
try {
  Start-Process $app
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $element = [System.Windows.Automation.AutomationElement]
  $named = [System.Windows.Automation.PropertyCondition]::new($element::NameProperty, 'Restart and Install')
  $button = Wait-For 180 'HQ 2 never offered the update.' {
    $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $named)
  }
  Save-Screen 'offer'
  $old = (Running).Id
  # Windows does not let another program press this dialog's buttons by name, so click where it is.
  $place = $button.Current.BoundingRectangle
  [HQ.Mouse]::Click([int]($place.X + $place.Width / 2), [int]($place.Y + $place.Height / 2))
  Wait-For 180 'The update was not installed.' { (Installed-Version) -eq $second } | Out-Null
  Wait-For 120 'HQ 2 did not open again after updating.' { Running | Where-Object { $_.Id -notin $old -and $_.MainWindowHandle -ne 0 } } | Out-Null
  Start-Sleep 5
  Save-Screen 'updated'
  Write-Output "Updated itself from $first to $second and opened again."

  # Installing over a running copy has to close it, including when it only runs near the clock.
  (Running | Where-Object { $_.MainWindowHandle -ne 0 }).CloseMainWindow() | Out-Null
  Start-Sleep 5
  if (!(Running)) { throw 'HQ 2 quit when its window closed.' }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  Run-Setup "release\HQ-2-Preview-$second-$Arch-setup.exe"
  Write-Output "Installed over a running copy in $([int]$clock.Elapsed.TotalSeconds) seconds."
  if (Running) { throw 'The old copy is still running after installing over it.' }

  Start-Process $app
  Wait-For 60 'HQ 2 did not open.' { Running | Where-Object { $_.MainWindowHandle -ne 0 } } | Out-Null
  Start-Process "$env:LOCALAPPDATA\Programs\$name\unins000.exe" '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait
  Wait-For 60 'Files were left behind after uninstalling.' { !(Test-Path $app) } | Out-Null
  if (Running) { throw 'HQ 2 is still running after uninstalling.' }
  if (Test-Path $link) { throw 'The Start menu shortcut was left behind.' }
  if (Test-Path 'HKCU:\Software\Classes\hermes') { throw 'hermes:// links still open the removed app.' }
  Write-Output 'Uninstalled cleanly.'
} finally {
  Stop-Process -Id $feed.Id -Force -ErrorAction SilentlyContinue
  Running | Stop-Process -Force
  Get-Content "$shots\feed.log", "$shots\feed-errors.log" -ErrorAction SilentlyContinue
}
