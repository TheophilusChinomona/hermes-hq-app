import Contacts
import Foundation

enum MacContacts {
    static func plan(_ args: MacFields, _ scopes: Set<String>) throws -> (String, Set<String>) {
        let query = try args.required("query", max: 120)
        var fields = scopes.intersection(["phone", "email", "address", "birthday"])
        if let requested = args["fields"] {
            guard let keys = requested as? [String] else { throw MacFailure.input }
            fields.formIntersection(keys)
        }
        guard !fields.isEmpty else { throw MacFailure.denied }
        return (query, fields)
    }
    static func search(_ args: MacFields, _ scopes: Set<String>) throws -> MacFields {
        let (query, fields) = try plan(args, scopes)
        let predicate: NSPredicate
        if query.contains("@") {
            predicate = CNContact.predicateForContacts(matchingEmailAddress: query)
        } else if query.filter(\.isNumber).count >= 5 && query.allSatisfy({ $0.isNumber || "+()- .".contains($0) }) {
            predicate = CNContact.predicateForContacts(matching: CNPhoneNumber(stringValue: query))
        } else {
            guard query.contains(where: { $0.isLetter || $0.isNumber }) else { throw MacFailure.input }
            predicate = CNContact.predicateForContacts(matchingName: query)
        }
        var keys: [CNKeyDescriptor] = [CNContactFormatter.descriptorForRequiredKeys(for: .fullName),
                                      CNContactOrganizationNameKey as CNKeyDescriptor]
        for (choice, key) in ["phone": CNContactPhoneNumbersKey, "email": CNContactEmailAddressesKey,
                              "address": CNContactPostalAddressesKey, "birthday": CNContactBirthdayKey]
                where fields.contains(choice) {
            keys.append(key as CNKeyDescriptor)
        }
        try Task.checkCancellation()
        let matches = try CNContactStore().unifiedContacts(matching: predicate, keysToFetch: keys)
        let people = matches.prefix(11).map { person($0, fields) }
        return MacService.list("contacts", people, limit: 10)
    }
    static func person(_ c: CNContact, _ fields: Set<String>) -> MacFields {
        let name = CNContactFormatter.string(from: c, style: .fullName) ?? ""
        var result: MacFields = ["name": name.isEmpty ? c.organizationName : name]
        if !name.isEmpty && !c.organizationName.isEmpty { result["organization"] = c.organizationName }
        func item(_ label: String?, _ value: String) -> [String: String] {
            var entry = ["value": String(value.prefix(500))]
            if let label { entry["label"] = CNLabeledValue<NSString>.localizedString(forLabel: label) }
            return entry
        }
        if fields.contains("phone") {
            result["phones"] = c.phoneNumbers.prefix(20).map { item($0.label, $0.value.stringValue) }
        }
        if fields.contains("email") {
            result["emails"] = c.emailAddresses.prefix(20).map { item($0.label, $0.value as String) }
        }
        if fields.contains("address") {
            result["addresses"] = c.postalAddresses.prefix(20).map {
                item($0.label, CNPostalAddressFormatter.string(from: $0.value, style: .mailingAddress)
                    .split(whereSeparator: \.isNewline).joined(separator: ", "))
            }
        }
        if fields.contains("birthday"), let birthday = c.birthday, let month = birthday.month, let day = birthday.day {
            let year = birthday.year.flatMap { $0 == NSDateComponentUndefined ? nil : String(format:"%04d-", $0) }
            result["birthday"] = (year ?? "--") + String(format: "%02d-%02d", month, day)
        }
        return result
    }
}
