# On a throwaway test machine only: it trusts a made-up certificate and puts a stand-in for Hermes on the PATH.
# Installs HQ 2 as a Microsoft Store style package and reports what works. It fails only when it can't find out.
param([switch]$RealHermes, [string]$Arch = 'x64')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$name = 'HQ 2 Preview'
$shots = New-Item -ItemType Directory -Force 'test-results/store'
$home2 = "$env:LOCALAPPDATA\hermes"
New-Item -ItemType Directory -Force C:\hqprobe | Out-Null
$report = [ordered]@{}
function Note([string]$key, $value) { $report[$key] = $value; Write-Output "$key = $($value | ConvertTo-Json -Compress -Depth 5)" }
function Save-Screen([string]$file) {
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  $graphics = [System.Drawing.Graphics]::FromImage($image)
  try { $graphics.CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size) } catch { Write-Warning "$_" }
  $image.Save("$shots\$file.png")
  # A small copy goes in the log, which can be read where the saved pictures can't.
  $small = New-Object System.Drawing.Bitmap $image, 960, ([int](960 * $area.Height / $area.Width))
  $memory = New-Object IO.MemoryStream
  $small.Save($memory, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  Write-Host "PICTURE $file $([Convert]::ToBase64String($memory.ToArray()))"
  $small.Dispose(); $graphics.Dispose(); $image.Dispose()
}
function Wait-For([int]$seconds, [scriptblock]$ready) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) { $found = & $ready; if ($found) { return $found }; Start-Sleep -Milliseconds 500 }
}
function Running { Get-Process -Name $name -ErrorAction SilentlyContinue }
function Shown { Running | Where-Object { $_.MainWindowHandle -ne 0 } }
function Tree([string]$root) {
  if (Test-Path $root) { @(Get-ChildItem $root -Recurse -File | Select-Object -First 80 | ForEach-Object { $_.FullName.Substring($root.Length + 1) }) } else { @() }
}

function Tree2([string]$root) {
  @(Get-ChildItem $root -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\(hermes-agent|tools|node_modules|\.git)\\' } | ForEach-Object { $_.FullName.Substring($root.Length + 1) })
}
if ($RealHermes) {
  Invoke-WebRequest https://raw.githubusercontent.com/NousResearch/hermes-agent/main/scripts/install.ps1 -OutFile "$env:RUNNER_TEMP\install-hermes.ps1"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:RUNNER_TEMP\install-hermes.ps1" -NonInteractive -SkipBrowser -SkipComputerUse -NoGatewayService 2>&1 | Select-Object -Last 25
  Note 'realHermesInstalled' (Test-Path "$home2\hermes-agent\hermes_constants.py")
  $before = Tree2 $home2
} else {
# The stand-in, in a folder every program already searches.
powershell.exe -NoProfile -Command "Add-Type -TypeDefinition (Get-Content -Raw packaging/windows/store/hermes.cs) -OutputAssembly C:\Windows\hermes.exe -OutputType ConsoleApplication"
powershell.exe -NoProfile -Command "Add-Type -TypeDefinition (Get-Content -Raw packaging/windows/store/launch.cs) -OutputAssembly C:\Windows\hqlaunch.exe -OutputType ConsoleApplication"
if (!(Test-Path C:\Windows\hermes.exe) -or !(Test-Path C:\Windows\hqlaunch.exe)) { throw 'The stand-in did not compile.' }
New-Item -ItemType Directory -Force $home2 | Out-Null
Set-Content "$home2\config.yaml" "model: test"
Set-Content "$home2\state.json" "before"
}

# A plain Electron beside HQ, for what HQ itself has no way to report.
$probe = 'release/probe'
if (!(Test-Path node_modules/electron/dist)) { npx install-electron }
Copy-Item node_modules/electron/dist $probe -Recurse
New-Item -ItemType Directory -Force "$probe/resources/app" | Out-Null
Copy-Item packaging/windows/store/probe/* "$probe/resources/app"
$package = 'release/HQ-2-Store-test.msix'
node scripts/package-store.mjs "release/$name-win32-$Arch" $package "--arch=$Arch" "--probe=$probe"
if ($LASTEXITCODE) { throw 'Could not make the package.' }

$password = ConvertTo-SecureString 'test' -AsPlainText -Force
$made = New-SelfSignedCertificate -CertStoreLocation Cert:\CurrentUser\My -Subject 'CN=HQ Test Publisher' -Type CodeSigningCert
Export-PfxCertificate $made -FilePath "$env:RUNNER_TEMP\store.pfx" -Password $password | Out-Null
Import-PfxCertificate "$env:RUNNER_TEMP\store.pfx" -CertStoreLocation Cert:\LocalMachine\Root -Password $password | Out-Null
$signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1
& $signtool.FullName sign /q /fd sha256 /sha1 $made.Thumbprint $package
if ($LASTEXITCODE) { throw 'Could not sign the package.' }
powershell.exe -NoProfile -Command "Add-AppxPackage '$((Resolve-Path $package).Path)'"
$installed = powershell.exe -NoProfile -Command "(Get-AppxPackage HQTest.HQ2Preview).PackageFamilyName"
if (!$installed) { throw 'The package did not install.' }
$private = "$env:LOCALAPPDATA\Packages\$installed\LocalCache"
Note 'windows' ([Environment]::OSVersion.Version.ToString())
Note 'installed' $installed

# Alerts, Windows Hello, PowerShell and sealed storage.
Start-Process "shell:AppsFolder\$installed!Probe"
if (Wait-For 90 { Test-Path C:\hqprobe\probe.json }) { Start-Sleep 1; Note 'probe' (Get-Content -Raw C:\hqprobe\probe.json | ConvertFrom-Json) }
else { Note 'probe' 'no answer' }
Save-Screen 'probe'
Start-Sleep 5

# Which ways of starting a program leave its new folders and registry keys where everything else can see them?
foreach ($label in 'plain', 'policy1', 'policy2', 'policy4', 'system') {
  foreach ($one in $label, "$label-child") {
    Note "mark-$one" "folder real=$(Test-Path "$env:APPDATA\hqmark-$one") private=$(Test-Path "$private\Roaming\hqmark-$one"), registry real=$(Test-Path "HKCU:\Software\HQMark-$one")"
  }
}

function Gateways { @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'gateway' -and $_.Name -match 'python|hermes' }) }
# Presses a button in HQ's window the way a screen reader does.
function Press([string]$label) {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $window = Shown | Select-Object -First 1
  if (!$window) { return $false }
  $page = [System.Windows.Automation.AutomationElement]::FromHandle($window.MainWindowHandle)
  $kind = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty), ([System.Windows.Automation.ControlType]::Button)
  $button = $page.FindAll([System.Windows.Automation.TreeScope]::Descendants, $kind) |
    Where-Object { $_.Current.Name -like "$label*" } | Select-Object -First 1
  if (!$button) { return $false }
  $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  return $true
}

# HQ itself.
Start-Process "shell:AppsFolder\$installed!HQ"
Note 'hqOpens' ([bool](Wait-For 90 { Shown }))
Start-Sleep 25
Save-Screen 'open'
if ($RealHermes) {
  Note 'gatewaysBefore' (Gateways).Count
  Note 'startPressed' ([bool](Wait-For 40 { Press 'Start Hermes' }))
  Note 'gatewayRuns' ([bool](Wait-For 90 { Test-Path "$home2\gateway_state.json" }))
  Start-Sleep 20
  Note 'gatewayCommands' @(Gateways | ForEach-Object { "$($_.CommandLine)" })
  Save-Screen 'real-hermes'
  Note 'realNewFiles' @(Tree2 $home2 | Where-Object { $_ -notin $before } | Select-Object -First 60)
  Note 'realPrivateFiles' (Tree2 "$private\Local\hermes")
  Get-ChildItem "$private\Roaming\HQ 2 Preview Desktop\logs" -File -ErrorAction SilentlyContinue | ForEach-Object { Write-Output "--- $($_.Name)"; Get-Content $_.FullName -Tail 40 }
  Running | Stop-Process -Force
  Start-Sleep 2
  powershell.exe -NoProfile -Command "Get-AppxPackage HQTest.HQ2Preview | Remove-AppxPackage"
  Start-Sleep 5
  Note 'realGatewaysAfterUninstall' (Gateways).Count
  return
}
Note 'hermesStarts' @(Get-Content C:\hqprobe\hermes.log -ErrorAction SilentlyContinue)
Note 'hermesRealFiles' (Tree $home2)
Note 'hermesPrivateFiles' (Tree "$private\Local\hermes")
Note 'hermesConfig' @(Get-Content "$home2\config.yaml")
Note 'hermesStateReal' @(Get-Content "$home2\state.json" -ErrorAction SilentlyContinue)
Note 'registryReal' "$(reg.exe query HKCU\Software\HQProbe 2>&1)"
Note 'registryRealChild' "$(reg.exe query HKCU\Software\HQProbeChild 2>&1)"
Note 'hqDataReal' (Test-Path "$env:APPDATA\HQ 2 Preview Desktop")
Note 'hqDataPrivate' (Test-Path "$private\Roaming\HQ 2 Preview Desktop")
Note 'ownShortcut' (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\$name.lnk")

# Now Hermes run by the person in their own terminal: does it see what HQ's Hermes wrote?
& C:\Windows\hermes.exe --version | Out-Null
Start-Sleep 2
Note 'registryRealAfterTerminal' "$(reg.exe query HKCU\Software\HQProbe 2>&1)"
Note 'hermesRealFilesAfterTerminal' (Tree $home2)

# Closing keeps it near the clock, and a hermes:// link brings it back.
$window = Shown | Select-Object -First 1
if ($window) {
  $window.CloseMainWindow() | Out-Null
  Note 'windowHides' ([bool](Wait-For 20 { !(Shown) }))
  Start-Sleep 5
  Save-Screen 'closed'
  Note 'keepsRunning' ([bool](Running))
  Start-Process 'hermes://connect?url=https%3A%2F%2Fexample.com'
  Note 'linkOpensIt' ([bool](Wait-For 30 { Shown }))
  Start-Sleep 4
  Save-Screen 'link'
}
Running | Stop-Process -Force
Get-Process hermes -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 2
powershell.exe -NoProfile -Command "Get-AppxPackage HQTest.HQ2Preview | Remove-AppxPackage"
Start-Sleep 5
Note 'afterUninstallReal' (Tree $home2)
Note 'afterUninstallPrivateFolder' (Test-Path $private)
$report | ConvertTo-Json -Depth 6 | Set-Content "$shots\report.json"
