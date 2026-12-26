import CoreImage
import CoreImage.CIFilterBuiltins
import ImageIO
import UniformTypeIdentifiers
import UIKit

/// Tabla de color de un filtro, calculada por el editor para que el visor coincida con la foto.
struct ColorCube {
    let size: Int
    private let floats: Data

    init?(bytes: Data) {
        let n = Int((Double(bytes.count) / 4).rounded(.down)), side = Int(cbrt(Double(n)).rounded())
        guard side > 1, side * side * side * 4 == bytes.count else { return nil }
        size = side
        let f = bytes.enumerated().map { $0.offset % 4 == 3 ? Float(1) : Float($0.element) / 255 }
        floats = f.withUnsafeBufferPointer { Data(buffer: $0) }
    }

    func apply(to image: CIImage, amount: Double) -> CIImage {
        guard amount > 0 else { return image }
        let f = CIFilter.colorCubeWithColorSpace()
        f.inputImage = image
        f.cubeDimension = Float(size)
        f.cubeData = floats
        f.colorSpace = Look.sRGB
        guard let out = f.outputImage else { return image }
        guard amount < 1 else { return out }
        let mix = CIFilter.dissolveTransition()
        mix.inputImage = image
        mix.targetImage = out
        mix.time = Float(amount)
        return mix.outputImage?.cropped(to: image.extent) ?? out
    }
}

enum Look {
    static let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
    static let context = CIContext(options: [.cacheIntermediates: false])

    /// Desenfoca lo que `mask` tiene en blanco. `radius` es la fracción del lado corto.
    static func blur(_ image: CIImage, mask: CIImage, radius: Double) -> CIImage {
        let f = CIFilter.maskedVariableBlur()
        f.inputImage = image.clampedToExtent()
        f.mask = mask
        f.radius = Float(radius * min(image.extent.width, image.extent.height) * 0.6)
        return f.outputImage?.cropped(to: image.extent) ?? image
    }

    /// Sin nadie en la escena: nítido alrededor del punto tocado. `point` va de arriba abajo.
    static func focusMask(_ size: CGRect, point: CGPoint) -> CIImage {
        let m = min(size.width, size.height), f = CIFilter.radialGradient()
        f.center = CGPoint(x: size.minX + point.x * size.width, y: size.minY + (1 - point.y) * size.height)
        f.radius0 = Float(m * 0.16)
        f.radius1 = Float(m * 0.72)
        f.color0 = .black
        f.color1 = .white
        return f.outputImage!.cropped(to: size)
    }

    static func size(of data: Data) -> CGSize? {
        guard let s = CGImageSourceCreateWithData(data as CFData, nil), let p = CGImageSourceCopyPropertiesAtIndex(s, 0, nil) as? [CFString: Any],
              let w = p[kCGImagePropertyPixelWidth] as? Double, let h = p[kCGImagePropertyPixelHeight] as? Double else { return nil }
        return CGSize(width: w, height: h)
    }

    /// Copia para el editor: derecha, recortada a la proporción elegida y de 24 MP como mucho.
    static func editable(_ data: Data, ratio: Double, maxPixels: Double = 24.5e6) throws -> Data {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let full = size(of: data) else { throw Failure("La foto no se puede leer.") }
        let longest = max(full.width, full.height) * min(1, sqrt(maxPixels / (full.width * full.height)))
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: Int(longest.rounded()),
        ]
        guard let upright = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let cut = upright.cropping(to: Exposure.crop(CGSize(width: upright.width, height: upright.height), ratio: ratio)) else {
            throw Failure("No hay memoria para abrir la foto.")
        }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { throw Failure("No se ha podido preparar la foto.") }
        CGImageDestinationAddImage(dest, cut, [kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { throw Failure("No se ha podido preparar la foto.") }
        return out as Data
    }
}
