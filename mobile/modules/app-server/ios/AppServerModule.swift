import ExpoModulesCore

/// The JavaScript side answers each request by its id; see `modules/app-server/index.ts`.
public final class AppServerModule: Module {
  private var server: LoopbackServer?
  private var bodies: [Int: Data] = [:]
  private let queue = DispatchQueue(label: "dev.frink.app-server")

  public func definition() -> ModuleDefinition {
    Name("AppServer")
    Events("request", "closed")

    AsyncFunction("start") { (secret: String, ports: [Int], promise: Promise) in
      self.queue.async {
        self.stop()
        let server = LoopbackServer(secret: secret, queue: self.queue)
        server.onRequest = { [weak self] in self?.announce($0) }
        server.onClosed = { [weak self] id in
          self?.bodies[id] = nil
          self?.sendEvent("closed", ["id": id])
        }
        self.server = server
        server.start(ports: ports.compactMap { UInt16(exactly: $0) }) { port in
          guard let port else { return promise.resolve() }
          promise.resolve(Int(port))
        }
      }
    }

    Function("stop") {
      self.queue.async { self.stop() }
    }

    /// A request's body, once.
    Function("body") { (id: Int) -> Data in
      self.queue.sync { self.bodies.removeValue(forKey: id) ?? Data() }
    }

    Function("begin") { (id: Int, status: Int, headers: [[String]]) in
      self.queue.async { self.server?.begin(id, status: status, headers: headers) }
    }

    Function("write") { (id: Int, data: Data) in
      self.queue.async { self.server?.write(id, data) }
    }

    Function("end") { (id: Int, complete: Bool) in
      self.queue.async {
        self.bodies[id] = nil
        self.server?.end(id, complete: complete)
      }
    }

    /// Deletes what the apps' pages saved, except in stores whose name begins with one of `owners`.
    AsyncFunction("keepPages") { (owners: [String], promise: Promise) in
      SavedPages.keep(owners: owners) { promise.resolve() }
    }.runOnQueue(.main)

    OnDestroy {
      self.queue.async { self.stop() }
    }
  }

  private func stop() {
    server?.stop()
    server = nil
    bodies = [:]
  }

  private func announce(_ request: PageRequest) {
    if !request.body.isEmpty { bodies[request.id] = request.body }
    sendEvent(
      "request",
      [
        "id": request.id, "method": request.method, "path": request.target,
        "headers": request.headers.map { [$0.name, $0.value] },
      ])
  }
}
