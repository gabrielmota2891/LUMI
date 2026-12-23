import SwiftUI

@main
struct NikronApp: App {
    @StateObject private var editor = Editor()

    var body: some Scene {
        WindowGroup {
            // El editor sigue vivo debajo de la cámara: es quien calcula el color de cada filtro.
            ZStack {
                EditorView(editor: editor).ignoresSafeArea()
                if let request = editor.cameraRequest {
                    CameraScreen(editor: editor, request: request)
                        .environment(\.colorScheme, request.dark ? .dark : .light)
                        .transition(.move(edge: .bottom))
                }
            }
            .preferredColorScheme(editor.theme)
            .animation(.easeOut(duration: 0.22), value: editor.cameraRequest != nil)
        }
    }
}
