import Foundation

// Runs the server on this Mac for loopback-server.test.ts. The app answers each request with what it
// was asked, except "/cut", whose answer breaks off.
let secret = CommandLine.arguments[1]
let queue = DispatchQueue(label: "test")
let server = LoopbackServer(secret: secret, queue: queue)

server.onRequest = { [unowned server] request in
  let said: [String: Any] = [
    "method": request.method, "path": request.target, "bytes": request.body.count,
    "headers": Dictionary(request.headers.map { ($0.name, $0.value) }) { $1 },
  ]
  server.begin(request.id, status: 200, headers: [["content-type", "application/json"]])
  // SAFETY: only strings and numbers go in.
  server.write(request.id, try! JSONSerialization.data(withJSONObject: said))
  server.end(request.id, complete: request.target != "/cut")
}

queue.async {
  // Stopped before it could begin, so whoever waits is told at once that there is no port.
  let stopped = LoopbackServer(secret: secret, queue: queue)
  var told: [UInt16?] = []
  stopped.start(ports: [0]) { told.append($0) }
  stopped.stop()
  server.start(ports: [0]) { port in
    print(told == [nil] ? port ?? 0 : 0)
    fflush(stdout)
  }
}
dispatchMain()
