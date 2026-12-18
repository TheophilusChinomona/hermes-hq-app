import Foundation
import CoreLocation
import Contacts

// A fresh one-shot manager per request. CLLocationManager issues delegate
// calls on the run loop where it was created. Never retain the last fix.
@MainActor final class MacLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var authorization: CheckedContinuation<Void, Never>?
    private var position: CheckedContinuation<CLLocation, Error>?

    func ask() async {
        guard manager.authorizationStatus == .notDetermined else { return }
        manager.delegate = self
        await withCheckedContinuation { next in
            authorization = next
            manager.requestWhenInUseAuthorization()
            DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in self?.didAsk() }
        }
    }
    private func didAsk() {
        let continuation = authorization
        authorization = nil
        continuation?.resume()
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus != .notDetermined { didAsk() }
        if manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted {
            finish(.failure(MacFailure.denied))
        }
    }
    private func finish(_ result: Result<CLLocation, Error>) {
        guard let continuation = position else { return }
        position = nil
        manager.stopUpdatingLocation()
        continuation.resume(with: result)
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if let fix = locations.last, fix.horizontalAccuracy >= 0, abs(fix.timestamp.timeIntervalSinceNow) <= 180 {
            finish(.success(fix))
        } else { finish(.failure(MacFailure.busy)) }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        finish(.failure(MacFailure.busy))
    }

    static func precision(_ requested: String?, scopes: Set<String>) throws -> String {
        let levels = ["city", "address", "exact"]
        guard let cap = levels.lastIndex(where: scopes.contains),
              let choice = levels.firstIndex(of: requested ?? "exact") else { throw MacFailure.input }
        return levels[min(cap, choice)]
    }
    static func response(_ fix: CLLocation, precision: String, approximate: Bool,
                         city: String?, region: String?, country: String?, address: String?) throws -> MacFields {
        guard CLLocationCoordinate2DIsValid(fix.coordinate), fix.horizontalAccuracy.isFinite,
              fix.horizontalAccuracy >= 0 else { throw MacFailure.busy }
        let reduced = approximate && precision != "city"
        var place = [String: String]()
        place["city"] = city
        place["region"] = region
        place["country"] = country
        if !reduced && precision != "city" {
            place["address"] = address?.split(whereSeparator: \.isNewline).joined(separator: ", ")
        }
        guard !place.isEmpty || (precision == "exact" && !reduced) else { throw MacFailure.missing }
        var reply: MacFields = ["precision": reduced ? "approximate" : precision,
                                "place": place, "timezone": TimeZone.current.identifier,
                                "at": ISO8601DateFormatter().string(from: fix.timestamp)]
        if reduced {
            reply["approximate"] = true
        } else if precision == "exact" {
            reply["coordinates"] = ["latitude": fix.coordinate.latitude, "longitude": fix.coordinate.longitude,
                                    "accuracy_m": fix.horizontalAccuracy]
        }
        return reply
    }

    func place(_ args: MacFields, _ scopes: Set<String>) async throws -> MacFields {
        let precision = try Self.precision(args.optional("precision"), scopes: scopes)
        try Task.checkCancellation()
        manager.delegate = self
        let reduced = manager.accuracyAuthorization != .fullAccuracy
        manager.desiredAccuracy = reduced || precision == "city" ? kCLLocationAccuracyKilometer :
            precision == "address" ? kCLLocationAccuracyHundredMeters : kCLLocationAccuracyBest
        let fix: CLLocation = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { next in
                position = next
                manager.requestLocation()
                DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in self?.finish(.failure(MacFailure.busy)) }
            }
        } onCancel: {
            Task { @MainActor in self.finish(.failure(MacFailure.denied)) }
        }
        try Task.checkCancellation()
        let address = try? await CLGeocoder().reverseGeocodeLocation(fix).first
        try Task.checkCancellation()
        // A precision change while waiting for a fix or reverse geocoding
        // must never turn a rough place into an address or coordinates.
        let approximate = reduced || manager.accuracyAuthorization != .fullAccuracy
        let street = !approximate && precision != "city" ? address?.postalAddress.map {
            CNPostalAddressFormatter.string(from: $0, style: .mailingAddress)
        } : nil
        return try Self.response(fix, precision: precision, approximate: approximate,
                                 city: address?.locality, region: address?.administrativeArea,
                                 country: address?.country, address: street)
    }
}
