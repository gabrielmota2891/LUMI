import CoreImage
import XCTest
@testable import Nikron

final class ExposureTests: XCTestCase {
    func testLensFollowsZoom() {
        let bases = [0.5, 1, 4]
        XCTAssertEqual([0.5, 0.9, 1, 3.9, 4, 12].map { Exposure.lens(for: $0, bases: bases) }, [0, 0, 1, 1, 2, 2])
        XCTAssertEqual(Exposure.lens(for: 0.4, bases: bases), 0)
    }
    func testPriorityModeConverges() {
        // Objetivo: 1/60 s a ISO 400. Con la velocidad fija, el ISO debe llegar solo.
        var iso = 100.0
        for _ in 0..<20 { iso = Exposure.balance(iso, offset: log2(iso / 400), range: 50...3200) }
        XCTAssertEqual(iso, 400, accuracy: 30)
        XCTAssertEqual(Exposure.balance(100, offset: -9, range: 50...800), 800)
        XCTAssertEqual(Exposure.balance(100, offset: 0.05, range: 50...800), 100)
    }
    func testCropKeepsOrientation() {
        XCTAssertEqual(Exposure.crop(CGSize(width: 4000, height: 3000), ratio: 1), CGRect(x: 500, y: 0, width: 3000, height: 3000))
        XCTAssertEqual(Exposure.crop(CGSize(width: 3000, height: 4000), ratio: 4.0 / 3), CGRect(x: 0, y: 0, width: 3000, height: 4000))
    }
    func testNamesAndLists() {
        XCTAssertEqual([1 / 125.0, 1 / 2.5, 0.8, 1].map(Exposure.speedName), ["1/125", "1/2,5", "0,8 s", "1 s"])
        XCTAssertEqual(Exposure.speeds, Exposure.speeds.sorted())
        XCTAssertEqual(Exposure.within(Exposure.isos, 50...100), [50, 64, 80, 100])
    }
}

/// Con el editor de verdad, dentro de la app.
@MainActor
final class EditorTests: XCTestCase {
    private func ready() async throws -> Editor {
        let editor = Editor()
        editor.webView.frame = CGRect(x: 0, y: 0, width: 440, height: 900)
        let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene
        scene?.windows.first?.addSubview(editor.webView)
        addTeardownBlock { @MainActor in editor.webView.removeFromSuperview() }
        for _ in 0..<240 {
            if try await editor.webView.evaluateJavaScript("document.documentElement.dataset.ready === '1'") as? Bool == true { return editor }
            try await Task.sleep(for: .milliseconds(250))
        }
        let text = try await editor.webView.evaluateJavaScript("document.body.innerText.slice(0, 300)")
        throw Failure("El editor no arranca: \(text)")
    }

    func testCubeMatchesEditor() async throws {
        let editor = try await ready()
        let found = await editor.cube(for: "turquesa-y-naranja")
        let cube = try XCTUnwrap(found)
        XCTAssertEqual(cube.size, 25)
        // Un mismo color, por el visor nativo y por el editor.
        let flat = CIImage(color: CIColor(red: 0.75, green: 0.5, blue: 0.25, colorSpace: Look.sRGB)!).cropped(to: CGRect(x: 0, y: 0, width: 4, height: 4))
        var px = [UInt8](repeating: 0, count: 4)
        Look.context.render(cube.apply(to: flat, amount: 1), toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 1, y: 1, width: 1, height: 1), format: .RGBA8, colorSpace: Look.sRGB)
        let line = try await editor.webView.callAsyncJavaScript("""
            nikron.patch({ filter: 'turquesa-y-naranja', k: 100 });
            const rows = nikron.buildCube().split('\\n').slice(2);
            return rows[8 * 33 * 33 + 16 * 33 + 24].split(' ').map(Number);
            """, contentWorld: .page) as? [Double]
        let want = try XCTUnwrap(line).map { $0 * 255 }
        for i in 0..<3 { XCTAssertEqual(Double(px[i]), want[i], accuracy: 5, "canal \(i): \(px) y \(want)") }
    }

    func testShotOpensWithItsEdit() async throws {
        let editor = try await ready()
        let limit = try await editor.webView.evaluateJavaScript("(() => { const c = document.createElement('canvas'); c.width = 5712; c.height = 4284; const x = c.getContext('2d'); x.fillRect(5711, 4283, 1, 1); return x.getImageData(5711, 4283, 1, 1).data[3]; })()") as? Int
        print("NIKRON lienzo de 24 MP:", limit == 255)
        let big = UIGraphicsImageRenderer(size: CGSize(width: 6000, height: 8000), format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; f.opaque = true; return f }()).image { c in
            UIColor.orange.setFill(); c.fill(CGRect(x: 0, y: 0, width: 6000, height: 8000))
        }
        let jpeg = try Look.editable(XCTUnwrap(big.jpegData(compressionQuality: 0.8)), ratio: 1)
        let size = try XCTUnwrap(Look.size(of: jpeg))
        XCTAssertEqual(size.width, size.height)
        XCTAssertLessThanOrEqual(size.width * size.height, 24.6e6)
        try await editor.open(jpeg, name: "prueba.jpg", edit: ["filter": "terciopelo", "k": 60, "ap": 4, "fp": [0.25, 0.75]])
        let state = try await editor.webView.evaluateJavaScript("JSON.stringify([nikron.state.filter, nikron.state.k, nikron.state.ap, nikron.state.fp, document.getElementById('info').textContent])") as? String
        print("NIKRON estado:", state ?? "")
        XCTAssertTrue(try XCTUnwrap(state).hasPrefix(#"["terciopelo",60,4,[0.25,0.75]"#))
    }

    func testBlurKeepsSubjectSharp() throws {
        let area = CGRect(x: 0, y: 0, width: 400, height: 400)
        let f = CIFilter.checkerboardGenerator()
        f.width = 8; f.color0 = .black; f.color1 = .white
        let board = f.outputImage!.cropped(to: area)
        let out = Look.blur(board, mask: Look.focusMask(area, point: CGPoint(x: 0.5, y: 0.5)), radius: 0.03)
        func contrast(_ r: CGRect) -> Int {
            var px = [UInt8](repeating: 0, count: 32 * 32 * 4)
            Look.context.render(out, toBitmap: &px, rowBytes: 128, bounds: r, format: .RGBA8, colorSpace: Look.sRGB)
            let v = stride(from: 0, to: px.count, by: 4).map { Int(px[$0]) }
            return v.max()! - v.min()!
        }
        XCTAssertGreaterThan(contrast(CGRect(x: 184, y: 184, width: 32, height: 32)), 200)
        XCTAssertLessThan(contrast(CGRect(x: 8, y: 8, width: 32, height: 32)), 120)
    }
}
