import Foundation
import Network

/// One request a page sent, whole.
struct PageRequest {
  let id: Int
  let method: String
  /// Path and query, as the page wrote them.
  let target: String
  /// In order, with lowercase names.
  var headers: [(name: String, value: String)]
  var body = Data()

  func header(_ name: String) -> String? {
    headers.first { $0.name == name }?.value
  }
}

/// A small HTTP server on 127.0.0.1 that only answers whoever opened its secret address first.
/// Any app on the phone can reach the port, so a request without the key cookie gets a bare 403.
final class LoopbackServer {
  static let maxHeadBytes = 64 * 1024
  static let maxBodyBytes = 20 * 1024 * 1024
  private static let maxConnections = 64

  var onRequest: ((PageRequest) -> Void)?
  /// The page stopped waiting before the answer was complete.
  var onClosed: ((Int) -> Void)?

  /// Everything here runs on it.
  private let queue: DispatchQueue
  private let secret: String
  private var listener: NWListener?
  private var connections: [Int: PageConnection] = [:]
  /// Told once, with nil when no port was free or the server was stopped first.
  private var started: ((UInt16?) -> Void)?
  /// Never used twice, so a late answer can't reach a request made after a restart.
  private static var lastId = 0
  private(set) var port: UInt16 = 0

  init(secret: String, queue: DispatchQueue) {
    self.secret = secret
    self.queue = queue
  }

  /// Named after the port, because cookies are shared by every port of 127.0.0.1.
  private var cookieName: String { "frink_\(port)" }
  private var origin: String { "http://127.0.0.1:\(port)" }

  /// Tries the ports in order; 0 lets the phone pick one.
  func start(ports: [UInt16], done: @escaping (UInt16?) -> Void) {
    started = done
    listen(ports)
  }

  private func settle(_ port: UInt16?) {
    let done = started
    started = nil
    done?(port)
  }

  private func listen(_ ports: [UInt16]) {
    guard let first = ports.first else { return settle(nil) }
    let options = NWParameters.tcp
    options.requiredLocalEndpoint = .hostPort(
      host: .ipv4(.loopback), port: NWEndpoint.Port(rawValue: first) ?? .any)
    guard let next = try? NWListener(using: options) else {
      return listen(Array(ports.dropFirst()))
    }
    var settled = false
    next.newConnectionHandler = { [weak self] in self?.accept($0) }
    next.stateUpdateHandler = { [weak self, weak next] state in
      guard let self, let next, !settled else { return }
      switch state {
      case .ready:
        settled = true
        self.port = next.port?.rawValue ?? first
        self.settle(self.port)
      case .failed, .waiting:
        settled = true
        next.cancel()
        self.listen(Array(ports.dropFirst()))
      default: break
      }
    }
    listener = next
    next.start(queue: queue)
  }

  func stop() {
    listener?.cancel()
    listener = nil
    settle(nil)
    for connection in connections.values { connection.close() }
    connections = [:]
  }

  func begin(_ id: Int, status: Int, headers: [[String]]) {
    connections[id]?.begin(status: status, headers: headers)
  }

  func write(_ id: Int, _ data: Data) {
    connections[id]?.write(data)
  }

  /// `complete: false` cuts the answer off, so the page sees a failure and not a short file.
  func end(_ id: Int, complete: Bool) {
    connections.removeValue(forKey: id)?.end(complete: complete)
  }

  private func accept(_ connection: NWConnection) {
    guard connections.count < Self.maxConnections else { return connection.cancel() }
    Self.lastId += 1
    let id = Self.lastId
    let page = PageConnection(connection, id: id)
    connections[id] = page
    page.onClosed = { [weak self] asked in
      guard let self, self.connections.removeValue(forKey: id) != nil else { return }
      if asked { self.onClosed?(id) }
    }
    page.admits = { [weak self] in self?.admits($0) ?? false }
    page.onRequest = { [weak self] in self?.receive($0) }
    page.start(on: queue)
  }

  private var opening: String { "/__frink/\(secret)/" }

  private func admits(_ request: PageRequest) -> Bool {
    if request.target.hasPrefix("/__frink/") { return request.target.hasPrefix(opening) }
    // A page whose referrer policy is "no-referrer" sends its own forms from "null". Another site's
    // page has no key to send, whatever it says it is.
    let from = request.header("origin") ?? origin
    return cookies(request).contains("\(cookieName)=\(secret)") && [origin, "null"].contains(from)
  }

  private func receive(_ request: PageRequest) {
    if request.target.hasPrefix(opening) { return open(request) }
    // Every key stays here: the app never sees one, nor one left by an earlier port.
    let kept = cookies(request).filter { !$0.hasPrefix("frink_") }.joined(separator: "; ")
    var request = request
    request.headers.removeAll { $0.name == "cookie" }
    if !kept.isEmpty { request.headers.append((name: "cookie", value: kept)) }
    onRequest?(request)
  }

  /// "/__frink/<secret>/<page>" trades the secret for the cookie and moves on to the page.
  private func open(_ request: PageRequest) {
    let page = "/" + request.target.dropFirst(opening.count)
    begin(
      request.id, status: 302,
      headers: [
        ["location", page], ["cache-control", "no-store"],
        ["set-cookie", "\(cookieName)=\(secret); Path=/; HttpOnly; SameSite=Strict"],
      ])
    end(request.id, complete: true)
  }

  private func cookies(_ request: PageRequest) -> [String] {
    request.headers.filter { $0.name == "cookie" }
      .flatMap { $0.value.components(separatedBy: ";") }
      .map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty }
  }
}
