import Foundation
import Network

/// One request and its answer. Every answer closes the connection, so nothing is ever sent twice.
final class PageConnection {
  /// Asked once the head is in, so nothing is kept of a request that will be refused.
  var admits: ((PageRequest) -> Bool)?
  var onRequest: ((PageRequest) -> Void)?
  /// `asked`: a request had been handed over and is still being answered.
  var onClosed: ((_ asked: Bool) -> Void)?

  private let connection: NWConnection
  private let id: Int
  private var received = Data()
  /// Without its body until that is whole.
  private var head: PageRequest?
  private var length = 0
  private var asked = false
  private var closed = false
  private var hasBody = true

  init(_ connection: NWConnection, id: Int) {
    self.connection = connection
    self.id = id
  }

  func start(on queue: DispatchQueue) {
    connection.stateUpdateHandler = { [weak self] state in
      if case .failed = state { self?.lost() }
    }
    connection.start(queue: queue)
    receive()
    // A connection that never finishes its request is dropped.
    queue.asyncAfter(deadline: .now() + 60) { [weak self] in
      guard let self, !self.asked else { return }
      self.lost()
    }
  }

  func close() {
    closed = true
    connection.cancel()
  }

  func begin(status: Int, headers: [[String]]) {
    hasBody = head?.method != "HEAD" && status != 204 && status != 304
    var text = "HTTP/1.1 \(status) \(HTTPURLResponse.localizedString(forStatusCode: status))\r\n"
    for pair in headers where pair.count == 2 && !pair.joined().contains(where: \.isNewline) {
      text += "\(pair[0]): \(pair[1])\r\n"
    }
    if hasBody { text += "transfer-encoding: chunked\r\n" }
    send(Data((text + "connection: close\r\n\r\n").utf8))
  }

  func write(_ data: Data) {
    guard hasBody, !data.isEmpty else { return }
    send(Data("\(String(data.count, radix: 16))\r\n".utf8) + data + Data("\r\n".utf8))
  }

  func end(complete: Bool) {
    guard !closed else { return }
    closed = true
    guard complete else { return connection.forceCancel() }
    let last = hasBody ? Data("0\r\n\r\n".utf8) : nil
    connection.send(
      content: last, contentContext: .finalMessage, isComplete: true,
      completion: .contentProcessed { [connection] _ in connection.cancel() })
  }

  private func send(_ data: Data) {
    guard !closed else { return }
    connection.send(content: data, completion: .contentProcessed { _ in })
  }

  private func lost() {
    guard !closed else { return }
    close()
    onClosed?(asked)
  }

  private func receive() {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 256 * 1024) {
      [weak self] data, _, isComplete, error in
      guard let self, !self.closed else { return }
      if let data, !self.asked { self.take(data) }
      if isComplete || error != nil { return self.lost() }
      if !self.closed { self.receive() }
    }
  }

  private func take(_ data: Data) {
    received.append(data)
    if head == nil { readHead() }
    guard !closed, var head, received.count >= length else { return }
    asked = true
    head.body = Data(received.prefix(length))
    received = Data()
    onRequest?(head)
  }

  private func readHead() {
    let end = received.range(of: Data("\r\n\r\n".utf8))
    guard (end?.lowerBound ?? received.count) <= LoopbackServer.maxHeadBytes else {
      return refuse(431)
    }
    guard let end else { return }
    let text = String(decoding: received[..<end.lowerBound], as: UTF8.self)
    var lines = text.components(separatedBy: "\r\n")
    let first = lines.removeFirst().components(separatedBy: " ")
    guard first.count == 3 else { return refuse(400) }
    let headers = lines.compactMap { line -> (name: String, value: String)? in
      guard let colon = line.firstIndex(of: ":") else { return nil }
      return (
        line[..<colon].lowercased(),
        line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
      )
    }
    let request = PageRequest(id: id, method: first[0], target: first[1], headers: headers)
    head = request
    guard admits?(request) ?? false else { return refuse(403) }
    guard !headers.contains(where: { $0.name == "transfer-encoding" }) else { return refuse(411) }
    length = headers.first { $0.name == "content-length" }.map { Int($0.value) ?? -1 } ?? 0
    guard length >= 0 else { return refuse(400) }
    guard length <= LoopbackServer.maxBodyBytes else { return refuse(413) }
    received = Data(received[end.upperBound...])
  }

  private func refuse(_ status: Int) {
    begin(status: status, headers: [["cache-control", "no-store"]])
    end(complete: true)
    onClosed?(false)
  }
}
