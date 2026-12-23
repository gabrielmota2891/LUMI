import XCTest

@MainActor
final class NikronUITests: XCTestCase {
    private func snap(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testShootFromCameraToEditor() {
        journey(dark: false, original: true)
    }
    func testShootInDarkMode() {
        journey(dark: true, original: false)
    }

    /// Brillo medio del borde inferior de la pantalla, donde solo hay fondo de la app.
    private func brightness() -> Double {
        let image = XCUIScreen.main.screenshot().image.cgImage!
        let strip = image.cropping(to: CGRect(x: 0, y: Int(Double(image.height) * 0.965), width: image.width / 5, height: image.height / 100))!
        var px: UInt8 = 0
        let c = CGContext(data: &px, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 1, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
        c.interpolationQuality = .medium
        c.draw(strip, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return Double(px) / 255
    }
    /// El tema lo fija quien lanza la prueba. Se mide, para no dar por oscuro lo que se ve claro.
    private func check(dark: Bool, _ place: String) {
        let b = brightness()
        XCTAssertTrue(dark ? b < 0.25 : b > 0.75, "\(place): brillo \(b) y debía ser \(dark ? "oscuro" : "claro")")
    }

    private func journey(dark: Bool, original: Bool) {
        continueAfterFailure = false
        let tag = dark ? "oscuro" : "claro", app = XCUIApplication()
        // La app recuerda este ajuste: se fija aquí para que una prueba no dependa de la otra.
        app.launchArguments = ["-guardarOriginal", original ? "YES" : "NO"]
        app.launch()
        let open = app.webViews.buttons["Cámara"].firstMatch
        XCTAssertTrue(open.waitForExistence(timeout: 90))
        snap("1-editor-\(tag)")
        check(dark: dark, "Editor")
        open.tap()
        let tapped = Date(), shoot = app.buttons["disparo"]
        let opened = shoot.waitForExistence(timeout: 120)
        print("NIKRON la cámara", opened ? "abre a los" : "no ha abierto en", Int(Date().timeIntervalSince(tapped)), "s")
        if !opened { snap("5-fallo-\(tag)") }
        XCTAssertTrue(opened, "La cámara no se abre")
        let chosen = app.buttons["Terciopelo"].firstMatch
        XCTAssertTrue(chosen.waitForExistence(timeout: 60))
        chosen.tap()
        sleep(4)
        snap("2-auto-\(tag)")
        check(dark: dark, "Cámara")
        app.buttons["modo-manual"].tap()
        app.sliders["dial"].adjust(toNormalizedSliderPosition: 0.6)
        sleep(1)
        XCTAssertNotEqual(app.buttons["ISO"].value as? String, "Auto")
        snap("3-manual-\(tag)")
        shoot.tap()
        // Con el original activado, iOS pide permiso para Fotos la primera vez, a veces con retraso.
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard"), began = Date()
        var asked = false
        while shoot.exists, Date().timeIntervalSince(began) < 300, !app.alerts.firstMatch.exists {
            let alert = system.alerts.firstMatch
            if original, alert.exists {
                print("NIKRON permiso a los \(Int(Date().timeIntervalSince(began))) s:", alert.buttons.allElementsBoundByIndex.map(\.label))
                alert.buttons.element(boundBy: alert.buttons.count - 1).tap()
                asked = true
            }
            sleep(1)
        }
        if shoot.exists {
            snap("5-fallo-\(tag)")
            print("NIKRON fallo, avisos:", app.alerts.staticTexts.allElementsBoundByIndex.map(\.label), system.alerts.staticTexts.allElementsBoundByIndex.map(\.label))
        }
        print("NIKRON la foto llega al editor a los", Int(Date().timeIntervalSince(began)), "s")
        XCTAssertFalse(shoot.exists, "La cámara sigue abierta después de disparar")
        XCTAssertEqual(asked, original, "Permiso de Fotos")
        XCTAssertTrue(app.webViews.buttons["Guardar"].firstMatch.waitForExistence(timeout: 30))
        XCTAssertFalse(app.alerts.firstMatch.exists, "La cámara ha avisado de un problema")
        sleep(2)
        snap("4-foto-\(tag)")
    }
}
