import Photos
import SwiftUI
import UniformTypeIdentifiers
import WebKit

struct FilterItem: Decodable, Identifiable, Hashable { let id: String, name: String }
struct FilterSet: Decodable, Identifiable, Hashable { let id: String, name: String, filters: [FilterItem] }

/// Lo que el editor le pasa a la cámara al abrirla.
struct CameraRequest: Decodable {
    let sets: [FilterSet]
    let filter: String?
    let k: Double
    /// Números f simulados (0 = sin desenfoque) y su radio, como fracción del lado corto.
    let stops: [Double]
    let blur: [Double]
    let dark: Bool
}

struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

/// Editor de fotos: la misma web del repositorio, incluida en la app.
@MainActor
final class Editor: NSObject, ObservableObject {
    static let origin = "nikron://app/"

    @Published var cameraRequest: CameraRequest?
    /// Tema elegido en el editor; `nil` sigue al sistema.
    @Published private(set) var theme: ColorScheme?
    let webView: WKWebView
    private let files = WebFiles()

    override init() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(files, forURLScheme: "nikron")
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "nikron")
        // La configuración se copia al crear la vista; el controlador de mensajes es compartido.
        webView.navigationDelegate = self
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        #if DEBUG
        webView.isInspectable = true
        #endif
        webView.load(URLRequest(url: URL(string: Self.origin + "index.html")!))
    }

    /// Color de un filtro como cubo RGBA de 8 bits.
    func cube(for filter: String) async -> ColorCube? {
        let value = try? await webView.callAsyncJavaScript("return nikron.lut(id)", arguments: ["id": filter], contentWorld: .page)
        guard let text = value as? String, let bytes = Data(base64Encoded: text) else { return nil }
        return ColorCube(bytes: bytes)
    }

    /// Abre en el editor una foto recién hecha, con la edición que se veía en el visor.
    func open(_ jpeg: Data, name: String, edit: [String: Any]) async throws {
        let path = files.offer(jpeg)
        defer { files.withdraw(path) }
        let ok = try await webView.callAsyncJavaScript("return await nikron.capture(url, name, edit)",
                                                       arguments: ["url": Self.origin + path, "name": name, "edit": edit], contentWorld: .page)
        guard ok as? Bool == true else { throw Failure("El editor no ha podido abrir la foto.") }
    }

    private func save(_ data: Data, name: String, mime: String) async throws -> String {
        if mime.hasPrefix("image/") {
            try await PhotoLibrary.save(data)
            return "Guardada en Fotos"
        }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent((name as NSString).lastPathComponent)
        try data.write(to: url)
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        var top = webView.window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        top?.present(sheet, animated: true)
        return name
    }
}

extension Editor: WKScriptMessageHandlerWithReply {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == "nikron",
              let body = message.body as? [String: Any], let type = body["type"] as? String else { return (nil, "Mensaje no válido") }
        do {
            switch type {
            case "camera":
                let clean = body.filter { !($0.value is NSNull) }
                cameraRequest = try JSONDecoder().decode(CameraRequest.self, from: JSONSerialization.data(withJSONObject: clean))
                return (true, nil)
            case "theme":
                theme = ["light": .light, "dark": .dark][body["value"] as? String ?? ""]
                return (true, nil)
            case "save":
                guard let text = body["data"] as? String, let data = Data(base64Encoded: text) else { throw Failure("La foto ha llegado incompleta.") }
                return (try await save(data, name: body["name"] as? String ?? "nikron", mime: body["mime"] as? String ?? ""), nil)
            default:
                return (nil, "Mensaje desconocido")
            }
        } catch { return (nil, error.localizedDescription) }
    }
}

extension Editor: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        action.request.url?.scheme == "nikron" || action.targetFrame?.isMainFrame == false ? .allow : .cancel
    }

    /// iOS cierra el proceso web si falta memoria. El editor recupera solo la última foto y su edición.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}

struct EditorView: UIViewRepresentable {
    let editor: Editor
    func makeUIView(context: Context) -> WKWebView { editor.webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// Sirve la web incluida en la app. Con `file://` los módulos de JavaScript no cargan.
final class WebFiles: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.resourceURL!.appendingPathComponent("web").standardizedFileURL
    private var offers: [String: Data] = [:]

    func offer(_ data: Data) -> String {
        let path = "captura/\(UUID().uuidString).jpg"
        offers[path] = data
        return path
    }
    func withdraw(_ path: String) { offers[path] = nil }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let url = task.request.url!
        let path = url.path.drop { $0 == "/" }
        let file = root.appendingPathComponent(String(path)).standardizedFileURL
        guard let data = offers[String(path)] ?? (file.path.hasPrefix(root.path + "/") ? try? Data(contentsOf: file) : nil) else {
            task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!)
            task.didFinish()
            return
        }
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: [
            "Content-Type": Self.mime(file.pathExtension), "Content-Length": "\(data.count)", "Access-Control-Allow-Origin": "*",
        ])!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    static func mime(_ ext: String) -> String {
        switch ext {
        case "js", "mjs": "text/javascript"
        case "wasm": "application/wasm"
        case "bin": "application/octet-stream"
        default: UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        }
    }
}

enum PhotoLibrary {
    static func save(_ data: Data) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else {
            throw Failure("No hay permiso para guardar en Fotos. Actívalo en Ajustes, Nikron.")
        }
        try await PHPhotoLibrary.shared().performChanges {
            PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: nil)
        }
    }
}
