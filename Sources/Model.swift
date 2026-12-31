import Foundation

struct Run: Codable, Identifiable, Hashable {
    var id = UUID()
    var date: Date
    var difficulty: String   // easy, intermediate, expert
    var won: Bool
    var time: Double
    var bv: Int?
    var clicks: Int?
    var source: String = "manual"
    var sourceID: String? = nil

    var bvs: Double? { if won, let b = bv, time > 0 { return Double(b) / time }; return nil }
    var efficiency: Double? { if won, let b = bv, let c = clicks, c > 0 { return Double(b) / Double(c) * 100 }; return nil }
}

let difficulties = ["easy", "intermediate", "expert"]

struct Stats {
    let played, wins: Int
    let best, average, recent, spread: Double?
    init(_ runs: [Run]) {
        played = runs.count
        let t = runs.filter { $0.won }.sorted { $0.date < $1.date }.map { $0.time }
        wins = t.count
        best = t.min()
        average = t.isEmpty ? nil : t.reduce(0, +) / Double(t.count)
        let last = Array(t.suffix(5))
        recent = last.count < 5 ? nil : last.reduce(0, +) / 5
        if let a = average, t.count > 1 { spread = (t.reduce(0) { $0 + ($1 - a) * ($1 - a) } / Double(t.count)).squareRoot() } else { spread = nil }
    }
    var winRate: Double? { played == 0 ? nil : Double(wins) / Double(played) * 100 }
}

/// Runs separated by less than 30 minutes belong to one session.
func sessions(_ runs: [Run]) -> [[Run]] {
    var out: [[Run]] = []
    for r in runs.sorted(by: { $0.date < $1.date }) {
        if let last = out.last?.last, r.date.timeIntervalSince(last.date) < 1800 { out[out.count - 1].append(r) }
        else { out.append([r]) }
    }
    return out
}

enum Format {
    /// Reads the JSON made by "Export JSON" on the BVForge Run History page, or this app's own export.
    static func importJSON(_ data: Data) throws -> [Run] {
        struct Site: Decodable {
            struct Row: Decodable { let gameId: Int; let mode: String; let result: String; let time: Double; let created: Double; let bv: Int?; let leftClicks: Int?; let rightClicks: Int?; let chords: Int? }
            let app: String; let runs: [Row]
        }
        if let site = try? JSONDecoder().decode(Site.self, from: data), site.app == "bvforge" {
            return site.runs.compactMap { r in
                let d = r.mode == "beginner" ? "easy" : r.mode
                guard difficulties.contains(d) else { return nil }
                let clicks = (r.leftClicks ?? 0) + (r.rightClicks ?? 0) + (r.chords ?? 0)
                return Run(date: Date(timeIntervalSince1970: r.created / 1000), difficulty: d, won: r.result == "Won", time: r.time, bv: r.bv, clicks: clicks > 0 ? clicks : nil, source: "bvforge", sourceID: String(r.gameId))
            }
        }
        let dec = JSONDecoder(); dec.dateDecodingStrategy = .iso8601
        return try dec.decode([Run].self, from: data)
    }
    static func exportJSON(_ runs: [Run]) throws -> Data {
        let enc = JSONEncoder(); enc.dateEncodingStrategy = .iso8601; enc.outputFormatting = .prettyPrinted
        return try enc.encode(runs)
    }
    static func exportCSV(_ runs: [Run]) -> String {
        let f = ISO8601DateFormatter()
        return "date,difficulty,result,time,3bv,3bv_per_s,clicks,efficiency,source\n" + runs.map { r in
            [f.string(from: r.date), r.difficulty, r.won ? "win" : "loss", String(format: "%.2f", r.time), r.bv.map(String.init) ?? "", r.bvs.map { String(format: "%.2f", $0) } ?? "", r.clicks.map(String.init) ?? "", r.efficiency.map { String(format: "%.1f", $0) } ?? "", r.source].joined(separator: ",")
        }.joined(separator: "\n") + "\n"
    }
    /// Adds runs that are not already present (same id, or same BVForge run number).
    static func merge(_ old: [Run], _ new: [Run]) -> [Run] {
        var ids = Set(old.map { $0.id }), ext = Set(old.compactMap { $0.sourceID })
        var out = old
        for r in new {
            if ids.contains(r.id) { continue }
            if let s = r.sourceID, ext.contains(s) { continue }
            ids.insert(r.id); if let s = r.sourceID { ext.insert(s) }
            out.append(r)
        }
        return out
    }
}

final class Store: ObservableObject {
    @Published private(set) var runs: [Run] = []
    @Published var error: String?
    private let file: URL
    init(file: URL? = nil) {
        self.file = file ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("BVForgeTracker/runs.json")
        guard FileManager.default.fileExists(atPath: self.file.path) else { return }
        do { runs = try Format.importJSON(Data(contentsOf: self.file)) }
        catch {
            // keep the unreadable file instead of overwriting it
            try? FileManager.default.moveItem(at: self.file, to: self.file.appendingPathExtension("damaged-\(Int(Date().timeIntervalSince1970))"))
            self.error = "The saved data could not be read. It was set aside and not deleted."
        }
    }
    func add(_ new: [Run]) { runs = Format.merge(runs, new); save() }
    func delete(_ ids: Set<UUID>) { runs.removeAll { ids.contains($0.id) }; save() }
    private func save() {
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Format.exportJSON(runs).write(to: file, options: .atomic)
        } catch { self.error = "Could not save: \(error.localizedDescription)" }
    }
}
