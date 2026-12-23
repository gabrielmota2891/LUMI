import MetalKit
import SwiftUI

/// Qué se ve en el visor, aparte de la imagen de la cámara.
struct ViewfinderLook {
    var cube: ColorCube?
    var amount = 1.0
    var blur = 0.0
    var focus = CGPoint(x: 0.5, y: 0.5)
    var ratio = 4.0 / 3

    func render(_ frame: CIImage, mask: CIImage?, to size: CGSize) -> CIImage {
        let e = frame.extent
        let cut = Exposure.crop(e.size, ratio: ratio).offsetBy(dx: e.minX, dy: e.minY)
        let s = min(size.width / cut.width, size.height / cut.height)
        let place = CGAffineTransform(translationX: -cut.minX, y: -cut.minY).concatenating(.init(scaleX: s, y: s))
        var out = frame.cropped(to: cut).transformed(by: place)
        if blur > 0 {
            let m = mask.map { $0.transformed(by: .init(scaleX: e.width / $0.extent.width, y: e.height / $0.extent.height)).transformed(by: place) }
            out = Look.blur(out, mask: m ?? Look.focusMask(out.extent, point: focus), radius: blur)
        }
        return cube?.apply(to: out, amount: amount) ?? out
    }
}

struct Viewfinder: UIViewRepresentable {
    let engine: CameraEngine
    let look: ViewfinderLook

    func makeCoordinator() -> Painter { Painter(engine: engine) }
    func makeUIView(context: Context) -> MTKView {
        let v = MTKView(frame: .zero, device: context.coordinator.device)
        v.framebufferOnly = false
        v.colorPixelFormat = .bgra8Unorm
        #if targetEnvironment(simulator)
        v.preferredFramesPerSecond = 4 // imagen fija y, a veces, sin gráfica
        #else
        v.preferredFramesPerSecond = 30
        #endif
        v.autoResizeDrawable = true
        v.backgroundColor = .black
        (v.layer as? CAMetalLayer)?.colorspace = Look.sRGB
        v.delegate = context.coordinator
        return v
    }
    func updateUIView(_ view: MTKView, context: Context) { context.coordinator.look = look }

    final class Painter: NSObject, MTKViewDelegate {
        let device = MTLCreateSystemDefaultDevice()
        var look = ViewfinderLook()
        private let engine: CameraEngine
        private lazy var commands = device?.makeCommandQueue()
        private lazy var context = commands.map { CIContext(mtlCommandQueue: $0, options: [.cacheIntermediates: false]) }

        init(engine: CameraEngine) { self.engine = engine }
        func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}
        func draw(in view: MTKView) {
            guard let frame = engine.frame, let context, let buffer = commands?.makeCommandBuffer(), let drawable = view.currentDrawable else { return }
            let size = view.drawableSize
            let image = look.render(frame, mask: engine.mask, to: size)
            context.render(image, to: drawable.texture, commandBuffer: buffer, bounds: CGRect(origin: .zero, size: size), colorSpace: Look.sRGB)
            buffer.present(drawable)
            buffer.commit()
        }
    }
}
