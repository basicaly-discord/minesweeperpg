import SwiftUI
import Charts
import UniformTypeIdentifiers

@main
struct Main {
    static func main() {
        if CommandLine.arguments.contains("--selftest") { selftest() }
        TrackerApp.main()
    }
    static func selftest() -> Never {
        func expect(_ ok: Bool, _ what: String) { if !ok { print("FAIL: \(what)"); exit(1) }; print("ok: \(what)") }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString)/runs.json")
        let site = #"{"app":"bvforge","version":1,"runs":[{"gameId":7,"mode":"beginner","result":"Won","time":10,"created":1767000000000,"bv":20,"leftClicks":20,"rightClicks":5,"chords":0},{"gameId":8,"mode":"dungeon","result":"Lost","time":3,"created":1767000001000}]}"#
        let imported = (try? Format.importJSON(Data(site.utf8))) ?? []
        expect(imported.count == 1 && imported[0].difficulty == "easy", "imports website export, skips other modes")
        expect(imported[0].bvs == 2 && imported[0].efficiency == 80, "3BV/s and efficiency")
        let store = Store(file: file); store.add(imported); store.add(imported)
        expect(store.runs.count == 1, "no duplicate on re-import")
        expect(Store(file: file).runs.count == 1, "data persists")
        expect(((try? Format.importJSON(Format.exportJSON(store.runs))) ?? []).count == 1, "JSON round trip")
        expect(Format.exportCSV(store.runs).split(separator: "\n").count == 2, "CSV export")
        let s = Stats(store.runs)
        expect(s.wins == 1 && s.best == 10 && s.winRate == 100, "statistics")
        exit(0)
    }
}

struct TrackerApp: App {
    @StateObject private var store = Store()
    var body: some Scene {
        WindowGroup("BVForge Tracker") { ContentView().environmentObject(store).frame(minWidth: 860, minHeight: 560) }
    }
}

func secs(_ v: Double?) -> String { v.map { String(format: "%.2fs", $0) } ?? "—" }

struct ContentView: View {
    @EnvironmentObject var store: Store
    @State private var page: String? = "Dashboard"
    @State private var difficulty = "all"
    @State private var days = 0
    var filtered: [Run] {
        let since = days == 0 ? Date.distantPast : Date().addingTimeInterval(Double(-days) * 86400)
        return store.runs.filter { (difficulty == "all" || $0.difficulty == difficulty) && $0.date >= since }
    }
    var body: some View {
        NavigationSplitView {
            List(["Dashboard", "History", "Graphs", "Compare", "Sessions"], id: \.self, selection: $page) { Text($0) }
        } detail: {
            Group {
                switch page {
                case "History": HistoryView(runs: filtered)
                case "Graphs": GraphView(runs: filtered)
                case "Compare": CompareView(runs: filtered)
                case "Sessions": SessionsView(runs: filtered)
                default: DashboardView(runs: filtered)
                }
            }
            .toolbar {
                Picker("Difficulty", selection: $difficulty) { Text("All").tag("all"); ForEach(difficulties, id: \.self) { Text($0.capitalized).tag($0) } }
                Picker("Period", selection: $days) { Text("All time").tag(0); Text("30 days").tag(30); Text("7 days").tag(7); Text("Today").tag(1) }
                AddButton()
                Button("Import") { importFile() }
                Menu("Export") {
                    Button("CSV") { save(Data(Format.exportCSV(filtered).utf8), "bvforge-runs.csv") }
                    Button("JSON") { if let d = try? Format.exportJSON(filtered) { save(d, "bvforge-runs.json") } }
                }
            }
        }
        .alert("Problem", isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) { Button("OK") {} } message: { Text(store.error ?? "") }
    }
    func importFile() {
        let p = NSOpenPanel(); p.allowedContentTypes = [.json]
        guard p.runModal() == .OK, let url = p.url else { return }
        do { store.add(try Format.importJSON(Data(contentsOf: url))) } catch { store.error = "That file is not a BVForge export." }
    }
    func save(_ data: Data, _ name: String) {
        let p = NSSavePanel(); p.nameFieldStringValue = name
        guard p.runModal() == .OK, let url = p.url else { return }
        do { try data.write(to: url) } catch { store.error = error.localizedDescription }
    }
}

struct AddButton: View {
    @EnvironmentObject var store: Store
    @State private var open = false
    @State private var difficulty = "easy"
    @State private var won = true
    @State private var time = ""
    @State private var bv = ""
    @State private var clicks = ""
    var seconds: Double? { Double(time.replacingOccurrences(of: ",", with: ".")).flatMap { $0 > 0 && $0 < 100000 ? $0 : nil } }
    var body: some View {
        Button("Add run") { open = true }.popover(isPresented: $open) {
            Form {
                Picker("Difficulty", selection: $difficulty) { ForEach(difficulties, id: \.self) { Text($0.capitalized).tag($0) } }
                Toggle("Won", isOn: $won)
                TextField("Time (seconds)", text: $time)
                TextField("3BV (optional)", text: $bv)
                TextField("Clicks (optional)", text: $clicks)
                Button("Save") {
                    guard let t = seconds else { return }
                    store.add([Run(date: Date(), difficulty: difficulty, won: won, time: t, bv: Int(bv), clicks: Int(clicks))])
                    time = ""; bv = ""; clicks = ""; open = false
                }.disabled(seconds == nil).keyboardShortcut(.defaultAction)
            }.padding().frame(width: 280)
        }
    }
}

struct DashboardView: View {
    let runs: [Run]
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if runs.isEmpty { Text("No runs yet. Use Add run, or Import the JSON file from Run History on bvforge.onrender.com.").foregroundStyle(.secondary) }
                ForEach(difficulties, id: \.self) { d in
                    let mine = runs.filter { $0.difficulty == d }
                    if !mine.isEmpty {
                        let s = Stats(mine)
                        GroupBox(d.capitalized) {
                            HStack(spacing: 28) {
                                stat("Personal best", secs(s.best)); stat("Average", secs(s.average)); stat("Last 5 wins", secs(s.recent))
                                stat("Spread (±)", secs(s.spread)); stat("Wins / losses", "\(s.wins) / \(s.played - s.wins)")
                                stat("Win rate", s.winRate.map { String(format: "%.0f%%", $0) } ?? "—")
                                stat("Best 3BV/s", mine.compactMap { $0.bvs }.max().map { String(format: "%.2f", $0) } ?? "—")
                                stat("Best efficiency", mine.compactMap { $0.efficiency }.max().map { String(format: "%.0f%%", $0) } ?? "—")
                                Spacer()
                            }.padding(6)
                        }
                        if let a = s.average, let r = s.recent { Text(r < a ? "Your last 5 \(d) wins are \(secs(a - r)) faster than your average." : "Your last 5 \(d) wins are \(secs(r - a)) slower than your average.").font(.callout) }
                    }
                }
            }.padding()
        }
    }
    func stat(_ label: String, _ value: String) -> some View { VStack(alignment: .leading) { Text(label).font(.caption).foregroundStyle(.secondary); Text(value).font(.title3).monospacedDigit() } }
}

struct HistoryView: View {
    @EnvironmentObject var store: Store
    let runs: [Run]
    @State private var search = ""
    @State private var sort = "Newest"
    @State private var selected = Set<UUID>()
    @State private var confirm = false
    var rows: [Run] {
        let q = search.lowercased()
        let list = runs.filter { q.isEmpty || "\($0.difficulty) \($0.won ? "win" : "loss") \($0.sourceID ?? "") \($0.source) \($0.date.formatted())".lowercased().contains(q) }
        switch sort {
        case "Fastest": return list.sorted { $0.won != $1.won ? $0.won : $0.time < $1.time }
        case "3BV/s": return list.sorted { ($0.bvs ?? 0) > ($1.bvs ?? 0) }
        default: return list.sorted { $0.date > $1.date }
        }
    }
    var body: some View {
        VStack {
            HStack {
                TextField("Search", text: $search)
                Picker("Sort", selection: $sort) { ForEach(["Newest", "Fastest", "3BV/s"], id: \.self) { Text($0) } }.frame(width: 180)
                Button("Delete", role: .destructive) { confirm = true }.disabled(selected.isEmpty)
            }.padding([.horizontal, .top])
            Table(rows, selection: $selected) {
                TableColumn("Date") { Text($0.date.formatted(date: .abbreviated, time: .shortened)) }
                TableColumn("Difficulty") { Text($0.difficulty.capitalized) }
                TableColumn("Result") { Text($0.won ? "Win" : "Loss") }
                TableColumn("Time") { Text(secs($0.time)) }
                TableColumn("3BV") { Text($0.bv.map(String.init) ?? "—") }
                TableColumn("3BV/s") { Text($0.bvs.map { String(format: "%.2f", $0) } ?? "—") }
                TableColumn("Efficiency") { Text($0.efficiency.map { String(format: "%.0f%%", $0) } ?? "—") }
            }
        }
        .confirmationDialog("Delete \(selected.count) run(s)? This cannot be undone.", isPresented: $confirm) { Button("Delete", role: .destructive) { store.delete(selected); selected = [] } }
    }
}

struct GraphView: View {
    let runs: [Run]
    @State private var metric = "Time"
    func value(_ r: Run) -> Double? { metric == "Time" ? (r.won ? r.time : nil) : metric == "3BV/s" ? r.bvs : r.efficiency }
    var body: some View {
        VStack {
            Picker("Show", selection: $metric) { ForEach(["Time", "3BV/s", "Efficiency"], id: \.self) { Text($0) } }.pickerStyle(.segmented).frame(width: 320)
            let points = runs.filter { value($0) != nil }.sorted { $0.date < $1.date }
            if points.isEmpty { Spacer(); Text("No wins with this measure in the current filter.").foregroundStyle(.secondary); Spacer() }
            else {
                Chart(points) { r in
                    LineMark(x: .value("Date", r.date), y: .value(metric, value(r)!)).foregroundStyle(by: .value("Difficulty", r.difficulty.capitalized))
                    PointMark(x: .value("Date", r.date), y: .value(metric, value(r)!)).foregroundStyle(by: .value("Difficulty", r.difficulty.capitalized))
                }
            }
        }.padding()
    }
}

struct CompareView: View {
    let runs: [Run]
    @State private var a: UUID?
    @State private var b: UUID?
    var body: some View {
        let sorted = runs.sorted { $0.date > $1.date }
        let picked = [a, b].compactMap { id in sorted.first { $0.id == id } }
        Form {
            ForEach(0..<2) { i in
                Picker(i == 0 ? "First run" : "Second run", selection: i == 0 ? $a : $b) {
                    Text("Choose").tag(UUID?.none)
                    ForEach(sorted) { Text("\($0.date.formatted(date: .numeric, time: .shortened)) · \($0.difficulty) · \(secs($0.time))").tag(UUID?.some($0.id)) }
                }
            }
            if picked.count == 2 {
                LabeledContent("Time difference", value: secs(picked[1].time - picked[0].time))
                ForEach(picked) { r in LabeledContent("\(r.difficulty.capitalized), \(r.won ? "win" : "loss")", value: "\(secs(r.time)) · 3BV/s \(r.bvs.map { String(format: "%.2f", $0) } ?? "—") · eff. \(r.efficiency.map { String(format: "%.0f%%", $0) } ?? "—")") }
            }
        }.padding()
    }
}

struct SessionsView: View {
    let runs: [Run]
    var body: some View {
        List(Array(sessions(runs).reversed().enumerated()), id: \.offset) { _, list in
            let s = Stats(list)
            VStack(alignment: .leading) {
                Text(list[0].date.formatted(date: .abbreviated, time: .shortened)).bold()
                Text("\(s.played) runs · \(s.wins) wins · best \(secs(s.best)) · average \(secs(s.average))").foregroundStyle(.secondary)
            }
        }
    }
}
