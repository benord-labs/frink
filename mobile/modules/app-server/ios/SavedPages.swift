import WebKit

/// What the apps' pages saved on this phone. Each app of each computer has a store of its own, and a
/// store's name begins with its computer's.
enum SavedPages {
  static func keep(owners: [String], done: @escaping () -> Void) {
    // Before iOS 17 nothing is kept once an app is closed.
    guard #available(iOS 17.0, *) else { return done() }
    // Until something of WebKit's was used, the question below is never answered.
    _ = WKWebsiteDataStore.default()
    WKWebsiteDataStore.fetchAllDataStoreIdentifiers { stores in
      let all = DispatchGroup()
      for store in stores where !owners.contains(where: store.uuidString.lowercased().hasPrefix) {
        all.enter()
        WKWebsiteDataStore.remove(forIdentifier: store) { error in
          guard error != nil else { return all.leave() }
          // Its page is still open, so it is emptied now and goes at the next start.
          WKWebsiteDataStore(forIdentifier: store).removeData(
            ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast
          ) { all.leave() }
        }
      }
      all.notify(queue: .main, execute: done)
    }
  }
}
