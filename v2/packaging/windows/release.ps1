# Production only. Run on an authenticated Windows signing host, never on the test-certificate runner.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location (Resolve-Path "$PSScriptRoot/../..")
$receipt = 'release/windows-release.json'
Remove-Item $receipt -ErrorAction SilentlyContinue
if (!$IsWindows -or $PSVersionTable.PSVersion -lt [version]'7.4') { throw 'Use PowerShell 7.4+ on Windows.' }
if (!$env:HQ_WINDOWS_PUBLISHER -or $env:HQ_WINDOWS_PUBLISHER -match 'HQ Test Publisher') {
  throw 'Set HQ_WINDOWS_PUBLISHER to the exact approved Public Trust certificate subject.'
}
$account = $env:HQ_SIGNING_ACCOUNT
$profile = $env:HQ_SIGNING_PROFILE
$endpoint = $env:HQ_SIGNING_ENDPOINT
if (!$account -or !$profile -or $endpoint -notmatch '^https://[a-z0-9]+\.codesigning\.azure\.net/?$') {
  throw 'Set the Artifact Signing account, Public Trust profile and regional HTTPS endpoint.'
}
$tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" |
  Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
if (!$tool) { throw 'Install the Windows SDK SignTool.' }
$source = python -B scripts/desktop_source.py
$version = (Get-Content -Raw scripts/beta.json | ConvertFrom-Json).version
if ($source -cnotmatch '^[a-f0-9]{64}$' -or $version -notmatch '^2\.\d+\.\d+$') { throw 'Missing desktop release inputs.' }
$work = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
try {
  nuget install Microsoft.ArtifactSigning.Client -Version 1.0.151 -Source https://api.nuget.org/v3/index.json -OutputDirectory $work.FullName -NonInteractive
  $dlib = Get-ChildItem $work -Recurse -File -Filter Azure.CodeSigning.Dlib.dll |
    Where-Object { $_.Directory.Name -eq 'x64' } | Select-Object -First 1
  if (!$dlib) { throw 'Missing x64 Artifact Signing client.' }
  $metadata = Join-Path $work 'metadata.json'
  @{ Endpoint = $endpoint; CodeSigningAccountName = $account; CertificateProfileName = $profile } |
    ConvertTo-Json | Set-Content -Encoding utf8NoBOM $metadata
  $env:HQ_WINDOWS_SIGN = '"{0}" sign /fd SHA256 /tr http://timestamp.acs.microsoft.com /td SHA256 /dlib "{1}" /dmdf "{2}" $f' -f $tool.FullName, $dlib.FullName, $metadata
  npm run package:windows -- --arch=all --installer
  $windows = @{}
  foreach ($arch in 'x64','arm64') {
    $dir = "release/HQ 2 Preview-win32-$arch"
    $setup = Get-Item "release/HQ-2-Preview-$version-$arch-setup.exe"
    $app = Get-Item "$dir/HQ 2 Preview.exe"
    $binaries = Get-ChildItem $dir,"$dir/resources","$dir/resources/speech" -File |
      Where-Object { $_.Extension -in '.exe','.dll','.node' -and $_.Name -notin 'd3dcompiler_47.dll','dxil.dll' }
    foreach ($file in @($setup) + @($binaries)) {
      & $tool.FullName verify /pa /all /tw $file.FullName
      $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
      if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or
          $signature.SignerCertificate.Subject -cne $env:HQ_WINDOWS_PUBLISHER) {
        throw "Missing valid timestamp or unexpected publisher on $($file.Name)."
      }
    }
    if ($setup.VersionInfo.ProductVersion.Trim() -cne $version) { throw 'Unexpected setup version.' }
    $stream = [IO.BinaryReader]::new($app.OpenRead())
    try {
      $stream.BaseStream.Position = 0x3c
      $stream.BaseStream.Position = $stream.ReadInt32() + 4
      if ($stream.ReadUInt16() -ne @{ x64 = 0x8664; arm64 = 0xaa64 }[$arch]) { throw 'Unexpected app architecture.' }
    } finally { $stream.Dispose() }
    $windows[$arch] = @{ size = $setup.Length; sha256 = (Get-FileHash $setup.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
  }
  if ((python -B scripts/desktop_source.py) -cne $source) { throw 'Desktop sources changed during signing.' }
  @{ version = $version; source = $source; windows = $windows } |
    ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8NoBOM $receipt
  Write-Output "Verified Windows receipt SHA-256: $((Get-FileHash $receipt -Algorithm SHA256).Hash)"
} finally {
  Remove-Item Env:HQ_WINDOWS_SIGN -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $work
}
