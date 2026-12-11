import SwiftUI

extension Animation {
    static var miaoSpring: Animation {
        .spring(response: 0.32, dampingFraction: 0.78)
    }

    static var miaoSnappy: Animation {
        .spring(response: 0.24, dampingFraction: 0.80)
    }
}

struct PressScaleButtonStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var scale: CGFloat = 0.97

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? scale : 1)
            .opacity(configuration.isPressed ? 0.92 : 1)
            .animation(reduceMotion ? nil : .miaoSnappy, value: configuration.isPressed)
    }
}
