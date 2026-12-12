import AppKit
import SwiftUI

// Vahti's floating panels: a solid Selkeä surface-raised with a white hairline rim. This replaces the earlier home-made
// "black glass" (a blur behind the window under a black tint), which Selkeä does not allow: text contrast on it depended
// on whatever was behind the window. A solid surface keeps every text level above 4.5:1 and needs no Reduce
// transparency fallback. The panels stay dark (see raisedSurface).
enum Glass {
  static let hairline = Color.white.opacity(0.11)
  static let rim = Color.white.opacity(0.16)
  static let hover = Vahti.hovered
  static let selected = Vahti.selected
}

struct RaisedSurface: View {
  var radius: CGFloat = 0

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
    shape.fill(Vahti.raised).overlay(shape.strokeBorder(Glass.rim, lineWidth: 0.5))
  }
}

extension View {
  // A floating panel's body on surface-raised, always in dark mode so text and controls read on it.
  func raisedSurface(radius: CGFloat = 0) -> some View {
    background(RaisedSurface(radius: radius)).environment(\.colorScheme, .dark)
  }
}
