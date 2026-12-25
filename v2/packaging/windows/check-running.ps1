# Opens the packaged app, closes its window, and checks that it keeps running and comes back when opened again.
param([string]$App = "release/HQ 2 Preview-win32-x64/HQ 2 Preview.exe", [string]$Shots = "test-results/packaged")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
New-Item -ItemType Directory -Force $Shots | Out-Null

function Save-Screen([string]$name) {
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  $graphics = [System.Drawing.Graphics]::FromImage($image)
  try { $graphics.CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size) }
  catch { Write-Warning "No screenshot for ${name}: $_" }
  $image.Save((Join-Path (Resolve-Path $Shots) "$name.png"))
  $graphics.Dispose(); $image.Dispose()
}
function Wait-Window($process, [bool]$shown, [string]$problem) {
  foreach ($i in 1..60) {
    $process.Refresh()
    if ($process.HasExited) { throw "HQ 2 stopped (exit $($process.ExitCode)). $problem" }
    if (($process.MainWindowHandle -ne 0) -eq $shown) { return }
    Start-Sleep -Milliseconds 500
  }
  Save-Screen 'problem'
  throw $problem
}

$running = Start-Process $App -PassThru
try {
  Wait-Window $running $true 'No window appeared after launch.'
  Start-Sleep 15
  Save-Screen 'open'
  if (!$running.CloseMainWindow()) { throw 'The window did not take the close request.' }
  Wait-Window $running $false 'The window stayed open after it was closed.'
  Start-Sleep 5
  Save-Screen 'closed'
  $running.Refresh()
  if ($running.HasExited) { throw 'HQ 2 quit when its window closed.' }
  Start-Process $App
  Wait-Window $running $true 'Opening HQ 2 again did not bring its window back.'
  Start-Sleep 3
  Save-Screen 'reopened'
  Write-Output 'HQ 2 kept running with its window closed, and came back when opened again.'
} finally {
  Get-Process -Name 'HQ 2 Preview' -ErrorAction SilentlyContinue | Stop-Process -Force
}
