import CoreGraphics
import Foundation

/// Cálculos de la cámara sin hardware, para poder probarlos.
enum Exposure {
    static let isos: [Double] = [25, 32, 40, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000,
                                 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800]
    static let speeds: [Double] = [48000, 32000, 24000, 16000, 12000, 8000, 6400, 5000, 4000, 3200, 2500, 2000, 1600, 1250, 1000, 800, 640, 500, 400, 320, 250,
                                   200, 160, 125, 100, 80, 60, 50, 40, 30, 25, 20, 15, 13, 10, 8, 6, 5, 4, 3, 2.5, 2].map { 1 / $0 } + [0.6, 0.8, 1]
    static let kelvins: [Double] = Array(stride(from: 2500, through: 9000, by: 100))
    static let biases: [Double] = (-9...9).map { Double($0) / 3 }

    static func within(_ list: [Double], _ range: ClosedRange<Double>) -> [Double] {
        let hit = list.filter { $0 >= range.lowerBound * 0.98 && $0 <= range.upperBound * 1.02 }
        return hit.isEmpty ? [range.lowerBound] : hit
    }
    static func nearest(_ list: [Double], _ value: Double) -> Int {
        list.indices.min { abs(log(list[$0] / value)) < abs(log(list[$1] / value)) } ?? 0
    }
    static func speedName(_ t: Double) -> String {
        if t >= 0.55 { return t == t.rounded() ? "\(Int(t)) s" : String(format: "%.1f s", t).replacingOccurrences(of: ".", with: ",") }
        let d = 1 / t
        return d < 3 ? "1/\(String(format: "%g", (d * 10).rounded() / 10).replacingOccurrences(of: ".", with: ","))" : "1/\(Int(d.rounded()))"
    }

    /// Prioridad de velocidad o de ISO: corrige el valor libre con lo que falta o sobra de luz.
    /// - Parameter offset: pasos que la medición está por encima del objetivo.
    static func balance(_ free: Double, offset: Double, range: ClosedRange<Double>) -> Double {
        guard abs(offset) > 0.1 else { return free }
        return min(range.upperBound, max(range.lowerBound, free * pow(2, -offset * 0.6)))
    }

    /// Lente física para un zoom dado: la más larga que no lo sobrepasa.
    static func lens(for zoom: Double, bases: [Double]) -> Int {
        bases.lastIndex { $0 <= zoom * 1.001 } ?? 0
    }

    /// Recorte centrado con proporción `ratio` (lado largo entre corto).
    static func crop(_ size: CGSize, ratio: Double) -> CGRect {
        let r = size.width >= size.height ? ratio : 1 / ratio
        var w = size.width, h = w / r
        if h > size.height { h = size.height; w = h * r }
        return CGRect(x: ((size.width - w) / 2).rounded(), y: ((size.height - h) / 2).rounded(), width: w.rounded(.down), height: h.rounded(.down))
    }
}
