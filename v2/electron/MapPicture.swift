// Draws one picture of a place with MapKit and writes it as PNG. Apple's maps are the only
// service it asks. Arguments: x y (0 to 1 across the world's Mercator map), how much of the
// world one point covers, width, height, scale and light or dark.
import AppKit
import MapKit

setbuf(stdout, nil)
let arguments = CommandLine.arguments
guard arguments.count == 8 else { exit(2) }
let numbers = arguments[1...6].compactMap { Double($0) }
guard numbers.count == 6, numbers.allSatisfy({ $0.isFinite && $0 >= 0 }), numbers[3] * numbers[4] * numbers[5] * numbers[5] <= 8_000_000 else { exit(2) }
let world = MKMapSize.world
let area = MKMapSize(width: numbers[3] * numbers[2] * world.width, height: numbers[4] * numbers[2] * world.height)

let options = MKMapSnapshotter.Options()
options.mapRect = MKMapRect(origin: MKMapPoint(x: numbers[0] * world.width - area.width / 2, y: numbers[1] * world.height - area.height / 2), size: area)
options.size = NSSize(width: numbers[3], height: numbers[4])
options.appearance = NSAppearance(named: arguments[7] == "dark" ? .darkAqua : .aqua)

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let snapshotter = MKMapSnapshotter(options: options)
snapshotter.start(with: .main) { snapshot, _ in
    guard let snapshot else { exit(1) }
    let scale = numbers[5]
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(numbers[3] * scale), pixelsHigh: Int(numbers[4] * scale),
                                        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { exit(1) }
    bitmap.size = options.size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    snapshot.image.draw(in: NSRect(origin: .zero, size: options.size))
    NSGraphicsContext.restoreGraphicsState()
    guard let data = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
    FileHandle.standardOutput.write(data)
    exit(0)
}
app.run()
