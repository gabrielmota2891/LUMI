import AVFoundation
import CoreImage
import UIKit
import Vision

/// Lo que se pide a la cámara. `nil` significa automático.
struct Settings: Equatable {
    var manual = false
    var iso: Double?
    var speed: Double?
    var focus: Double?
    var kelvin: Double?
    var bias = 0.0
    var zoom = 1.0
    var front = false

    /// En automático solo cuentan la exposición y el zoom.
    var effective: Settings { manual ? self : Settings(bias: bias, zoom: zoom, front: front) }
}

/// Lo que admite la lente en uso y lo que está haciendo ahora.
struct Limits: Equatable {
    var iso = 50.0...3200.0
    var speed = (1.0 / 8000)...1.0
    var zoom = 1.0...8.0
    var lenses: [Double] = [1]
    var focus = false
    var kelvin = false
    var flash = false
    var aperture = 0.0
    var megapixels = 0
}
struct Reading: Equatable { var iso = 0.0, speed = 0.0 }

@MainActor
final class Camera: ObservableObject {
    enum Phase: Equatable { case starting, running, failed(String) }

    @Published var phase = Phase.starting
    @Published var settings = Settings() { didSet { if settings != oldValue { engine.request(settings.effective) } } }
    @Published var limits = Limits()
    @Published var reading = Reading()
    @Published var flash = false
    let engine = CameraEngine()

    init() {
        engine.onLimits = { [weak self] l in Task { @MainActor in self?.limits = l } }
        engine.onReading = { [weak self] r in Task { @MainActor in self?.reading = r } }
        engine.onPhase = { [weak self] p in Task { @MainActor in self?.phase = p } }
    }

    func start() async {
        phase = .starting
        #if targetEnvironment(simulator)
        engine.startFake()
        #else
        guard await AVCaptureDevice.requestAccess(for: .video) else {
            phase = .failed("No hay permiso para usar la cámara. Actívalo en Ajustes, Nikron.")
            return
        }
        engine.start(settings.effective)
        #endif
    }
    func stop() { engine.stop() }
    func capture() async throws -> Data { try await engine.capture(flash: flash && limits.flash, manual: settings.manual) }
}

/// Sesión de captura. Todo lo que toca la cámara pasa por `queue`.
final class CameraEngine: NSObject {
    var onLimits: (Limits) -> Void = { _ in }
    var onReading: (Reading) -> Void = { _ in }
    var onPhase: (Camera.Phase) -> Void = { _ in }

    private let session = AVCaptureSession()
    private let photo = AVCapturePhotoOutput()
    private let video = AVCaptureVideoDataOutput()
    private let queue = DispatchQueue(label: "nikron.camera")
    private let frames = DispatchQueue(label: "nikron.frames", qos: .userInteractive)
    private let vision = DispatchQueue(label: "nikron.vision", qos: .userInitiated)

    // Solo en `queue`.
    private var ready = false, wanted = Settings(), input: AVCaptureDeviceInput?
    private var system: AVCaptureDevice?, lenses: [(base: Double, device: AVCaptureDevice)] = []
    private var rotation: AVCaptureDevice.RotationCoordinator?
    private var meter: DispatchSourceTimer?
    private var shots: [Int64: PhotoReceiver] = [:]

    // Compartido entre hilos.
    private let lock = NSLock()
    private var _frame: CIImage?, _mask: CIImage?, _wantsMask = false, masking = false, pending: Settings?
    private var fakeData: Data?

    var frame: CIImage? { lock.withLock { _frame } }
    /// Fondo en blanco y persona en negro, o `nil` si no hay nadie.
    var mask: CIImage? { lock.withLock { _mask } }
    var wantsMask: Bool {
        get { lock.withLock { _wantsMask } }
        set { lock.withLock { _wantsMask = newValue; if !newValue { _mask = nil } } }
    }

    // MARK: Encender y apagar

    func start(_ settings: Settings) {
        queue.async { [self] in
            wanted = settings
            do {
                if !ready { try setUp() }
                apply(settings)
                if !session.isRunning { session.startRunning() }
                startMeter()
                onPhase(.running)
            } catch { onPhase(.failed(error.localizedDescription)) }
        }
    }
    func stop() {
        queue.async { [self] in
            meter?.cancel()
            meter = nil
            if session.isRunning { session.stopRunning() }
        }
        lock.withLock { _frame = nil; _mask = nil }
    }

    private func setUp() throws {
        guard let back = AVCaptureDevice.DiscoverySession(
            deviceTypes: [.builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera, .builtInWideAngleCamera], mediaType: .video, position: .back
        ).devices.first else { throw Failure("No se encuentra ninguna cámara en este dispositivo.") }
        system = back
        // Las cámaras que reúnen varias lentes no admiten ISO, velocidad, enfoque ni blancos
        // manuales. Para eso se usa cada lente por separado, según el zoom.
        let scale = Double(back.displayVideoZoomFactorMultiplier)
        let parts = back.constituentDevices.isEmpty ? [back] : back.constituentDevices
        let bases = [scale] + back.virtualDeviceSwitchOverVideoZoomFactors.map { $0.doubleValue * scale }
        lenses = Array(zip(bases, parts)).map { (base: $0.0, device: $0.1) }

        session.beginConfiguration()
        defer { session.commitConfiguration() }
        session.sessionPreset = .photo
        video.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        video.alwaysDiscardsLateVideoFrames = true
        video.setSampleBufferDelegate(self, queue: frames)
        guard session.canAddOutput(photo), session.canAddOutput(video) else { throw Failure("La cámara no se puede configurar.") }
        session.addOutput(photo)
        session.addOutput(video)
        photo.maxPhotoQualityPrioritization = .quality
        for name in [AVCaptureSession.interruptionEndedNotification, AVCaptureSession.runtimeErrorNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(resume), name: name, object: session)
        }
        ready = true
    }
    @objc private func resume() { queue.async { [self] in if meter != nil, !session.isRunning { session.startRunning() } } }

    // MARK: Ajustes

    /// Solo se aplica lo último pedido: mover un dial genera muchos valores seguidos.
    func request(_ settings: Settings) {
        let idle = lock.withLock { () -> Bool in defer { pending = settings }; return pending == nil }
        guard idle else { return }
        queue.async { [self] in
            guard let next = lock.withLock({ () -> Settings? in defer { pending = nil }; return pending }) else { return }
            wanted = next
            if ready { apply(next) }
        }
    }

    private func apply(_ s: Settings) {
        let device: AVCaptureDevice, base: Double
        if s.front {
            guard let d = AVCaptureDevice.default(.builtInTrueDepthCamera, for: .video, position: .front)
                ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) else { return }
            (device, base) = (d, 1)
        } else if s.manual, !lenses.isEmpty {
            let l = lenses[Exposure.lens(for: s.zoom, bases: lenses.map(\.base))]
            (device, base) = (l.device, l.base)
        } else if let system {
            (device, base) = (system, Double(system.displayVideoZoomFactorMultiplier))
        } else { return }

        if input?.device != device { use(device, base: base, front: s.front) }
        do {
            try device.lockForConfiguration()
            defer { device.unlockForConfiguration() }
            device.videoZoomFactor = min(device.maxAvailableVideoZoomFactor, max(device.minAvailableVideoZoomFactor, s.zoom / base))
            if !device.isVirtualDevice { exposure(device, s); focus(device, s); whites(device, s) } else { automatic(device) }
            device.setExposureTargetBias(Float(min(Double(device.maxExposureTargetBias), max(Double(device.minExposureTargetBias), s.bias))))
        } catch { onPhase(.failed("Otra aplicación está usando la cámara.")) }
    }

    private func use(_ device: AVCaptureDevice, base: Double, front: Bool) {
        session.beginConfiguration()
        let old = input
        if let old { session.removeInput(old) }
        if let next = try? AVCaptureDeviceInput(device: device), session.canAddInput(next) {
            session.addInput(next)
            input = next
        } else if let old { session.addInput(old) }
        if let c = video.connection(with: .video) {
            if c.isVideoRotationAngleSupported(90) { c.videoRotationAngle = 90 }
            if c.isVideoMirroringSupported { c.automaticallyAdjustsVideoMirroring = false; c.isVideoMirrored = front }
        }
        let dims = device.activeFormat.supportedMaxPhotoDimensions.max { Int($0.width) * Int($0.height) < Int($1.width) * Int($1.height) }
        if let dims { photo.maxPhotoDimensions = dims }
        session.commitConfiguration()
        rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: nil)
        lock.withLock { _mask = nil }

        let f = device.activeFormat, all = front ? [1] : lenses.map(\.base)
        let hi = front ? 5 : max(8, (lenses.last?.base ?? 1) * 5)
        onLimits(Limits(
            iso: Double(f.minISO)...Double(f.maxISO),
            speed: f.minExposureDuration.seconds...min(1, f.maxExposureDuration.seconds),
            zoom: (front ? 1 : all.first ?? 1)...hi, lenses: all,
            focus: (front ? device : lenses.first { $0.base == 1 }?.device ?? device).isLockingFocusWithCustomLensPositionSupported,
            kelvin: (front ? device : lenses.first { $0.base == 1 }?.device ?? device).isLockingWhiteBalanceWithCustomDeviceGainsSupported,
            flash: device.hasFlash, aperture: Double(device.lensAperture),
            megapixels: dims.map { Int((Double($0.width) * Double($0.height) / 1e6).rounded()) } ?? 0))
    }

    private func automatic(_ d: AVCaptureDevice) {
        if d.exposureMode != .continuousAutoExposure, d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        if d.focusMode != .continuousAutoFocus, d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
        if d.whiteBalanceMode != .continuousAutoWhiteBalance, d.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) { d.whiteBalanceMode = .continuousAutoWhiteBalance }
    }
    private func exposure(_ d: AVCaptureDevice, _ s: Settings) {
        guard s.iso != nil || s.speed != nil, d.isExposureModeSupported(.custom) else {
            if d.exposureMode != .continuousAutoExposure, d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
            return
        }
        expose(d, iso: s.iso ?? Double(d.iso), speed: s.speed ?? d.exposureDuration.seconds)
    }
    private func expose(_ d: AVCaptureDevice, iso: Double, speed: Double) {
        let f = d.activeFormat
        let t = CMTimeMakeWithSeconds(speed, preferredTimescale: 1_000_000_000)
        d.setExposureModeCustom(duration: min(f.maxExposureDuration, max(f.minExposureDuration, t)), iso: min(f.maxISO, max(f.minISO, Float(iso))))
    }
    private func focus(_ d: AVCaptureDevice, _ s: Settings) {
        if let p = s.focus, d.isLockingFocusWithCustomLensPositionSupported { d.setFocusModeLocked(lensPosition: Float(p)) }
        else if d.focusMode != .continuousAutoFocus, d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
    }
    private func whites(_ d: AVCaptureDevice, _ s: Settings) {
        if let k = s.kelvin, d.isLockingWhiteBalanceWithCustomDeviceGainsSupported {
            var g = d.deviceWhiteBalanceGains(for: .init(temperature: Float(k), tint: 0))
            let top = d.maxWhiteBalanceGain
            g.redGain = min(top, max(1, g.redGain)); g.greenGain = min(top, max(1, g.greenGain)); g.blueGain = min(top, max(1, g.blueGain))
            d.setWhiteBalanceModeLocked(with: g)
        } else if d.whiteBalanceMode != .continuousAutoWhiteBalance, d.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
            d.whiteBalanceMode = .continuousAutoWhiteBalance
        }
    }

    /// Enfoca y mide en un punto del visor (0…1, desde arriba a la izquierda, sin zoom de recorte).
    func aim(at p: CGPoint) {
        queue.async { [self] in
            guard let d = input?.device, (try? d.lockForConfiguration()) != nil else { return }
            defer { d.unlockForConfiguration() }
            // El sensor está girado 90° respecto a la pantalla y la frontal se ve en espejo.
            let q = CGPoint(x: p.y, y: d.position == .front ? p.x : 1 - p.x)
            if wanted.focus == nil, d.isFocusPointOfInterestSupported, d.isFocusModeSupported(.autoFocus) { d.focusPointOfInterest = q; d.focusMode = .autoFocus }
            if wanted.iso == nil, wanted.speed == nil, d.isExposurePointOfInterestSupported { d.exposurePointOfInterest = q; d.exposureMode = .continuousAutoExposure }
        }
    }

    private func startMeter() {
        guard meter == nil else { return }
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now() + 0.25, repeating: 0.25)
        t.setEventHandler { [self] in
            guard let d = input?.device else { return }
            let iso = Double(d.iso), speed = d.exposureDuration.seconds
            onReading(Reading(iso: iso, speed: speed))
            // Con uno de los dos fijo, el otro sigue a la luz.
            guard d.exposureMode == .custom, (wanted.iso == nil) != (wanted.speed == nil), (try? d.lockForConfiguration()) != nil else { return }
            defer { d.unlockForConfiguration() }
            let f = d.activeFormat, offset = Double(d.exposureTargetOffset)
            if wanted.iso == nil {
                let next = Exposure.balance(iso, offset: offset, range: Double(f.minISO)...Double(f.maxISO))
                if next != iso { expose(d, iso: next, speed: wanted.speed ?? speed) }
            } else {
                // Hasta 1/15 s: más lento saldría movido a pulso.
                let next = Exposure.balance(speed, offset: offset, range: f.minExposureDuration.seconds...(1.0 / 15))
                if next != speed { expose(d, iso: wanted.iso ?? iso, speed: next) }
            }
        }
        t.resume()
        meter = t
    }

    // MARK: Foto

    func capture(flash: Bool, manual: Bool) async throws -> Data {
        if let fakeData { return fakeData }
        return try await withCheckedThrowingContinuation { done in
            queue.async { [self] in
                guard session.isRunning, let c = photo.connection(with: .video), c.isActive else { return done.resume(throwing: Failure("La cámara no está lista.")) }
                if let angle = rotation?.videoRotationAngleForHorizonLevelCapture, c.isVideoRotationAngleSupported(angle) { c.videoRotationAngle = angle }
                let s = photo.availablePhotoCodecTypes.contains(.hevc) ? AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.hevc]) : AVCapturePhotoSettings()
                s.maxPhotoDimensions = photo.maxPhotoDimensions
                s.photoQualityPrioritization = manual ? .balanced : .quality
                if flash, photo.supportedFlashModes.contains(.on) { s.flashMode = .on }
                let id = s.uniqueID
                let receiver = PhotoReceiver { [weak self] result in
                    done.resume(with: result)
                    self?.queue.async { self?.shots[id] = nil }
                }
                shots[id] = receiver
                photo.capturePhoto(with: s, delegate: receiver)
            }
        }
    }

    // MARK: Simulador

    /// El simulador no tiene cámara: se usa una foto de ejemplo para poder probar el resto.
    func startFake() {
        guard let url = Bundle.main.resourceURL?.appendingPathComponent("web/samples/gata.jpg"), let data = try? Data(contentsOf: url),
              let image = CIImage(data: data) else { return onPhase(.failed("No se encuentra ninguna cámara en este dispositivo.")) }
        fakeData = data
        lock.withLock { _frame = image }
        onLimits(Limits(zoom: 0.5...20, lenses: [0.5, 1, 4], focus: true, kelvin: true, flash: true, aperture: 1.78, megapixels: 48))
        onReading(Reading(iso: 125, speed: 1 / 120))
        onPhase(.running)
    }
}

extension CameraEngine: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let buffer = CMSampleBufferGetImageBuffer(sample) else { return }
        let segment = lock.withLock { () -> Bool in
            _frame = CIImage(cvPixelBuffer: buffer)
            guard _wantsMask, !masking else { return false }
            masking = true
            return true
        }
        if segment { vision.async { [self] in findPerson(buffer) } }
    }

    private func findPerson(_ buffer: CVPixelBuffer) {
        let request = VNGeneratePersonSegmentationRequest()
        request.qualityLevel = .balanced
        request.outputPixelFormat = kCVPixelFormatType_OneComponent8
        try? VNImageRequestHandler(cvPixelBuffer: buffer).perform([request])
        var found: CIImage?
        if let map = request.results?.first?.pixelBuffer, Self.coverage(map) > 0.02 {
            found = CIImage(cvPixelBuffer: map, options: [.colorSpace: NSNull()]).applyingFilter("CIColorInvert")
        }
        lock.withLock { _mask = _wantsMask ? found : nil; masking = false }
    }
    private static func coverage(_ map: CVPixelBuffer) -> Double {
        CVPixelBufferLockBaseAddress(map, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(map, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(map)?.assumingMemoryBound(to: UInt8.self) else { return 0 }
        let w = CVPixelBufferGetWidth(map), h = CVPixelBufferGetHeight(map), row = CVPixelBufferGetBytesPerRow(map)
        var sum = 0, n = 0
        for y in stride(from: 0, to: h, by: 8) { for x in stride(from: 0, to: w, by: 8) { sum += Int(base[y * row + x]); n += 255 } }
        return n == 0 ? 0 : Double(sum) / Double(n)
    }
}

private final class PhotoReceiver: NSObject, AVCapturePhotoCaptureDelegate {
    private var result: Result<Data, Error> = .failure(Failure("La foto no ha llegado."))
    private let done: (Result<Data, Error>) -> Void
    init(done: @escaping (Result<Data, Error>) -> Void) { self.done = done }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        if let error { result = .failure(error) } else if let data = photo.fileDataRepresentation() { result = .success(data) }
    }
    func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor settings: AVCaptureResolvedPhotoSettings, error: Error?) {
        if let error { result = .failure(error) }
        done(result)
    }
}
