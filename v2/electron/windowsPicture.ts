import { powershell } from './powershell'

// Windows draws the picture upright at the wanted size and writes only its pixels, with the original's colors but
// none of its details. An iPhone photo needs Microsoft's HEIF extension, which most PCs have.
const draw = `Add-Type -AssemblyName PresentationCore, WindowsBase
$stream = [IO.File]::OpenRead($env:HQ_SOURCE)
try {
  try { $decoder = [Windows.Media.Imaging.BitmapDecoder]::Create($stream, 'PreservePixelFormat', 'OnLoad') }
  catch {
    $cause = $_.Exception
    while ($cause.InnerException) { $cause = $cause.InnerException }
    if ($cause -is [NotSupportedException] -or $cause -is [Runtime.InteropServices.COMException]) { 'unsupported'; exit }
    throw
  }
  if ($env:HQ_PAGES -eq 'one' -and $decoder.Frames.Count -gt 1) { 'pages'; exit }
  $frame = $decoder.Frames[0]
  $turn = [int]$env:HQ_TURN
  if (!$turn) { $turn = 1; foreach ($query in '/app1/ifd/{ushort=274}', '/ifd/{ushort=274}', '/eXIf/ifd/{ushort=274}') {
    try { $value = $frame.Metadata.GetQuery($query); if ($value) { $turn = [int]$value; break } } catch { }
  } }
  $size = [double]$env:HQ_SIZE
  # With a whole 1, PowerShell compares whole numbers and never shrinks anything.
  $scale = if ($size) { [Math]::Min(1.0, $size / [Math]::Max($frame.PixelWidth, $frame.PixelHeight)) } else { 1 }
  $flip = if ($turn -in 2, 4, 5, 7) { -1 } else { 1 }
  $angle = switch ($turn) { { $_ -in 3, 4 } { 180 } { $_ -in 5, 8 } { 270 } { $_ -in 6, 7 } { 90 } default { 0 } }
  $change = New-Object Windows.Media.TransformGroup
  $change.Children.Add((New-Object Windows.Media.ScaleTransform ($scale * $flip), $scale))
  $change.Children.Add((New-Object Windows.Media.RotateTransform $angle))
  $picture = New-Object Windows.Media.Imaging.TransformedBitmap $frame, $change
  $clear = $env:HQ_TARGET.EndsWith('.png') -or $frame.Format.ToString() -cmatch 'Bgra|Rgba' -or
    ($frame.Palette -and @($frame.Palette.Colors | Where-Object { $_.A -lt 255 }).Count)
  if ($clear) { $encoder = New-Object Windows.Media.Imaging.PngBitmapEncoder }
  else { $encoder = New-Object Windows.Media.Imaging.JpegBitmapEncoder; $encoder.QualityLevel = 85 }
  $colors = if ($frame.ColorContexts) { $frame.ColorContexts } else { $null }
  $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($picture, $null, $null, $colors))
  $out = [IO.File]::Create($env:HQ_TARGET)
  try { $encoder.Save($out) } finally { $out.Dispose() }
  if ($clear) { 'png' } else { 'jpeg' }
} finally { $stream.Dispose() }`

/** `turn` is the Exif orientation when it is already known, or else it is read from the picture.
 * 'png' or 'jpeg' for what was written, 'pages' for a document, 'unsupported' when this PC has no reader for it. */
export async function drawWindowsPicture(source: string, target: string, size: number, pages: 'one' | 'first', turn = 0) {
  const kind = await powershell(draw, {
    HQ_SOURCE: source, HQ_TARGET: target, HQ_SIZE: String(size), HQ_PAGES: pages, HQ_TURN: String(turn),
  })
  if (kind !== 'png' && kind !== 'jpeg' && kind !== 'pages' && kind !== 'unsupported') throw Error('not saved')
  return kind
}
