import AVKit
import SwiftUI

struct Palette {
    let dark: Bool
    var table: Color { dark ? Color(white: 0.07) : Color(white: 0.74) }   // gris neutro: no altera cómo se ve el color
    var panel: Color { dark ? rgb(0x161616) : rgb(0xF7F6F1) }
    var well: Color { dark ? rgb(0x282828) : rgb(0xE6E5DE) }
    var ink: Color { dark ? rgb(0xF7F6F1) : rgb(0x0B0B0B) }
    var soft: Color { dark ? rgb(0xB0AFA9) : rgb(0x4D4C47) }
    var mark: Color { rgb(0xE96329) }
    var markInk: Color { dark ? rgb(0xF58350) : rgb(0xA83C0D) }
    private func rgb(_ v: Int) -> Color { Color(.sRGB, red: Double(v >> 16 & 255) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255) }
}

/// Miniaturas vivas y colores de los filtros.
@MainActor
final class Filters: ObservableObject {
    @Published var thumbs: [String: CGImage] = [:]
    @Published private(set) var cubes: [String: ColorCube] = [:]
    var visible: Set<String> = []

    func load(_ id: String, from editor: Editor) async {
        guard !id.isEmpty, cubes[id] == nil, let cube = await editor.cube(for: id) else { return }
        cubes[id] = cube
    }
    func refresh(_ frame: CIImage) async {
        let jobs = visible.map { ($0, cubes[$0]) }.filter { $0.0.isEmpty || $0.1 != nil }
        let made = await Task.detached(priority: .utility) { () -> [String: CGImage] in
            let look = ViewfinderLook(ratio: 1)
            let small = look.render(frame, mask: nil, to: CGSize(width: 160, height: 160))
            return jobs.reduce(into: [:]) { out, job in
                let image = job.1?.apply(to: small, amount: 1) ?? small
                out[job.0] = Look.context.createCGImage(image, from: small.extent, format: .RGBA8, colorSpace: Look.sRGB)
            }
        }.value
        thumbs.merge(made) { $1 }
    }
}

enum Dial: String, CaseIterable, Identifiable {
    case iso = "ISO", speed = "Velocidad", aperture = "Apertura", focus = "Enfoque", kelvin = "Blancos", bias = "Exposición"
    var id: String { rawValue }
}

struct CameraScreen: View {
    @ObservedObject var editor: Editor
    let request: CameraRequest

    @StateObject private var camera = Camera()
    @StateObject private var filters = Filters()
    @Environment(\.scenePhase) private var scene
    @AppStorage("guardarOriginal") private var keepOriginal = true

    @State private var set = ""
    @State private var filter = ""
    @State private var strength = 1.0
    @State private var dial = Dial.bias
    @State private var aperture = 0
    @State private var focus = CGPoint(x: 0.5, y: 0.5)
    @State private var tapped = false
    @State private var ratio = 4.0 / 3
    @State private var timer = 0
    @State private var count = 0
    @State private var grid = false
    @State private var shooting = false
    @State private var blink = false
    @State private var problem: String?
    @State private var pinch: Double?

    private var colors: Palette { Palette(dark: request.dark) }
    private var limits: Limits { camera.limits }

    var body: some View {
        VStack(spacing: 0) {
            top
            stage
            controls
        }
        .foregroundStyle(colors.ink)
        .tint(colors.ink)
        .background(colors.panel.ignoresSafeArea())
        .font(.system(size: 15))
        .onCameraCaptureEvent { if $0.phase == .ended { shoot() } } // botones de volumen y Control de Cámara
        .task {
            strength = request.k / 100
            filter = request.filter ?? ""
            set = request.sets.first { s in s.id != "favoritos" && s.filters.contains { $0.id == filter } }?.id ?? request.sets.first { $0.id != "favoritos" }?.id ?? ""
            await camera.start()
            await filters.load(filter, from: editor)
        }
        .task {
            while !Task.isCancelled {
                if let frame = camera.engine.frame { await filters.refresh(frame) }
                try? await Task.sleep(for: .milliseconds(700))
            }
        }
        .onDisappear { camera.stop() }
        .onChange(of: scene) { _, now in
            if now == .background { camera.stop() } else if now == .active, camera.phase != .starting { Task { await camera.start() } }
        }
        .onChange(of: aperture) { _, a in camera.engine.wantsMask = a > 0 }
        .alert("No se ha podido hacer la foto", isPresented: .init(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("Vale") {}
        } message: { Text(problem ?? "") }
    }

    // MARK: Barra superior

    private var top: some View {
        HStack(spacing: 8) {
            icon("xmark", "Cerrar cámara") { close() }
            Spacer()
            if limits.flash { icon(camera.flash ? "bolt.fill" : "bolt.slash", "Flash", on: camera.flash) { camera.flash.toggle() } }
            pill(timer == 0 ? "No" : "\(timer) s", symbol: "timer", label: "Temporizador") { timer = [0: 3, 3: 10][timer] ?? 0 }
            icon("grid", "Cuadrícula", on: grid) { grid.toggle() }
            pill(ratio == 1 ? "1:1" : ratio > 1.5 ? "16:9" : "4:3", label: "Proporción") { ratio = ratio == 1 ? 16.0 / 9 : ratio > 1.5 ? 4.0 / 3 : 1 }
            pill("Original", label: "Guardar también el original sin filtro en Fotos", on: keepOriginal) { keepOriginal.toggle() }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }
    private func icon(_ symbol: String, _ label: String, on: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: symbol).frame(width: 40, height: 40).background(on ? colors.ink : .clear, in: .rect(cornerRadius: 8)).foregroundStyle(on ? colors.panel : colors.ink) }
            .accessibilityLabel(label).accessibilityAddTraits(on ? .isSelected : [])
    }
    private func pill(_ text: String, symbol: String? = nil, label: String, on: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) { if let symbol { Image(systemName: symbol) }; Text(text).monospacedDigit() }
                .font(.system(size: 14, weight: .medium)).padding(.horizontal, 10).frame(height: 40)
                .background(on ? colors.ink : colors.well, in: .rect(cornerRadius: 8)).foregroundStyle(on ? colors.panel : colors.ink)
        }
        .accessibilityLabel(label).accessibilityValue(on ? "Sí" : text).accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: Visor

    private var look: ViewfinderLook {
        ViewfinderLook(cube: filters.cubes[filter], amount: strength, blur: blurRadius, focus: focus, ratio: ratio)
    }
    private var blurRadius: Double { request.blur.indices.contains(aperture) ? request.blur[aperture] : 0 }

    private var stage: some View {
        ZStack {
            colors.table
            // En el simulador la foto de ejemplo es apaisada; el sensor, girado, siempre da vertical.
            Viewfinder(engine: camera.engine, look: look)
                .overlay { if grid { GridLines().stroke(.white.opacity(0.5), lineWidth: 1) } }
                .overlay { if blink { Color.black } }
                .overlay { GeometryReader { g in marks(g.size) } }
                .aspectRatio(portrait ? 1 / ratio : ratio, contentMode: .fit)
                .accessibilityElement().accessibilityLabel("Visor").accessibilityIdentifier("visor")
            if case .failed(let why) = camera.phase {
                VStack(spacing: 14) {
                    Text(why).multilineTextAlignment(.center)
                    Button("Abrir Ajustes") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }.buttonStyle(.bordered)
                }
                .padding(28).frame(maxWidth: .infinity, maxHeight: .infinity).background(colors.table)
            }
            if count > 0 { Text("\(count)").font(.system(size: 120, weight: .bold)).foregroundStyle(.white).shadow(radius: 10) }
        }
        .clipped()
    }
    private var portrait: Bool {
        #if targetEnvironment(simulator)
        false
        #else
        true
        #endif
    }
    private func marks(_ size: CGSize) -> some View {
        Color.clear.contentShape(.rect)
            .onTapGesture { p in
                focus = CGPoint(x: p.x / size.width, y: p.y / size.height)
                // El visor puede ser un recorte del sensor 4:3.
                let k = (4.0 / 3) / ratio
                camera.engine.aim(at: ratio > 1.4 ? CGPoint(x: 0.5 + (focus.x - 0.5) * k, y: focus.y) : CGPoint(x: focus.x, y: 0.5 + (focus.y - 0.5) / k))
                tapped = true
                Task { try? await Task.sleep(for: .seconds(1.2)); tapped = false }
            }
            .gesture(MagnifyGesture().onChanged { v in
                let from = pinch ?? camera.settings.zoom
                pinch = from
                zoom(from * v.magnification)
            }.onEnded { _ in pinch = nil })
            .overlay(alignment: .topLeading) {
                if tapped {
                    Rectangle().stroke(.white, lineWidth: 2).shadow(color: .black, radius: 1).frame(width: 70, height: 70)
                        .position(x: focus.x * size.width, y: focus.y * size.height).allowsHitTesting(false)
                }
            }
    }
    private func zoom(_ z: Double) { camera.settings.zoom = min(limits.zoom.upperBound, max(limits.zoom.lowerBound, z)) }

    // MARK: Mandos

    private var controls: some View {
        VStack(spacing: 8) {
            zoomRow
            filterRow
            strip
            dials
            dialRow
            Text(note).font(.system(size: 13)).foregroundStyle(colors.soft).frame(maxWidth: .infinity, minHeight: 34, alignment: .topLeading)
            shutterRow
        }
        .padding(.horizontal, 14)
        .padding(.top, 8)
        .padding(.bottom, 6)
    }

    private func zoomName(_ z: Double) -> String { String(format: z < 10 ? "%.1f" : "%.0f", z).replacingOccurrences(of: ".0", with: "").replacingOccurrences(of: ".", with: ",") + "×" }
    private var stops: [Double] { Array(Swift.Set(limits.lenses + [1, 2, 8])).filter { limits.zoom.contains($0) }.sorted() }
    private var zoomRow: some View {
        HStack(spacing: 6) {
            ForEach(stops, id: \.self) { z in
                let on = abs(camera.settings.zoom - z) < 0.05
                Button(zoomName(z)) { zoom(z) }
                    .font(.system(size: 14, weight: .medium)).frame(minWidth: 40, minHeight: 36)
                    .background(on ? colors.ink : colors.well, in: .rect(cornerRadius: 8)).foregroundStyle(on ? colors.panel : colors.ink)
                    .accessibilityAddTraits(on ? .isSelected : [])
            }
            Slider(value: .init(get: { log(camera.settings.zoom) }, set: { zoom(exp($0)) }), in: log(limits.zoom.lowerBound)...log(limits.zoom.upperBound))
                .accessibilityLabel("Zoom").accessibilityValue(zoomName(camera.settings.zoom))
            Text(zoomName(camera.settings.zoom)).font(.system(size: 14)).monospacedDigit().frame(width: 44, alignment: .trailing)
        }
    }

    private var filterRow: some View {
        HStack(spacing: 12) {
            Picker("Colección de filtros", selection: $set) { ForEach(request.sets) { Text($0.name).tag($0.id) } }
                .pickerStyle(.menu).labelsHidden().frame(minHeight: 38).background(colors.well, in: .rect(cornerRadius: 8))
            Slider(value: $strength).disabled(filter.isEmpty).accessibilityLabel("Fuerza del filtro")
        }
    }
    private var strip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: 3) {
                ForEach([FilterItem(id: "", name: "Sin filtro")] + (request.sets.first { $0.id == set }?.filters ?? [])) { f in
                    let on = f.id == filter
                    Button { filter = f.id } label: {
                        VStack(spacing: 3) {
                            ZStack {
                                Color(white: 0.15)
                                if let t = filters.thumbs[f.id] { Image(decorative: t, scale: 1).resizable().scaledToFill() }
                            }
                            .frame(width: 66, height: 66).clipped()
                            .overlay { if on { Rectangle().strokeBorder(colors.mark, lineWidth: 3) } }
                            Text(f.name).font(.system(size: 12, weight: on ? .semibold : .regular).width(.condensed)).lineLimit(1).frame(width: 66)
                                .foregroundStyle(on ? Palette(dark: true).markInk : Color(white: 0.86))
                        }
                    }
                    .accessibilityLabel(f.name).accessibilityAddTraits(on ? .isSelected : [])
                    .onAppear { filters.visible.insert(f.id); Task { await filters.load(f.id, from: editor) } }
                    .onDisappear { filters.visible.remove(f.id) }
                }
            }
            .padding(6)
        }
        .frame(height: 98)
        .background(.black)
        .sensoryFeedback(.selection, trigger: filter)
    }

    private var shown: [Dial] { camera.settings.manual ? Dial.allCases : [.bias, .aperture] }
    private var dials: some View {
        HStack(spacing: 4) {
            ForEach(shown) { d in
                let on = d == dial
                Button { dial = d } label: {
                    VStack(spacing: 1) {
                        Text(d.rawValue).font(.system(size: 11)).opacity(0.85)
                        Text(value(d)).font(.system(size: 14, weight: .semibold)).monospacedDigit()
                    }
                    .lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity, minHeight: 46)
                    .background(on ? colors.ink : colors.well, in: .rect(cornerRadius: 8)).foregroundStyle(on ? colors.panel : colors.ink)
                }
                .accessibilityLabel(d.rawValue).accessibilityValue(value(d)).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private var isoList: [Double] { Exposure.within(Exposure.isos, limits.iso) }
    private var speedList: [Double] { Exposure.within(Exposure.speeds, limits.speed) }
    /// Posiciones del dial y la que está puesta.
    private var track: (count: Int, index: Int) {
        let s = camera.settings, now = camera.reading
        switch dial {
        case .iso: return (isoList.count, Exposure.nearest(isoList, s.iso ?? max(1, now.iso)))
        case .speed: return (speedList.count, Exposure.nearest(speedList, s.speed ?? max(1e-5, now.speed)))
        case .aperture: return (request.stops.count, aperture)
        case .focus: return (101, Int(((s.focus ?? 0.5) * 100).rounded()))
        case .kelvin: return (Exposure.kelvins.count, Exposure.nearest(Exposure.kelvins, s.kelvin ?? 5200))
        case .bias: return (Exposure.biases.count, Exposure.biases.indices.min { abs(Exposure.biases[$0] - s.bias) < abs(Exposure.biases[$1] - s.bias) } ?? 0)
        }
    }
    private func turn(to i: Int) {
        switch dial {
        case .iso: camera.settings.iso = isoList[min(i, isoList.count - 1)]
        case .speed: camera.settings.speed = speedList[min(i, speedList.count - 1)]
        case .aperture: aperture = i
        case .focus: camera.settings.focus = Double(i) / 100
        case .kelvin: camera.settings.kelvin = Exposure.kelvins[i]
        case .bias: camera.settings.bias = Exposure.biases[i]
        }
    }
    private var isAuto: Bool? {
        switch dial {
        case .iso: camera.settings.iso == nil
        case .speed: camera.settings.speed == nil
        case .focus: camera.settings.focus == nil
        case .kelvin: camera.settings.kelvin == nil
        default: nil
        }
    }
    private func toggleAuto() {
        guard isAuto == false else { return turn(to: track.index) } // parte de lo que la cámara usa ahora
        switch dial {
        case .iso: camera.settings.iso = nil
        case .speed: camera.settings.speed = nil
        case .focus: camera.settings.focus = nil
        case .kelvin: camera.settings.kelvin = nil
        default: break
        }
    }
    private var available: Bool {
        switch dial {
        case .focus: limits.focus
        case .kelvin: limits.kelvin
        case .bias: !(camera.settings.manual && camera.settings.iso != nil && camera.settings.speed != nil)
        default: true
        }
    }
    private func value(_ d: Dial) -> String {
        let s = camera.settings
        switch d {
        case .iso: return s.iso.map { "\(Int($0))" } ?? "Auto"
        case .speed: return s.speed.map(Exposure.speedName) ?? "Auto"
        case .aperture: return aperture == 0 ? "No" : "f/" + String(format: "%g", request.stops[aperture]).replacingOccurrences(of: ".", with: ",")
        case .focus: return s.focus.map { "\(Int(($0 * 100).rounded()))" } ?? "Auto"
        case .kelvin: return s.kelvin.map { "\(Int($0)) K" } ?? "Auto"
        case .bias: return (s.bias > 0.01 ? "+" : "") + String(format: "%.1f", s.bias).replacingOccurrences(of: ".", with: ",")
        }
    }
    private var note: String {
        let now = camera.reading, live = now.speed > 0 ? "Ahora: ISO \(Int(now.iso)), \(Exposure.speedName(now.speed)). " : ""
        switch dial {
        case .iso: return live + "Más ISO da más luz y más grano."
        case .speed: return live + "Rápida congela el movimiento; lenta lo deja movido. Desde 1/15, apoya el iPhone."
        case .aperture: return "Desenfoque simulado: la lente es fija\(limits.aperture > 0 ? ", f/" + String(format: "%.2f", limits.aperture).replacingOccurrences(of: ".", with: ",") : ""). Si no hay personas, toca lo que quieras nítido."
        case .focus: return available ? "0 enfoca lo más cercano y 100 lo más lejano." : "Esta cámara tiene el enfoque fijo."
        case .kelvin: return available ? "Menos kelvin enfría la foto; más, la calienta." : "Esta cámara no deja fijar los blancos."
        case .bias: return available ? live + "Aclara u oscurece la foto." : "Con ISO y velocidad fijos no se aplica. Deja uno en Auto."
        }
    }
    private var dialRow: some View {
        HStack(spacing: 10) {
            if let auto = isAuto {
                Button("Auto") { toggleAuto() }.font(.system(size: 14, weight: .medium)).frame(width: 56, height: 38)
                    .background(auto ? colors.ink : colors.well, in: .rect(cornerRadius: 8)).foregroundStyle(auto ? colors.panel : colors.ink)
                    .accessibilityAddTraits(auto ? .isSelected : []).accessibilityIdentifier("dial-auto")
            }
            Slider(value: .init(get: { Double(track.index) }, set: { turn(to: Int($0.rounded())) }), in: 0...Double(max(1, track.count - 1)), step: 1)
                .accessibilityLabel(dial.rawValue).accessibilityValue(value(dial)).accessibilityIdentifier("dial")
            Text(dial == .aperture ? "Simulado" : "Real").font(.system(size: 13, weight: .semibold)).foregroundStyle(dial == .aperture ? colors.soft : colors.markInk).frame(width: 64, alignment: .trailing)
        }
        .disabled(!available).opacity(available ? 1 : 0.45)
        .frame(minHeight: 40)
        .sensoryFeedback(.selection, trigger: track.index)
    }

    private var shutterRow: some View {
        HStack {
            HStack(spacing: 4) { mode("Auto", false); mode("Manual", true) }.frame(maxWidth: .infinity, alignment: .leading)
            Button(action: shoot) {
                Circle().fill(colors.mark).frame(width: 60, height: 60).padding(5).overlay(Circle().stroke(colors.ink, lineWidth: 3))
            }
            .disabled(camera.phase != .running || shooting).opacity(camera.phase == .running && !shooting ? 1 : 0.4)
            .accessibilityLabel("Hacer foto").accessibilityIdentifier("disparo")
            Button { camera.settings.front.toggle(); camera.settings.zoom = 1 } label: {
                Image(systemName: "arrow.triangle.2.circlepath.camera").font(.system(size: 19)).frame(width: 52, height: 44).background(colors.well, in: .rect(cornerRadius: 8))
            }
            .accessibilityLabel("Cambiar entre cámara trasera y delantera").frame(maxWidth: .infinity, alignment: .trailing)
        }
    }
    private func mode(_ name: String, _ manual: Bool) -> some View {
        let on = camera.settings.manual == manual
        return Button(name) { camera.settings.manual = manual; dial = manual ? .iso : .bias }
            .font(.system(size: 15, weight: .medium)).padding(.horizontal, 12).frame(height: 44)
            .background(on ? colors.ink : colors.well, in: .rect(cornerRadius: 8)).foregroundStyle(on ? colors.panel : colors.ink)
            .accessibilityIdentifier(manual ? "modo-manual" : "modo-auto").accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: Disparo

    private func close() { editor.cameraRequest = nil }

    private func shoot() {
        guard camera.phase == .running, !shooting else { return }
        shooting = true
        Task {
            defer { shooting = false; count = 0 }
            do {
                for n in stride(from: timer, to: 0, by: -1) {
                    count = n
                    try await Task.sleep(for: .seconds(1))
                    guard camera.phase == .running, editor.cameraRequest != nil else { return }
                }
                count = 0
                let front = camera.settings.front, ratio = ratio
                async let shot = camera.capture()
                blink = true
                Task { try? await Task.sleep(for: .milliseconds(90)); blink = false }
                let data = try await shot
                // Primero se pone a salvo el original: si algo falla después, la foto no se pierde.
                var warning: String?
                if keepOriginal { do { try await PhotoLibrary.save(data) } catch { warning = error.localizedDescription } }
                let jpeg = try await Task.detached(priority: .userInitiated) { try Look.editable(data, ratio: ratio) }.value
                let stamp = Date.now.formatted(.verbatim("\(year: .defaultDigits)\(month: .twoDigits)\(day: .twoDigits)-\(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased))\(minute: .twoDigits)\(second: .twoDigits)", timeZone: .current, calendar: .init(identifier: .gregorian)))
                try await editor.open(jpeg, name: "nikron-\(stamp).jpg", edit: [
                    "filter": filter.isEmpty ? NSNull() : filter, "k": (strength * 100).rounded(),
                    "ap": aperture, "fp": [front ? 1 - focus.x : focus.x, focus.y],
                ])
                if let warning { problem = "La foto está en el editor, pero el original no se ha guardado. \(warning)" } else { close() }
            } catch is CancellationError {} catch { problem = error.localizedDescription }
        }
    }
}

struct GridLines: Shape {
    func path(in r: CGRect) -> Path {
        Path { p in
            for k in [1.0 / 3, 2.0 / 3] {
                p.move(to: CGPoint(x: r.width * k, y: 0)); p.addLine(to: CGPoint(x: r.width * k, y: r.height))
                p.move(to: CGPoint(x: 0, y: r.height * k)); p.addLine(to: CGPoint(x: r.width, y: r.height * k))
            }
        }
    }
}
