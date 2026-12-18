import Foundation
import AppKit
import Photos
import CoreLocation
import ImageIO

// An opaque, short-lived handle issued to one Bot on one account. A get
// request cannot use a Photos library identifier or another Bot's handle.
final class PhotoTickets: @unchecked Sendable {
    static let shared = PhotoTickets()
    private let lock = NSLock()
    private struct Entry {
        let key: String
        let owner: String
        let id: String
        let modified: Date?
        let issued: Date
    }
    private var entries: [Entry] = []

    func issue(_ id: String, owner: String, modified: Date? = nil, now: Date = Date()) -> String {
        lock.lock(); defer { lock.unlock() }
        let key = UUID().uuidString
        if entries.count >= 1000 { entries.removeFirst(100) }
        entries.append(Entry(key: key, owner: owner, id: id, modified: modified, issued: now))
        return key
    }
    private func entry(_ key: String, owner: String, now: Date) -> Entry? {
        lock.lock(); defer { lock.unlock() }
        return entries.last {
            $0.key == key && $0.owner == owner && (0..<3600).contains(now.timeIntervalSince($0.issued))
        }
    }
    func find(_ key: String, owner: String, now: Date = Date()) -> String? {
        entry(key, owner: owner, now: now)?.id
    }
    func permits(_ key: String, owner: String, id: String, modified: Date?, hidden: Bool, now: Date = Date()) -> Bool {
        guard !hidden, let issued = entry(key, owner: owner, now: now) else { return false }
        return issued.id == id && issued.modified == modified
    }
}

enum MacPhotos {
    static func predicate(_ args: MacFields) throws -> NSPredicate {
        var filters: [NSPredicate] = []
        let start = try MacDate.read(args["start"])?.date
        let end = try MacDate.read(args["end"])?.date
        if let start, let end, start > end { throw MacFailure.input }
        if let start { filters.append(NSPredicate(format: "creationDate >= %@", start as NSDate)) }
        if let end { filters.append(NSPredicate(format: "creationDate <= %@", end as NSDate)) }
        if let favorite = try args.flag("favorites") {
            filters.append(NSPredicate(format: "favorite == %@", NSNumber(value: favorite)))
        }
        let media = try args.optional("media") ?? "any"
        switch media {
        case "screenshot", "live", "photo":
            filters.append(NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue))
            if media == "photo" {
                let special = PHAssetMediaSubtype.photoScreenshot.rawValue | PHAssetMediaSubtype.photoLive.rawValue
                filters.append(NSPredicate(format: "(mediaSubtype & %d) == 0", special))
            } else {
                let type: PHAssetMediaSubtype = media == "live" ? .photoLive : .photoScreenshot
                filters.append(NSPredicate(format: "(mediaSubtype & %d) != 0", type.rawValue))
            }
        case "video": filters.append(NSPredicate(format: "mediaType == %d", PHAssetMediaType.video.rawValue))
        case "any":
            filters.append(NSPredicate(format: "mediaType == %d OR mediaType == %d",
                                       PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue))
        default: throw MacFailure.input
        }
        return NSCompoundPredicate(andPredicateWithSubpredicates: filters)
    }

    static func summary(_ asset: PHAsset, key: String) -> MacFields {
        let kind = asset.mediaType == .video ? "video" :
            asset.mediaSubtypes.contains(.photoScreenshot) ? "screenshot" :
            asset.mediaSubtypes.contains(.photoLive) ? "live" : "photo"
        var item: MacFields = ["id": key, "kind": kind, "width": asset.pixelWidth,
                               "height": asset.pixelHeight, "favorite": asset.isFavorite]
        if let date = asset.creationDate { item["date"] = MacDate(date: date, timed: true).string }
        if (kind == "video" || kind == "live") && asset.duration > 0 { item["duration_s"] = asset.duration }
        if let coordinate = asset.location?.coordinate, CLLocationCoordinate2DIsValid(coordinate) {
            item["place"] = ["latitude": (coordinate.latitude*1000).rounded()/1000,
                             "longitude": (coordinate.longitude*1000).rounded()/1000]
        }
        return item
    }

    static func search(_ args: MacFields, device: String) throws -> MacFields {
        let options = PHFetchOptions()
        let count = args.limit(25, 50)
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        options.predicate = try predicate(args)
        var origin: CLLocation?
        var radius = 1000.0
        if let near = args["near"] {
            guard let fields = near as? MacFields, let latitude = fields["latitude"] as? Double,
                  let longitude = fields["longitude"] as? Double, (-90...90).contains(latitude),
                  (-180...180).contains(longitude) else { throw MacFailure.input }
            origin = CLLocation(latitude:latitude,longitude:longitude)
            radius = max(1, min(50000, (fields["radius_km"] as? Double ?? 1) * 1000))
        }
        options.includeHiddenAssets = false
        options.fetchLimit = origin == nil ? count + 1 : 2000
        let matches = PHAsset.fetchAssets(with:options)
        var found:[MacFields] = []
        for i in 0..<matches.count {
            try Task.checkCancellation()
            let asset = matches.object(at: i)
            guard !asset.isHidden else { continue }
            if let origin {
                guard let location = asset.location, origin.distance(from:location) <= radius else { continue }
            }
            let key = PhotoTickets.shared.issue(asset.localIdentifier, owner: device, modified: asset.modificationDate)
            found.append(summary(asset, key: key))
            if found.count > count { break }
        }
        return MacService.list("photos", found, limit: count)
    }

    private static func selected(_ key: String, device: String) throws -> PHAsset {
        try Task.checkCancellation()
        guard let id = PhotoTickets.shared.find(key, owner: device),
              let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject,
              asset.mediaType == .image || asset.mediaType == .video,
              PhotoTickets.shared.permits(key, owner: device, id: asset.localIdentifier,
                                          modified: asset.modificationDate, hidden: asset.isHidden)
        else { throw MacFailure.missing }
        return asset
    }

    static func image(_ args: MacFields, device: String) async throws -> MacFields {
        let key = try args.required("id", max: 200)
        let cap = min(2048, max(64, args["max_pixels"] as? Int ?? 1600))
        // This runs off the main actor. PhotoKit may need to download an
        // asset. A video yields only its still poster, never the video file.
        let asset = try selected(key, device: device)
        let options = PHImageRequestOptions()
        options.isNetworkAccessAllowed = true
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .exact
        options.isSynchronous = true
        var rendered: CGImage?
        PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: cap, height: cap),
            contentMode: .aspectFit, options: options) { image, info in
                guard info?[PHImageCancelledKey] as? Bool != true, info?[PHImageErrorKey] == nil,
                      info?[PHImageResultIsDegradedKey] as? Bool != true else { return }
                rendered = image?.cgImage(forProposedRect: nil, context: nil, hints: nil)
        }
        guard let rendered else { throw MacFailure.missing }
        try Task.checkCancellation()
        let data = try jpeg(rendered, cap: cap)
        // Limited access can lose just this asset without changing the
        // library's authorization status. Check membership again after render.
        let current = try selected(key, device: device)
        return ["status": "done", "result": ["type": "image/jpeg", "bytes": data.count, "photo": summary(current, key: key)],
                "file": ["data": data.base64EncodedString()]]
    }
    static func jpeg(_ image:CGImage, cap:Int) throws -> Data {
        let scale = min(1,Double(cap)/Double(max(image.width,image.height)))
        let width = max(1,Int(Double(image.width)*scale)), height = max(1,Int(Double(image.height)*scale))
        guard let context = CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:0,
                                      space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)
            else { throw MacFailure.large }
        context.interpolationQuality = .high
        context.draw(image,in:CGRect(x:0,y:0,width:width,height:height))
        guard let copy = context.makeImage() else { throw MacFailure.large }
        for quality in [0.85,0.68,0.50] {
            let buffer = NSMutableData()
            guard let dest = CGImageDestinationCreateWithData(buffer, "public.jpeg" as CFString,1,nil) else { throw MacFailure.large }
            CGImageDestinationAddImage(dest,copy,[kCGImageDestinationLossyCompressionQuality:quality] as CFDictionary)
            if CGImageDestinationFinalize(dest), buffer.length <= 3*1024*1024 { return buffer as Data }
        }
        throw MacFailure.large
    }
}
