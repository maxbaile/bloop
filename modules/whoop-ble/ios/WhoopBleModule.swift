import CoreBluetooth
import ExpoModulesCore

/// Thin CoreBluetooth transport for the WHOOP 4.0 strap.
///
/// Native code only moves bytes: scan, connect, discover, subscribe, write. Framing, CRCs,
/// decoding, the bond handshake and the offload state machine all live in TypeScript
/// (src/lib/protocol, src/lib/ble) where they are unit-tested.
public class WhoopBleModule: Module {
  private var central: Central?

  public func definition() -> ModuleDefinition {
    Name("WhoopBle")

    Events("onState", "onDiscover", "onReady", "onNotify", "onDisconnected", "onLog")

    /// Creates the central (prompts for Bluetooth permission on first use). Idempotent.
    /// Passing restore=true opts into iOS state restoration so the strap link survives the app
    /// being suspended or relaunched in the background.
    Function("initialize") { (restore: Bool) in
      if self.central == nil {
        self.central = Central(module: self, restore: restore)
      }
    }

    Function("state") { () -> String in
      self.central?.stateName ?? "unknown"
    }

    AsyncFunction("startScan") {
      self.central?.startScan()
    }.runOnQueue(.main)

    AsyncFunction("stopScan") {
      self.central?.stopScan()
    }.runOnQueue(.main)

    /// Connect to a known peripheral identifier. iOS keeps a pending connect alive until the
    /// strap is in range, so this is also how background reconnection works.
    AsyncFunction("connect") { (id: String) in
      try self.central?.connect(id: id)
    }.runOnQueue(.main)

    AsyncFunction("disconnect") {
      self.central?.disconnect()
    }.runOnQueue(.main)

    /// Write a complete frame (base64) to the command characteristic.
    AsyncFunction("write") { (base64: String, withResponse: Bool, promise: Promise) in
      guard let central = self.central else {
        promise.reject("E_NOT_READY", "Bluetooth not initialized")
        return
      }
      central.write(base64: base64, withResponse: withResponse, promise: promise)
    }.runOnQueue(.main)

    OnDestroy {
      self.central?.disconnect()
    }
  }

  fileprivate func emit(_ name: String, _ body: [String: Any?]) {
    sendEvent(name, body)
  }
}

private let customService = CBUUID(string: "61080001-8D6D-82B8-614A-1C8CB0F8DCC6")
private let cmdWrite = CBUUID(string: "61080002-8D6D-82B8-614A-1C8CB0F8DCC6")
private let cmdNotify = CBUUID(string: "61080003-8D6D-82B8-614A-1C8CB0F8DCC6")
private let eventNotify = CBUUID(string: "61080004-8D6D-82B8-614A-1C8CB0F8DCC6")
private let dataNotify = CBUUID(string: "61080005-8D6D-82B8-614A-1C8CB0F8DCC6")
private let hrService = CBUUID(string: "180D")
private let hrMeasurement = CBUUID(string: "2A37")
private let batteryService = CBUUID(string: "180F")
private let batteryLevel = CBUUID(string: "2A19")

private let channelNames: [CBUUID: String] = [
  cmdNotify: "cmd", eventNotify: "event", dataNotify: "data", hrMeasurement: "hr", batteryLevel: "battery",
]

private final class Central: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  private weak var module: WhoopBleModule?
  private var manager: CBCentralManager!
  private var peripheral: CBPeripheral?
  private var cmdChar: CBCharacteristic?
  private var pendingNotify = Set<CBUUID>()
  private var readySent = false
  /// Confirmed writes resolve in order: CoreBluetooth acks .withResponse writes FIFO.
  private var writeAcks: [Promise] = []
  private var wantsScan = false

  init(module: WhoopBleModule, restore: Bool) {
    self.module = module
    super.init()
    var options: [String: Any] = [CBCentralManagerOptionShowPowerAlertKey: true]
    if restore { options[CBCentralManagerOptionRestoreIdentifierKey] = "app.bloop.whoop.central" }
    manager = CBCentralManager(delegate: self, queue: .main, options: options)
  }

  var stateName: String {
    switch manager.state {
    case .poweredOn: return "poweredOn"
    case .poweredOff: return "poweredOff"
    case .unauthorized: return "unauthorized"
    case .unsupported: return "unsupported"
    case .resetting: return "resetting"
    default: return "unknown"
    }
  }

  private func log(_ s: String) { module?.emit("onLog", ["message": s]) }

  // MARK: API

  func startScan() {
    wantsScan = true
    guard manager.state == .poweredOn else { return }
    // Already-connected straps (e.g. bonded at the OS level) don't advertise: surface them too.
    for p in manager.retrieveConnectedPeripherals(withServices: [customService]) {
      module?.emit("onDiscover", ["id": p.identifier.uuidString, "name": p.name ?? "WHOOP", "rssi": nil])
    }
    manager.scanForPeripherals(withServices: [customService],
                               options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
  }

  func stopScan() {
    wantsScan = false
    if manager.state == .poweredOn { manager.stopScan() }
  }

  func connect(id: String) throws {
    guard let uuid = UUID(uuidString: id) else { throw Exception(name: "E_BAD_ID", description: "Invalid id") }
    guard manager.state == .poweredOn else { throw Exception(name: "E_BT_OFF", description: "Bluetooth is off") }
    guard let p = manager.retrievePeripherals(withIdentifiers: [uuid]).first else {
      throw Exception(name: "E_UNKNOWN_DEVICE", description: "Strap not known to iOS; scan first")
    }
    stopScan()
    attach(p)
    if p.state == .connected {
      p.discoverServices([customService, hrService, batteryService])
    } else {
      manager.connect(p, options: nil)
    }
  }

  func disconnect() {
    if let p = peripheral { manager.cancelPeripheralConnection(p) }
    peripheral = nil
  }

  func write(base64: String, withResponse: Bool, promise: Promise) {
    guard let p = peripheral, p.state == .connected, let ch = cmdChar else {
      promise.reject("E_NOT_CONNECTED", "Strap not connected")
      return
    }
    guard let data = Data(base64Encoded: base64) else {
      promise.reject("E_BAD_DATA", "Invalid base64")
      return
    }
    if withResponse {
      writeAcks.append(promise)
      p.writeValue(data, for: ch, type: .withResponse)
    } else {
      p.writeValue(data, for: ch, type: .withoutResponse)
      promise.resolve(nil)
    }
  }

  private func attach(_ p: CBPeripheral) {
    peripheral = p
    p.delegate = self
    cmdChar = nil
    readySent = false
    pendingNotify.removeAll()
  }

  private func failPendingWrites(_ reason: String) {
    let acks = writeAcks
    writeAcks.removeAll()
    for a in acks { a.reject("E_DISCONNECTED", reason) }
  }

  // MARK: CBCentralManagerDelegate

  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    module?.emit("onState", ["state": stateName])
    if central.state == .poweredOn, wantsScan { startScan() }
    if central.state == .poweredOn, let p = peripheral, p.state == .connected {
      p.discoverServices([customService, hrService, batteryService])
    }
  }

  func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
    guard let p = (dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral])?.first else { return }
    attach(p)
    log("Restored peripheral \(p.identifier) state=\(p.state.rawValue)")
  }

  func centralManager(_ central: CBCentralManager, didDiscover p: CBPeripheral,
                      advertisementData: [String: Any], rssi: NSNumber) {
    let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? p.name ?? "WHOOP"
    module?.emit("onDiscover", ["id": p.identifier.uuidString, "name": name, "rssi": rssi.intValue])
  }

  func centralManager(_ central: CBCentralManager, didConnect p: CBPeripheral) {
    log("Connected, discovering services")
    p.discoverServices([customService, hrService, batteryService])
  }

  func centralManager(_ central: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
    module?.emit("onDisconnected", ["id": p.identifier.uuidString, "error": error?.localizedDescription ?? "connect failed"])
  }

  func centralManager(_ central: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
    failPendingWrites("disconnected")
    cmdChar = nil
    readySent = false
    module?.emit("onDisconnected", ["id": p.identifier.uuidString, "error": error?.localizedDescription])
  }

  // MARK: CBPeripheralDelegate

  func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
    for s in p.services ?? [] {
      switch s.uuid {
      case customService: p.discoverCharacteristics([cmdWrite, cmdNotify, eventNotify, dataNotify], for: s)
      case hrService: p.discoverCharacteristics([hrMeasurement], for: s)
      case batteryService: p.discoverCharacteristics([batteryLevel], for: s)
      default: break
      }
    }
  }

  func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
    for c in service.characteristics ?? [] {
      if c.uuid == cmdWrite {
        cmdChar = c
      } else if channelNames[c.uuid] != nil {
        pendingNotify.insert(c.uuid)
        p.setNotifyValue(true, for: c)
      }
    }
    maybeReady(p)
  }

  func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
    if let error { log("Notify failed for \(c.uuid): \(error.localizedDescription)") }
    pendingNotify.remove(c.uuid)
    maybeReady(p)
  }

  /// Ready once the command characteristic exists and every subscription has settled.
  private func maybeReady(_ p: CBPeripheral) {
    guard !readySent, cmdChar != nil, pendingNotify.isEmpty else { return }
    readySent = true
    module?.emit("onReady", ["id": p.identifier.uuidString, "name": p.name ?? "WHOOP"])
  }

  func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
    guard let value = c.value, let channel = channelNames[c.uuid] else { return }
    // Stamped here: a busy JS thread handles queued notifications late, all in the same second.
    let at = Date().timeIntervalSince1970 * 1000
    module?.emit("onNotify", ["channel": channel, "value": value.base64EncodedString(), "at": at])
  }

  func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
    guard !writeAcks.isEmpty else { return }
    let ack = writeAcks.removeFirst()
    if let error { ack.reject("E_WRITE", error.localizedDescription) } else { ack.resolve(nil) }
  }
}
