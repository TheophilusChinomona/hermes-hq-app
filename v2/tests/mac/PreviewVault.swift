import Foundation
import Security

#if !targetEnvironment(macCatalyst)
#error("The gateway vault must be tested under Mac Catalyst.")
#endif

// Every item is scoped by a new UUID. Never query the app's gateway service or account.
let args = CommandLine.arguments
let token = UUID(uuidString: args[3])!.uuidString
let payload = Data(token.utf8)
var query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: token,
    kSecAttrAccount as String: token,
    kSecAttrSynchronizable as String: false,
]
if args[2] == "share" {
    let base = Bundle.main.object(forInfoDictionaryKey: "VaultGroup") as! String
    query[kSecAttrAccessGroup as String] = base + ".share"
}
let changes: [String: Any] = [
    kSecValueData as String: payload,
    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
]
if args[1] == "save" {
    let status = SecItemAdd(query.merging(changes) { _, new in new } as CFDictionary, nil)
    if status != errSecSuccess {
        print("Preview vault \(args[2]) save failed (\(status))")
        exit(1)
    }
} else {
    var read = query
    read[kSecReturnData as String] = true
    read[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(read as CFDictionary, &result)
    let matches = result as? Data == payload
    let update = SecItemUpdate(query as CFDictionary, changes as CFDictionary)
    let deletion = SecItemDelete(query as CFDictionary)
    let after = SecItemCopyMatching(read as CFDictionary, &result)
    if !matches || status != errSecSuccess || update != errSecSuccess || deletion != errSecSuccess || after != errSecItemNotFound {
        print("Preview vault \(args[2]) failed (read \(status), update \(update), delete \(deletion), after \(after))")
        exit(1)
    }
}
