import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pictureURL } from './convertPicture'
import { powershell } from './powershell'

const save = `function Save($picture) {
  $encoder = New-Object Windows.Media.Imaging.PngBitmapEncoder
  $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($picture))
  $out = [IO.File]::Create($env:HQ_TARGET)
  try { $encoder.Save($out) } finally { $out.Dispose() }
  'png'
}
`
// Windows lays out rich text itself. The page is letter size with the usual edges.
const richText = `Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
${save}
$words = New-Object Windows.Documents.FlowDocument
$range = New-Object Windows.Documents.TextRange $words.ContentStart, $words.ContentEnd
$stream = [IO.File]::OpenRead($env:HQ_SOURCE)
try { $range.Load($stream, [Windows.DataFormats]::Rtf) } finally { $stream.Dispose() }
$words.PageWidth = 816; $words.PageHeight = 1056; $words.ColumnWidth = 816
$words.PagePadding = New-Object Windows.Thickness 96
$pages = ([Windows.Documents.IDocumentPaginatorSource]$words).DocumentPaginator
$pages.PageSize = New-Object Windows.Size 816, 1056
$page = $pages.GetPage(0)
$whole = New-Object Windows.Rect 0, 0, 816, 1056
$paper = New-Object Windows.Media.DrawingVisual
$pen = $paper.RenderOpen()
$pen.DrawRectangle([Windows.Media.Brushes]::White, $null, $whole)
$pen.Close()
$picture = New-Object Windows.Media.Imaging.RenderTargetBitmap 1632, 2112, 192, 192, ([Windows.Media.PixelFormats]::Pbgra32)
$picture.Render($paper); $picture.Render($page.Visual)
Save $picture`
// What File Explorer shows for a file, when an app on this PC (Office, for one) can draw it. Never its plain icon.
const explorer = `Add-Type -AssemblyName PresentationCore, WindowsBase
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HQShell {
  [StructLayout(LayoutKind.Sequential)] public struct Size { public int Width, Height; }
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFactory { [PreserveSig] int GetImage(Size size, int flags, out IntPtr picture); }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, [MarshalAs(UnmanagedType.LPStruct)] Guid kind, out IFactory item);
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr item);
  public static IntPtr Draw(string path, int longest) {
    IFactory item;
    SHCreateItemFromParsingName(path, IntPtr.Zero, typeof(IFactory).GUID, out item);
    IntPtr picture;
    var size = new Size(); size.Width = longest; size.Height = longest;
    return item.GetImage(size, 0x9, out picture) == 0 ? picture : IntPtr.Zero;
  }
}
'@
${save}
$handle = [HQShell]::Draw($env:HQ_SOURCE, 1200)
if ($handle -eq [IntPtr]::Zero) { 'none'; exit }
try {
  Save ([Windows.Interop.Imaging]::CreateBitmapSourceFromHBitmap($handle, [IntPtr]::Zero, [Windows.Int32Rect]::Empty,
    [Windows.Media.Imaging.BitmapSizeOptions]::FromEmptyOptions()))
} finally { [void][HQShell]::DeleteObject($handle) }`

/** The first page of a document on a PC: drawn by HQ where it can read the file, else by Windows. */
export async function windowsDocumentPage(path: string, draw: (path: string) => Promise<string | undefined>) {
  const rtf = /\.rtf$/i.test(path)
  if (!rtf) {
    const page = await draw(path).catch(() => undefined)
    if (page) return page
  }
  const dir = await mkdtemp(join(tmpdir(), 'hq-page-'))
  try {
    const target = join(dir, 'page.png')
    const drawn = await powershell(rtf ? richText : explorer, { HQ_SOURCE: path, HQ_TARGET: target }, 20_000)
    return drawn === 'png' ? pictureURL({ mime: 'image/png', data: await readFile(target) }) : undefined
  } catch {
    // A damaged document keeps the plain file view, with Save a copy.
    return
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
