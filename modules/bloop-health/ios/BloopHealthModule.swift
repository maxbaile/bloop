import ExpoModulesCore
import HealthKit

/// Write-only Apple Health export. Bloop never reads Health data.
///
/// Every write "replaces a window": Bloop first deletes the samples IT wrote of that type starting
/// inside [from, to), then saves the fresh ones. Recomputed nights and re-sent minutes therefore
/// never duplicate, and other apps' data is never touched (deletion is filtered by source).
public class BloopHealthModule: Module {
  private let store = HKHealthStore()

  private static let quantities: [String: (HKQuantityTypeIdentifier, HKUnit)] = [
    "heartRate": (.heartRate, HKUnit.count().unitDivided(by: .minute())),
    "restingHeartRate": (.restingHeartRate, HKUnit.count().unitDivided(by: .minute())),
    "hrv": (.heartRateVariabilitySDNN, HKUnit.secondUnit(with: .milli)),
    "respiratoryRate": (.respiratoryRate, HKUnit.count().unitDivided(by: .minute())),
  ]

  private static var shareTypes: Set<HKSampleType> {
    var s: Set<HKSampleType> = [HKCategoryType(.sleepAnalysis), HKWorkoutType.workoutType(), HKQuantityType(.activeEnergyBurned)]
    for (id, _) in quantities.values { s.insert(HKQuantityType(id)) }
    return s
  }

  public func definition() -> ModuleDefinition {
    Name("BloopHealth")

    Function("isAvailable") { () -> Bool in
      HKHealthStore.isHealthDataAvailable()
    }

    /// Shows the Health permission sheet (only the first time, iOS remembers the answer).
    AsyncFunction("requestAuthorization") { (promise: Promise) in
      self.store.requestAuthorization(toShare: Self.shareTypes, read: []) { ok, error in
        if let error { promise.reject(error) } else { promise.resolve(ok) }
      }
    }

    /// Types the user allowed Bloop to write.
    Function("authorizedTypes") { () -> [String] in
      var out: [String] = []
      for (key, (id, _)) in Self.quantities where self.store.authorizationStatus(for: HKQuantityType(id)) == .sharingAuthorized {
        out.append(key)
      }
      if self.store.authorizationStatus(for: HKCategoryType(.sleepAnalysis)) == .sharingAuthorized { out.append("sleep") }
      if self.store.authorizationStatus(for: HKWorkoutType.workoutType()) == .sharingAuthorized { out.append("workout") }
      return out.sorted()
    }

    /// samples: [[startSec, endSec, value]]
    AsyncFunction("replaceQuantity") { (key: String, from: Double, to: Double, samples: [[Double]], promise: Promise) in
      guard let (id, unit) = Self.quantities[key] else { return promise.reject("E_TYPE", "Unknown type \(key)") }
      let type = HKQuantityType(id)
      let objects: [HKObject] = samples.compactMap { s in
        guard s.count == 3 else { return nil }
        return HKQuantitySample(
          type: type, quantity: HKQuantity(unit: unit, doubleValue: s[2]),
          start: Date(timeIntervalSince1970: s[0]), end: Date(timeIntervalSince1970: s[1]))
      }
      self.replace(type, from: from, to: to, with: objects, promise: promise)
    }

    /// segments: [[startSec, endSec, stage]] with stage 0 in bed, 1 awake, 2 core, 3 deep, 4 REM.
    AsyncFunction("replaceSleep") { (from: Double, to: Double, segments: [[Double]], promise: Promise) in
      let type = HKCategoryType(.sleepAnalysis)
      let values: [HKCategoryValueSleepAnalysis] = [.inBed, .awake, .asleepCore, .asleepDeep, .asleepREM]
      let objects: [HKObject] = segments.compactMap { s in
        guard s.count == 3, let v = values[safe: Int(s[2])], s[1] > s[0] else { return nil }
        return HKCategorySample(
          type: type, value: v.rawValue,
          start: Date(timeIntervalSince1970: s[0]), end: Date(timeIntervalSince1970: s[1]))
      }
      self.replace(type, from: from, to: to, with: objects, promise: promise)
    }

    /// workouts: [[startSec, endSec, kcal]]
    AsyncFunction("replaceWorkouts") { (from: Double, to: Double, workouts: [[Double]], promise: Promise) in
      let objects: [HKObject] = workouts.compactMap { w in
        guard w.count == 3, w[1] > w[0] else { return nil }
        let start = Date(timeIntervalSince1970: w[0])
        let end = Date(timeIntervalSince1970: w[1])
        return HKWorkout(
          activityType: .other, start: start, end: end, duration: end.timeIntervalSince(start),
          totalEnergyBurned: HKQuantity(unit: .kilocalorie(), doubleValue: w[2]), totalDistance: nil,
          metadata: [HKMetadataKeyIndoorWorkout: false])
      }
      self.replace(HKWorkoutType.workoutType(), from: from, to: to, with: objects, promise: promise)
    }
  }

  private func replace(_ type: HKSampleType, from: Double, to: Double, with objects: [HKObject], promise: Promise) {
    let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [
      HKQuery.predicateForObjects(from: HKSource.default()),
      HKQuery.predicateForSamples(
        withStart: Date(timeIntervalSince1970: from), end: Date(timeIntervalSince1970: to), options: .strictStartDate),
    ])
    store.deleteObjects(of: type, predicate: predicate) { _, _, error in
      // "No data" is not a failure; anything else (locked device, no permission) is.
      if let error = error as? HKError, error.code != .errorNoData { return promise.reject(error) }
      guard !objects.isEmpty else { return promise.resolve(0) }
      self.store.save(objects) { ok, error in
        if let error { promise.reject(error) } else { promise.resolve(ok ? objects.count : 0) }
      }
    }
  }
}

private extension Array {
  subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}
