import AppKit
import Carbon
import Observation
import SwiftUI
import OSLog

// MARK: The companion: Vahti's island at the right edge of the screen, a small sky over a calm sea with the chrome orb
// floating in it. Click it or press Command-Option-K for the panel: what's waiting, each thing's own page, and a chat.

// A borderless panel that can still take typing, for the Ask field.
final class KeyPanel: NSPanel {
  override var canBecomeKey: Bool { true }
}

// What the island shows. Every change is passed on to the island's own layer (Island.swift), which draws and animates it.
@MainActor
final class OrbModel: ObservableObject {
  @Published var renderStatus = IslandRenderStatus.starting
  @Published var attention: Float = 0 { didSet { sync() } }
  @Published var working = false { didSet { sync() } }
  @Published var hover = false { didSet { sync() } }
  // The mouse is down on it: the orb gives a little at once, so a click shows it landed even when the Mac is busy.
  @Published var pressed = false { didSet { sync() } }
  @Published var glance: String? { didSet { sync() } }
  // Tucked into a thin notch at the edge, until you hover it.
  @Published var tucked = false { didSet { sync() } }
  // Living in the camera notch instead of at the right edge: a pill under the housing that wakes
  // on hover. Width and depth come from the screen the pill hangs from, set by the companion.
  @Published var notch = false { didSet { sync() } }
  var notchWidth: CGFloat = 200 { didSet { sync() } }
  var notchInset: CGFloat = 0 { didSet { sync() } }
  // A nudge is waiting behind the tucked notch; the notch widens a little and breathes until you
  // hover it - and only while something actually waits: anything that takes the waiting slot
  // clears it, and the periodic check stops the breath once the card is gone from the list.
  @Published var nudging = false { didSet { sync() } }
  // Vahti's panel is open beside the island; the orb turns toward it.
  @Published var panel = false { didSet { sync() } }
  // When something new last came in; the rim runs wild for a few seconds after.
  @Published var burst = Date.distantPast { didSet { sync() } }
  // When Vahti last saw something done; a green ring ripples out from the orb.
  @Published var celebrated = Date.distantPast { didSet { sync() } }
  // The halo round the outline: Setup's switch and brightness, and the last one-cycle alert that
  // stood in for a sound. Kept on the model so the island's thread never reads defaults itself.
  var glowOn = true { didSet { sync() } }
  var glowLevel: CGFloat = 0.6 { didSet { sync() } }
  var glowPulse = Date.distantPast { didSet { sync() } }
  var center = NSPoint.zero { didSet { sync() } }
  weak var renderer: IslandRenderer? { didSet { sync() } }

  private func sync() {
    // The island's thread reads the pointer in screen points from the top left, so the orb's middle goes over that way.
    let top = NSScreen.screens.first?.frame.maxY ?? 0
    renderer?.set { g in
      g.tucked = tucked
      g.notch = notch
      g.notchWidth = Float(notchWidth)
      g.notchInset = Float(notchInset)
      g.hover = hover
      g.pressed = pressed
      g.nudging = nudging
      g.panel = panel
      g.glance = glance != nil
      g.attention = attention
      g.working = working
      g.burst = burst
      g.celebrated = celebrated
      g.glowOn = glowOn
      g.glowLevel = Float(glowLevel)
      g.glowPulse = glowPulse
      g.still = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
      g.center = CGPoint(x: center.x, y: top - center.y)
    }
  }

  // How much of its window the island fills: a notch when tucked, taller with a line under the orb. The window itself
  // stays at the biggest size, so changes are drawn as one smooth spring and never resize a window. Wide enough for
  // the camera-notch pill as well as the right-edge island, with IslandGlow.reach to spare on both sides of the
  // pill so the halo wraps the notch instead of clipping at the window's edge; what is not painted lets the mouse through.
  nonisolated static let window = CGSize(width: 252, height: 136)
  nonisolated static func size(tucked: Bool, nudging: Bool, glance: Bool) -> CGSize {
    if tucked { return nudging ? CGSize(width: 18, height: 76) : CGSize(width: 12, height: 64) }
    return CGSize(width: 78, height: glance ? 136 : 104)
  }
  // In the notch: a pill as wide as the camera housing, hanging just deeper than the notch itself. Its size never
  // changes: the orb slides down from behind the housing and climbs back, rather than the pill growing.
  nonisolated static func notchSize(tucked: Bool, width: CGFloat, inset: CGFloat) -> CGSize {
    CGSize(width: width, height: notchOrbDepth(inset: inset) + (tucked ? -39 : 39))
  }
  // The orb's depth below the window's top in the notch: just under the housing, centred in the grown pill.
  nonisolated static func notchOrbDepth(inset: CGFloat) -> CGFloat { inset + 4 + 39 }
  var size: CGSize {
    notch ? OrbModel.notchSize(tucked: true, width: notchWidth, inset: notchInset)
          : OrbModel.size(tucked: tucked, nudging: nudging, glance: glance != nil)
  }
}

// Every change in the island's shape springs, never snaps.
let islandSpring = Animation.spring(response: 0.42, dampingFraction: 0.84)

// Where the island lives: always out at the right edge, tucked into a sliver that opens on hover, a pill in the
// camera notch that wakes on hover, or hidden (the open shortcut still works).
enum IslandMode: String, CaseIterable {
  case always, hover, notch, hidden
  var title: String { ["always": "Always shown", "hover": "Tucked away, shown on hover", "notch": "In the notch", "hidden": "Hidden"][rawValue]! }
}

// How the orb's world is lit. "Hour" follows the sun where you are, like getkier.com: day, golden hour, then night.
enum Appearance: String, CaseIterable {
  case hour, light, dark, system
  var title: String { ["hour": "By the hour", "light": "Light", "dark": "Dark", "system": "System"][rawValue]! }
}

// Golden hour, twilight and night, each 0 to 1, for the shaders, as getkier.com draws them.
@MainActor
enum Daylight {
  // What the shaders draw now, eased toward where the sun is over about a second (the site's 1.4 per second), so a
  // change of phase, or of the setting, glides instead of jumping.
  private static var shown: SIMD3<Float>?
  private static var tick = Date()
  private static var target: (at: Date, value: SIMD3<Float>)?

  static var now: (dusk: Float, twilight: Float, night: Float) {
    let goal = aim()
    let dt = Float(min(1, Date().timeIntervalSince(tick)))
    tick = Date()
    var s = shown ?? goal
    s += (goal - s) * min(1, dt * 1.4)
    shown = s
    return (s.x, s.y, s.z)
  }

  // Where the light is heading; the island's own layer eases toward it itself.
  static var goal: SIMD3<Float> { aim() }

  private static func aim() -> SIMD3<Float> {
    switch Appearance(rawValue: UserDefaults.standard.string(forKey: "vahtiAppearance") ?? "") ?? .hour {
    case .light: return [0, 0, 0]
    case .dark: return [1, 0, 1]
    case .system: return NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? [1, 0, 1] : [0, 0, 0]
    case .hour:
      // The sun moves slowly: worked out again every half minute, not every frame.
      if let t = target, Date().timeIntervalSince(t.at) < 30 { return t.value }
      let v = sun(Date())
      target = (Date(), v)
      return v
    }
  }

  // The sun's height from the date, the clock and the time zone (which gives the longitude), at a mid-northern
  // latitude: no location permission needed. Night once it's 6 degrees below the horizon, twilight from 4 above to
  // 6 below, and golden hour building from 14 degrees down, held through twilight and night.
  static func sun(_ date: Date, zone: TimeZone = .current) -> SIMD3<Float> {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = zone
    let year = cal.component(.year, from: date)
    let offsets = [1, 7].compactMap { cal.date(from: DateComponents(year: year, month: $0, day: 1)) }.map { zone.secondsFromGMT(for: $0) }
    let standard = Double(offsets.min() ?? zone.secondsFromGMT(for: date)) / 3600
    var utc = Calendar(identifier: .gregorian)
    utc.timeZone = TimeZone(identifier: "UTC")!
    let hours = Double(utc.component(.hour, from: date)) + Double(utc.component(.minute, from: date)) / 60
    let day = Double(cal.ordinality(of: .day, in: .year, for: date) ?? 1)
    let rad = Double.pi / 180
    let decl = -23.44 * cos(2 * Double.pi * (day + 10) / 365) * rad
    let lat = 45 * rad
    let hourAngle = (hours + standard - 12) * 15 * rad
    let elevation = asin(sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(hourAngle)) / rad
    let night: Float = elevation <= -6 ? 1 : 0
    let twilight: Float = elevation > -6 && elevation < 4 ? 1 : 0
    let t = min(1, max(0, (elevation - 14) / (2 - 14)))
    let dusk: Float = night + twilight > 0 ? 1 : Float(t * t * (3 - 2 * t))
    return [dusk, twilight, night]
  }
}

// The island's outline: flush with the screen edge on the right, rounded on the left, and flaring into the edge at the
// top and bottom with concave curves, so it reads as growing out of the screen.
struct IslandShape: Shape {
  var fillet: CGFloat = 16
  var radius: CGFloat = 24

  // The curves morph too, from the notch's tight ones to the island's wide ones.
  var animatableData: AnimatablePair<CGFloat, CGFloat> {
    get { AnimatablePair(fillet, radius) }
    set { fillet = newValue.first; radius = newValue.second }
  }

  func path(in r: CGRect) -> Path {
    let W = r.width, H = r.height, f = fillet, R = radius
    var p = Path()
    p.move(to: CGPoint(x: W, y: 0))
    p.addLine(to: CGPoint(x: W, y: H))
    p.addQuadCurve(to: CGPoint(x: W - f, y: H - f), control: CGPoint(x: W, y: H - f))
    p.addLine(to: CGPoint(x: R, y: H - f))
    p.addQuadCurve(to: CGPoint(x: 0, y: H - f - R), control: CGPoint(x: 0, y: H - f))
    p.addLine(to: CGPoint(x: 0, y: f + R))
    p.addQuadCurve(to: CGPoint(x: R, y: f), control: CGPoint(x: 0, y: f))
    p.addLine(to: CGPoint(x: W - f, y: f))
    p.addQuadCurve(to: CGPoint(x: W, y: 0), control: CGPoint(x: W, y: f))
    p.closeSubpath()
    return p
  }
}

// Vahti's mark inside its windows: a white disc with the icon's thin compass star cut out, the diagonals at half strength.
// The chrome orb lives only in the island; everywhere else it's this, as on getkier.com.
struct VahtiMark: View {
  // Rotate the mark in quarter turns while working and finish square.
  var working = false
  @State private var turns = 0.0

  var body: some View {
    Canvas { ctx, size in
      let s = min(size.width, size.height) / 24
      ctx.translateBy(x: (size.width - 24 * s) / 2, y: (size.height - 24 * s) / 2)
      ctx.scaleBy(x: s, y: s)
      ctx.fill(Path(ellipseIn: CGRect(x: 0.8, y: 0.8, width: 22.4, height: 22.4)), with: .color(Vahti.bright))
      ctx.blendMode = .destinationOut
      ctx.fill(Self.star(rv: 5.6, rh: 5.6, waist: 0.75, turn: 45), with: .color(.black.opacity(0.55)))
      ctx.fill(Self.star(rv: 9.4, rh: 8.9, waist: 1.15, turn: 0), with: .color(.black))
    }
    .rotationEffect(.degrees(turns * 90))
    .task(id: working) {
      while working && !Task.isCancelled {
        withAnimation(.spring(duration: 0.6, bounce: 0.3)) { turns += 1 }
        try? await Task.sleep(for: .milliseconds(850))
      }
    }
  }

  // The same mark for the menu bar, as a template the bar tints for light or dark.
  static func barImage(size: CGFloat = 16) -> NSImage {
    let image = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
      guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
      ctx.scaleBy(x: rect.width / 24, y: rect.height / 24)
      ctx.setFillColor(NSColor.black.cgColor)
      ctx.fillEllipse(in: CGRect(x: 0.8, y: 0.8, width: 22.4, height: 22.4))
      ctx.setBlendMode(.destinationOut)
      ctx.addPath(star(rv: 5.6, rh: 5.6, waist: 0.75, turn: 45).cgPath)
      ctx.setFillColor(NSColor.black.withAlphaComponent(0.55).cgColor)
      ctx.fillPath()
      ctx.addPath(star(rv: 9.4, rh: 8.9, waist: 1.15, turn: 0).cgPath)
      ctx.setFillColor(NSColor.black.cgColor)
      ctx.fillPath()
      return true
    }
    image.isTemplate = true
    image.accessibilityDescription = "Vahti"
    return image
  }

  // Four thin points round the middle of a 24 point square, each edge hugging its axis down to a small waist.
  static func star(rv: CGFloat, rh: CGFloat, waist w: CGFloat, turn: CGFloat) -> Path {
    let a = turn * .pi / 180
    func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: 12 + x * cos(a) - y * sin(a), y: 12 + x * sin(a) + y * cos(a)) }
    let tips = [p(0, -rv), p(rh, 0), p(0, rv), p(-rh, 0)]
    let sides: [(CGFloat, CGFloat)] = [(1, -1), (1, 1), (-1, 1), (-1, -1)]
    var path = Path()
    path.move(to: tips[0])
    for (k, (x, y)) in sides.enumerated() {
      let (near, far) = k % 2 == 0 ? ((0.25, 1.7), (1.7, 0.25)) : ((1.7, 0.25), (0.25, 1.7))
      path.addQuadCurve(to: p(x * w, y * w), control: p(x * w * near.0, y * w * near.1))
      path.addQuadCurve(to: tips[(k + 1) % 4], control: p(x * w * far.0, y * w * far.1))
    }
    path.closeSubpath()
    return path
  }
}

// Over the island's own Metal layer (Island.swift), the one thing SwiftUI still draws: the glance, one short line under
// the orb when something is worth a glance ("in 5 min", "2 overdue", "Claude asks"). It fades and shrinks into the notch
// with the orb as the island tucks away.
struct IslandView: View {
  @ObservedObject var model: OrbModel

  var body: some View {
    let shape = model.tucked ? IslandShape(fillet: 6, radius: 4) : IslandShape()
    let size = model.size
    ZStack(alignment: model.notch ? .top : .center) {
      if model.renderStatus != .metal {
        IslandFallback(model: model)
      }
      // The glance chip is a right-edge thing; in the notch the nudge toast covers it.
      if let glance = model.glance, !model.notch {
        Text(glance)
          .font(.system(size: 10, weight: .medium, design: .rounded))
          // The orb has no backdrop, but the glance is never bare text on the desktop: it sits on its own small,
          // translucent dark chip.
          .foregroundStyle(Color(white: 0.95).opacity(0.9))
          .padding(.horizontal, 7)
          .padding(.vertical, 2)
          .background(Capsule().fill(Color.black.opacity(0.5)))
          .lineLimit(1)
          .offset(x: -2, y: 38)
          .transition(.opacity)
          .opacity(model.tucked ? 0 : (model.hover || model.pressed || model.working || model.attention > 0 ? 1 : 0.75))
          .animation(.easeOut(duration: 0.2), value: model.hover || model.pressed || model.working || model.attention > 0)
          .scaleEffect(model.tucked ? 0.35 : 1)
      }
    }
    .frame(width: size.width, height: size.height)
    .modifier(IslandClip(notch: model.notch, tucked: model.tucked, shape: shape))
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: model.notch ? .top : .trailing)
  }
}

// The island's clip: the right-edge outline, or the notch's top-flush pill. clipShape takes one concrete type.
private struct IslandClip: ViewModifier {
  let notch: Bool
  let tucked: Bool
  let shape: IslandShape
  func body(content: Content) -> some View {
    // The notch pill has no backdrop and never resizes, so there is nothing left to clip: the orb hangs free.
    if notch { content }
    else { content.clipShape(shape) }
  }
}

// No Metal dependency, including when artwork decoding fails. The same hit outline and controls stay usable.
struct IslandFallback: View {
  @ObservedObject var model: OrbModel
  private static let artwork = Bundle.main.url(forResource: "orb", withExtension: "png").flatMap { NSImage(contentsOf: $0) }

  private var orb: some View {
    Group {
      if let artwork = Self.artwork {
        Image(nsImage: artwork).resizable().scaledToFit()
      } else {
        Circle().fill(LinearGradient(colors: [.white, .gray, .white, .black.opacity(0.7)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
          .overlay(VahtiMark().padding(12))
      }
    }
    .frame(width: 58, height: 58)
    .scaleEffect(model.pressed ? 0.93 : model.hover ? 1.08 : 1)
  }

  var body: some View {
    if model.notch {
      // The non-Metal notch gets the same slide, drawn by SwiftUI: a tall transparent canvas, the
      // orb gliding between behind the housing and its spot below it, the housing zone masked out.
      // model.tucked changes arrive wrapped in islandSpring, so the glide animates like Metal's.
      let depth = OrbModel.notchOrbDepth(inset: model.notchInset)
      let canvas = depth + 40
      ZStack(alignment: .top) {
        orb
          // The orb's 58pt frame is top-aligned, so its centre sits 29 in: land the centre on the reveal
          // depth (open) or the housing's hide depth (tucked) - exactly where containsIsland clicks it.
          .offset(y: (model.tucked ? model.notchInset - 40 : depth) - 29)
      }
      .frame(width: model.size.width, height: canvas, alignment: .top)
      .mask(VStack(spacing: 0) { Color.clear.frame(height: model.notchInset); Color.black })
      .fixedSize()
      // Pin the tall canvas to the pill's height, top-anchored: IslandView's fixed frame then has nothing
      // to recenter, and the canvas overflows straight down from the view's top.
      .frame(width: model.size.width, height: model.size.height, alignment: .top)
      .accessibilityLabel("Vahti orb, non-Metal drawing")
    } else {
      ZStack {
        if !model.tucked {
          orb.offset(x: -2, y: model.glance == nil ? 0 : -8)
        }
      }
      .accessibilityLabel("Vahti orb, non-Metal drawing")
    }
  }
}

// The island's window content: the drawing on top, and all the clicking, dragging and hovering handled here.
final class IslandHost: NSView {
  var onClick: () -> Void = {}
  var onDrag: (CGFloat) -> Void = { _ in }
  var menuFor: () -> NSMenu = { NSMenu() }
  var onHover: (Bool) -> Void = { _ in }
  // Only in "tucked away, shown on hover": the notch's footprint stays a target while the orb is open. In always-shown
  // mode there is no visible notch, so that strip is empty desktop and lets clicks through.
  var keepsNotchTarget = false
  // Screen coordinates from the real auxiliary menu-bar areas, independent of rendering caps.
  var notchLaunchArea = CGRect.zero
  let model = OrbModel()
  private var start: NSPoint?
  private var moved = false
  private var pointerTimer: Timer?
  private var pointerMonitors: [Any] = []

  override init(frame: NSRect) {
    super.init(frame: frame)
    if let renderer = IslandRenderer(size: bounds.size, onStatus: { [weak self] status in
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.model.renderStatus = status
      }
    }) {
      let canvas = IslandCanvas(renderer, frame: bounds)
      canvas.autoresizingMask = [.width, .height]
      addSubview(canvas)
      model.renderer = canvas.renderer
      // The hour's light, looked at every couple of seconds; the island only wakes for it when it has changed.
      canvas.renderer.set { $0.light = Daylight.goal }
      Timer.coalesced(every: 2) { [weak canvas] _ in
        MainActor.assumeIsolated {
          canvas?.renderer.checkHealth()
          canvas?.renderer.set { $0.light = Daylight.goal }
        }
      }
    }
    let host = NSHostingView(rootView: IslandView(model: model).environment(\.openURL, LinkPolicy.action).followsReduceMotion())
    // The window never changes size, so SwiftUI mustn't report sizes to AppKit: by default every frame of the open and
    // close animation made AppKit lay the window out again, which under load cost most of the main thread.
    host.sizingOptions = []
    host.frame = bounds
    host.autoresizingMask = [.width, .height]
    addSubview(host)
  }

  required init?(coder: NSCoder) { fatalError() }

  // The part of the window the island covers right now; around it the window is see-through and lets the mouse past.
  var shown: NSRect {
    let s = model.size
    if model.notch { return NSRect(x: bounds.midX - s.width / 2, y: bounds.maxY - s.height, width: s.width, height: s.height) }
    return NSRect(x: bounds.maxX - s.width, y: bounds.midY - s.height / 2, width: s.width, height: s.height)
  }

  // The shape the island currently paints, from the Metal renderer when it runs, else from the model.
  private var hitGeometry: IslandHitGeometry {
    (model.renderStatus == .metal ? model.renderer?.hitGeometry : nil) ?? IslandHitGeometry(
      width: model.size.width, height: model.size.height,
      fillet: model.tucked ? 6 : 16, radius: model.tucked ? 4 : 24)
  }

  // Returning nil from hitTest only skips views in this window; it does not pass a click
  // to another app. Make the window itself transparent outside the painted outline.
  func containsIsland(_ point: NSPoint) -> Bool {
    let geometry = hitGeometry
    if model.notch {
      // Clicks belong to the painted shapes alone: the pill hanging from the window's top, centred, and the
      // orb below the housing once it is out. The expanded retention region is hover-only (hoverContains),
      // so a menu extra beside the notch keeps its clicks.
      let pill = CGRect(x: bounds.midX - geometry.width / 2, y: bounds.maxY - geometry.height, width: geometry.width, height: geometry.height)
      if pill.contains(point) { return true }
      guard !model.tucked else { return false }
      let orb = CGPoint(x: bounds.midX, y: bounds.maxY - OrbModel.notchOrbDepth(inset: model.notchInset))
      return hypot(point.x - orb.x, point.y - orb.y) <= 36
    }
    let local = CGPoint(x: point.x - bounds.maxX + geometry.width,
                        y: point.y - bounds.midY + geometry.height / 2)
    let outline = IslandShape(fillet: geometry.fillet, radius: geometry.radius)
      .path(in: CGRect(x: 0, y: 0, width: geometry.width, height: geometry.height))
    // Tucked, the thin notch at the edge is what you hover to bring the orb back, so it keeps its whole outline.
    if model.tucked { return outline.contains(local) }
    // Expanded, nothing is painted behind the orb, so only what is visible takes the mouse: the orb itself and,
    // when there is one, the glance chip under it. The rest of the old island lets clicks through to the desktop.
    let midX = bounds.maxX - geometry.width / 2, midY = bounds.midY
    let glance = model.glance != nil
    let orb = CGPoint(x: midX - 2, y: midY + (glance ? 8 : 0))
    if hypot(point.x - orb.x, point.y - orb.y) <= 36 { return true }
    // The notch's own footprint at the screen edge stays a target while expanded, so a stationary pointer that just
    // opened the notch is still inside it and the island doesn't tuck and reopen under it.
    let notch = OrbModel.size(tucked: true, nudging: true, glance: false)
    if keepsNotchTarget,
       CGRect(x: bounds.maxX - notch.width, y: midY - notch.height / 2, width: notch.width, height: notch.height)
      .contains(point) { return true }
    if glance {
      let chip = CGRect(x: midX - 2 - 38, y: midY - 38 - 11, width: 76, height: 22)
      return chip.contains(point) && outline.contains(local)
    }
    return false
  }

  // A tucked orb wakes only in the upper half of the actual camera housing. Once open, retain the generous
  // strip-to-orb path so moving down onto it does not make it tuck under the pointer.
  // Hover only: click routing still follows containsIsland.
  private func hoverContains(_ point: NSPoint) -> Bool {
    if model.notch {
      let geometry = hitGeometry
      let margin: CGFloat = 48
      // The strip: the housing's span plus a margin, from the screen's top edge to just past the pill.
      let strip = CGRect(x: bounds.midX - geometry.width / 2 - margin, y: bounds.maxY - geometry.height - 8,
                         width: geometry.width + margin * 2, height: geometry.height + 8)
      // The orb's zone: its revealed spot plus a margin. Static, so moving straight from behind the notch
      // onto the orb never crosses a gap while the island answers. Both rects are hover-only: clicks stay
      // with what is painted.
      let depth = OrbModel.notchOrbDepth(inset: model.notchInset)
      let zone = CGRect(x: bounds.midX - 36 - margin, y: bounds.maxY - depth - 36 - 24,
                        width: (36 + margin) * 2, height: depth + 36 + 24)
      guard let window else { return false }
      let screenPoint = window.convertPoint(toScreen: convert(point, to: nil))
      // Test launch in screen coordinates; the wider retention rects remain window-local.
      if NotchHover.contains(screenPoint, launch: notchLaunchArea, expanded: !model.tucked, strip: .zero, orbZone: .zero) { return true }
      return NotchHover.contains(point, launch: .zero, expanded: !model.tucked, strip: strip, orbZone: zone)
    }
    return containsIsland(point)
  }

  override func hitTest(_ point: NSPoint) -> NSView? {
    containsIsland(convert(point, from: superview)) ? self : nil
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    pointerTimer?.invalidate()
    pointerMonitors.forEach(NSEvent.removeMonitor)
    pointerMonitors = []
    guard window != nil else { return }
    // Movement restores input even while the panel is click-through. The timer also
    // follows animated shape changes beneath a stationary pointer, in menu tracking too.
    // Every mouse event syncs at once; the timer only covers a pointer that holds still.
    if let m = NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged]) { [weak self] _ in
      self?.pointerMoved()
    } { pointerMonitors.append(m) }
    if let m = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged]) { [weak self] event in
      self?.pointerMoved()
      return event
    } { pointerMonitors.append(m) }
    pointerFastUntil = CACurrentMediaTime() + Self.pointerLinger
    startPointerTimer(fast: true)
    syncPointer()
  }

  // The pointer timer runs at 60 Hz while the pointer is moving, over the island, or just was, so animated shape
  // changes under a stationary pointer are followed frame by frame. Otherwise it drops to 10 Hz: a quiet
  // desktop no longer wakes the app sixty times a second. Mouse movement itself is never delayed (monitors).
  private static let pointerLinger: CFTimeInterval = 1.5
  private var pointerFastUntil: CFTimeInterval = 0
  private var pointerTimerFast = true

  private func startPointerTimer(fast: Bool) {
    pointerTimer?.invalidate()
    pointerTimerFast = fast
    let timer = Timer(timeInterval: fast ? 1.0 / 60 : 0.1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.pointerTick() }
    }
    if !fast { timer.tolerance = 0.03 }
    pointerTimer = timer
    RunLoop.main.add(timer, forMode: .common)
  }

  private func pointerMoved() {
    pointerFastUntil = CACurrentMediaTime() + Self.pointerLinger
    if !pointerTimerFast { startPointerTimer(fast: true) }
    syncPointer()
  }

  private func pointerTick() {
    syncPointer()
    let now = CACurrentMediaTime()
    if model.hover || model.pressed || model.glance != nil || start != nil { pointerFastUntil = now + Self.pointerLinger }
    let fast = now < pointerFastUntil
    if fast != pointerTimerFast { startPointerTimer(fast: fast) }
  }

  deinit {
    pointerTimer?.invalidate()
    pointerMonitors.forEach(NSEvent.removeMonitor)
  }

  // When hover last held: a short hysteresis bridges the hand-off between the strip and the orb's
  // zone and ignores the pointer grazing a corner on its way elsewhere.
  private var hoverLeftAt: CFTimeInterval?

  func syncPointer() {
    guard let window else { return }
    let point = convert(window.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil)
    let click = window.isVisible && containsIsland(point)
    var hover = window.isVisible && hoverContains(point)
    if hover {
      hoverLeftAt = nil
    } else if model.hover {
      // The hysteresis is a notch affair: the right-edge island's hover and exit timers keep their own timing.
      if model.notch {
        let now = CACurrentMediaTime()
        if hoverLeftAt == nil { hoverLeftAt = now }
        if now - hoverLeftAt! < 0.15 { hover = true } else { hoverLeftAt = nil }
      }
    } else {
      hoverLeftAt = nil
    }
    // Keep a drag that began on Vahti until mouseUp, even outside its outline.
    let ignore = !click && start == nil
    if window.ignoresMouseEvents != ignore { window.ignoresMouseEvents = ignore }
    if model.hover != hover {
      model.hover = hover
      onHover(hover)
    }
  }

  func track() {
    guard let w = window else { return }
    // The orb's middle in the window: centred in the notch's pill, or in the island's right-edge footprint.
    let sh = shown
    let local = model.notch
      ? NSPoint(x: sh.midX, y: sh.maxY - OrbModel.notchOrbDepth(inset: model.notchInset))
      : NSPoint(x: sh.midX - 2, y: sh.midY + (model.glance == nil ? 0 : 8))
    model.center = w.convertPoint(toScreen: local)
  }

  override func mouseDown(with event: NSEvent) {
    start = NSEvent.mouseLocation
    moved = false
    model.pressed = true
    Lag.input("A click on the island", event)
  }
  override func mouseDragged(with event: NSEvent) {
    guard let s = start else { return }
    let now = NSEvent.mouseLocation
    if abs(now.y - s.y) > 3 { moved = true; model.pressed = false }
    if moved { onDrag(now.y - s.y); start = now }
  }
  override func mouseUp(with event: NSEvent) {
    model.pressed = false
    start = nil
    if !moved { onClick() }
    syncPointer()
  }
  override func rightMouseDown(with event: NSEvent) { NSMenu.popUpContextMenu(menuFor(), with: event, for: self) }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// Record slow event delivery and main-thread stalls in lag.log, without message content.
enum Lag {
  private static let queue = DispatchQueue(label: "Vahti lag")
  private static let url = URL(fileURLWithPath: NSHomeDirectory() + "/Library/Application Support/Vahti/lag.log")

  static func note(_ line: String) {
    let stamp = Date().formatted(.iso8601.year().month().day().time(includingFractionalSeconds: false).dateTimeSeparator(.space))
    queue.async {
      let data = Data("\(stamp) \(line)\n".utf8)
      if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(data); try? h.close() } else { try? data.write(to: url) }
    }
  }

  // From the press itself to Vahti seeing it: the window server and the main thread both have to let it through.
  static func input(_ what: String, _ event: NSEvent) {
    let ms = (ProcessInfo.processInfo.systemUptime - event.timestamp) * 1000
    if ms > 60 { note("\(what) reached Vahti \(Int(ms)) ms after the press") }
  }

  // A thread of its own asks the main thread to answer twice a second and notes when it was too busy to.
  static func watch() {
    let t = Thread {
      while true {
        let sent = CACurrentMediaTime()
        let answered = DispatchSemaphore(value: 0)
        DispatchQueue.main.async { answered.signal() }
        answered.wait()
        let ms = (CACurrentMediaTime() - sent) * 1000
        if ms > 200 { note("Vahti's main thread was stuck for \(Int(ms)) ms") }
        Thread.sleep(forTimeInterval: 0.5)
      }
    }
    t.name = "Vahti lag watch"
    t.qualityOfService = .utility
    t.start()
  }
}

// A global shortcut as Settings keeps it (Views.swift ShortcutField): the key, Carbon's modifiers, and how it reads.
struct Shortcut: Codable, Equatable {
  var key: Int
  var modifiers: Int
  var label: String

  static let open = Shortcut(key: kVK_ANSI_K, modifiers: cmdKey | optionKey, label: "K")
  static let find = Shortcut(key: kVK_ANSI_K, modifiers: cmdKey | optionKey | shiftKey, label: "K")
  static let changed = Notification.Name("VahtiShortcutChanged")
  // While one is being recorded the shortcuts let go, so pressing the current one records it instead of running it.
  static let recording = Notification.Name("VahtiShortcutRecording")

  var symbols: String {
    (modifiers & controlKey != 0 ? "⌃" : "") + (modifiers & optionKey != 0 ? "⌥" : "") + (modifiers & shiftKey != 0 ? "⇧" : "")
      + (modifiers & cmdKey != 0 ? "⌘" : "") + label
  }

  static func saved(_ name: String, or fallback: Shortcut) -> Shortcut {
    guard let data = UserDefaults.standard.data(forKey: "shortcut.\(name)"), let s = try? JSONDecoder().decode(Shortcut.self, from: data) else { return fallback }
    return s
  }

  static func save(_ s: Shortcut?, as name: String) {
    if let s, let data = try? JSONEncoder().encode(s) { UserDefaults.standard.set(data, forKey: "shortcut.\(name)") } else { UserDefaults.standard.removeObject(forKey: "shortcut.\(name)") }
    NotificationCenter.default.post(name: changed, object: nil)
  }

  // A key pressed with Command, Option or Control; anything else would take that key from every app.
  init?(_ e: NSEvent) {
    let f = e.modifierFlags.intersection(.deviceIndependentFlagsMask)
    guard !f.isDisjoint(with: [.command, .option, .control]) else { return nil }
    let named = [kVK_Space: "Space", kVK_Return: "↩", kVK_Tab: "⇥", kVK_Delete: "⌫", kVK_LeftArrow: "←", kVK_RightArrow: "→", kVK_UpArrow: "↑",
                 kVK_DownArrow: "↓", kVK_F1: "F1", kVK_F2: "F2", kVK_F3: "F3", kVK_F4: "F4", kVK_F5: "F5", kVK_F6: "F6", kVK_F7: "F7", kVK_F8: "F8",
                 kVK_F9: "F9", kVK_F10: "F10", kVK_F11: "F11", kVK_F12: "F12"]
    self.init(key: Int(e.keyCode),
              modifiers: (f.contains(.command) ? cmdKey : 0) | (f.contains(.option) ? optionKey : 0) | (f.contains(.control) ? controlKey : 0) | (f.contains(.shift) ? shiftKey : 0),
              label: named[Int(e.keyCode)] ?? (e.charactersIgnoringModifiers ?? "?").uppercased())
  }

  init(key: Int, modifiers: Int, label: String) {
    self.key = key
    self.modifiers = modifiers
    self.label = label
  }
}

// Global shortcuts (⌥⌘K for the panel, ⌥⇧⌘K for search, unless changed in Settings). Carbon hot keys need no
// permission and don't see any other keystroke. Each has its own id, and one handler sends a press to the shortcut it
// belongs to: with one shared action, a second shortcut took over the first. Letting one go frees its keys.
final class HotKey {
  nonisolated(unsafe) private static var actions: [UInt32: () -> Void] = [:]
  nonisolated(unsafe) private static var installed = false
  nonisolated(unsafe) private static var last: UInt32 = 0
  private var ref: EventHotKeyRef?
  private let id: UInt32
  private(set) var registrationError: String?

  static func failureMessage(_ status: OSStatus, shortcut: Shortcut) -> String? {
    status == noErr ? nil : "Could not register \(shortcut.symbols) (error \(status)). Choose another shortcut in Settings. Another app or macOS may be using it."
  }

  convenience init(_ s: Shortcut, action: @escaping () -> Void) { self.init(key: s.key, modifiers: s.modifiers, label: s.label, action: action) }

  init(key: Int, modifiers: Int, label: String = "", action: @escaping () -> Void) {
    HotKey.last += 1
    id = HotKey.last
    HotKey.actions[id] = action
    if !HotKey.installed {
      HotKey.installed = true
      var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
      InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
        var pressed = EventHotKeyID()
        GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &pressed)
        let id = pressed.id
        DispatchQueue.main.async { HotKey.actions[id]?() }
        return noErr
      }, 1, &spec, nil, nil)
    }
    let status = RegisterEventHotKey(UInt32(key), UInt32(modifiers), EventHotKeyID(signature: OSType(0x4B49_4552), id: id), GetApplicationEventTarget(), 0, &ref)
    registrationError = Self.failureMessage(status, shortcut: Shortcut(key: key, modifiers: modifiers, label: label))
    if let registrationError { NSLog("Vahti: \(registrationError)") }
  }

  deinit {
    if let ref { UnregisterEventHotKey(ref) }
    HotKey.actions[id] = nil
  }
}

@MainActor
final class Companion: NSObject {
  private let store: Store
  private var islandPanel: NSPanel!
  private var island: IslandHost!
  private var chatPanel: KeyPanel?
  private var bubble: NSPanel?
  private var hotKey: HotKey?
  // The search bar (FindBar.swift), on ⌥⇧⌘K unless changed.
  private var findKey: HotKey?
  private var findPanel: KeyPanel?
  private let find = FindModel()
  private var findResign: Any?
  private var monitors: [Any] = []
  private var openedAt = 0.0
  private let defaults = UserDefaults.standard
  // The camera-notch screen, if one is attached: a housing shows up as a top safe-area inset.
  private var notchScreen: NSScreen? { NSScreen.screens.first { $0.safeAreaInsets.top > 0 } }
  // "In the notch" with no notch falls back to the right edge, where it behaves like "Tucked away".
  private var inNotch: Bool { mode == .notch && notchScreen != nil }
  // Modes that collapse when idle and open on hover.
  private var tucks: Bool { mode == .hover || mode == .notch }
  // The island's window: always the island's biggest size; what's drawn inside it changes (see OrbModel.size).
  private let size = NSSize(width: OrbModel.window.width, height: OrbModel.window.height)
  private var tuckTimer: Timer?
  // The nudge's toast: its slide, the nudge waiting behind a tucked notch, and whether the pointer is on it.
  private var toast = ToastModel()
  private var waiting: (card: Card, overdue: Bool, owed: Bool)?
  private var toastCard: (card: Card, overdue: Bool)?
  private var toastSeen = false
  // The toast out now is an owed reply; daemon's owed list covers only the last 20 minutes, so an
  // unseen one must remember what it is rather than ask the list again.
  private var toastIsOwed = false
  private var toastTimer: Timer?
  private var onToast = false
  // What the glance is about, and whether the card out beside the island is that rather than a nudge.
  private var glanceAbout: GlanceAbout?
  private var glanceOut = false
  // The card out beside the island is the update's (Updater.swift).
  private var updateOut = false
  private var glanceTimer: Timer?
  // The cards seen at the last look, so a new one can ting; nil until the first look, so starting up is quiet.
  private var seen: Set<String>?

  var mode: IslandMode {
    get { IslandMode(rawValue: defaults.string(forKey: "vahtiIslandMode") ?? "") ?? (defaults.bool(forKey: "vahtiOrbHidden") ? .hidden : .always) }
    set { defaults.set(newValue.rawValue, forKey: "vahtiIslandMode") }
  }
  private var sound: Bool { defaults.object(forKey: "vahtiSound") as? Bool ?? true }
  // Setup's glow switch: on, one silent glow cycle stands in for the ting and the chime.
  private var notchGlow: Bool { defaults.object(forKey: "vahtiNotchGlow") as? Bool ?? true }
  // Something to tell you: one glow cycle when the glow is on, else the sound (which keeps its own quiet
  // hours). The non-Metal drawing has no halo, so there the sound stays or the alert would be silent.
  private func alert(sound makeSound: () -> Void) {
    if notchGlow, island.model.renderStatus == .metal { island.model.glowPulse = Date() } else { makeSound() }
  }
  // Setup's glow switch and brightness, live: the island's thread reads them from the model.
  private func syncGlow() {
    island.model.glowOn = notchGlow
    island.model.glowLevel = defaults.object(forKey: "vahtiGlowLevel") as? Double ?? 0.6
  }
  private let panelSize = NSSize(width: 400, height: 580)
  // Nudges: at most one every half hour, in the daytime; overdue things come back after three hours, up to three times.
  private let gap: TimeInterval = 30 * 60
  private let again: TimeInterval = 3 * 3600

  init(store: Store) {
    self.store = store
    super.init()
    Lag.watch()
    islandPanel = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    islandPanel.isFloatingPanel = true
    islandPanel.level = .floating
    islandPanel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    islandPanel.backgroundColor = .clear
    islandPanel.isOpaque = false
    islandPanel.hasShadow = false
    islandPanel.ignoresMouseEvents = true
    islandPanel.acceptsMouseMovedEvents = true
    island = IslandHost(frame: NSRect(origin: .zero, size: size))
    island.onClick = { [weak self] in self?.toggleChat() }
    island.onDrag = { [weak self] in self?.drag($0) }
    island.menuFor = { [weak self] in self?.menu() ?? NSMenu() }
    island.onHover = { [weak self] inside in self?.hovered(inside) }
    islandPanel.contentView = island
    island.model.tucked = tucks
    syncGlow()
    place()
    apply()
    NotificationCenter.default.addObserver(forName: .vahtiWindowShown, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { if self?.chatPanel?.isVisible == true { self?.closeChat() } }
    }
    // The mode and the glow can also be changed on the Setup page.
    var last = mode
    NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.syncGlow()
        guard self.mode != last else { return }
        last = self.mode
        self.apply()
      }
    }
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.apply() }
    }
    // In the notch the island steps aside while Vahti's own window is frontmost, like spotifast's miniplayer;
    // the panels never activate Vahti, so this only fires for the window.
    NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { if self?.inNotch == true { self?.islandPanel.orderOut(nil) } }
    }
    NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { if self?.inNotch == true { self?.islandPanel.orderFrontRegardless() } }
    }
    shortcuts()
    NotificationCenter.default.addObserver(forName: Shortcut.changed, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.shortcuts() } }
    NotificationCenter.default.addObserver(forName: Shortcut.recording, object: nil, queue: .main) { [weak self] note in
      let recording = note.object as? Bool == true
      MainActor.assumeIsolated {
        if recording { self?.hotKey = nil; self?.findKey = nil } else { self?.shortcuts() }
      }
    }
    Timer.coalesced(every: 20) { [weak self] _ in MainActor.assumeIsolated { self?.check() } }
    Timer.scheduledTimer(withTimeInterval: 8, repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.check() } }
    observeWorking()
  }

  // Follow the same request states as the window's thinking mark, without polling or doing work on the draw thread.
  private func observeWorking() {
    withObservationTracking {
      let asking = !store.asking.isEmpty
      let reading = find.reading
      island.model.working = asking || reading
    } onChange: { [weak self] in
      Task { @MainActor [weak self] in self?.observeWorking() }
    }
  }

  var visible: Bool { islandPanel.isVisible }
  // The menu bar's Show/Hide follows the mode, not the panel: in the notch the panel is
  // intentionally out while Vahti is frontmost, but the island is not hidden.
  var orbHidden: Bool { mode == .hidden }
  var orbDiagnostic: String { island.model.renderStatus.label }

  // The menu bar's Show/Hide: hidden, or back to how it was shown before.
  func toggleOrb() {
    if mode == .hidden { mode = IslandMode(rawValue: defaults.string(forKey: "vahtiIslandShown") ?? "") ?? .always }
    else { defaults.set(mode.rawValue, forKey: "vahtiIslandShown"); mode = .hidden }
    apply()
  }

  private func apply() {
    tuckTimer?.invalidate()
    island.model.notch = inNotch
    island.keepsNotchTarget = tucks
    // The pill hangs in the menu bar's strip, above the visible frame, so it needs the status window level;
    // at the right edge the island stays a plain floating panel. Stationary pins it across Spaces.
    islandPanel.level = inNotch ? .statusBar : .floating
    islandPanel.collectionBehavior = inNotch ? [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle] : [.canJoinAllSpaces, .fullScreenAuxiliary]
    if let ns = inNotch ? notchScreen : nil {
      // As wide as the camera housing, or 200 when the system won't say (spotifast's cap), within the window -
      // with the halo's reach kept free on both sides, so the glow never clips at the window's edge.
      let housing = ns.frame.width - (ns.auxiliaryTopLeftArea?.width ?? 0) - (ns.auxiliaryTopRightArea?.width ?? 0)
      island.model.notchWidth = min(max(housing > 0 ? housing : 200, 120), OrbModel.window.width - 2 * IslandGlow.reach)
      island.model.notchInset = ns.safeAreaInsets.top
    }
    switch mode {
    case .hidden:
      islandPanel.orderOut(nil); closeChat(); bubble?.orderOut(nil)
      return
    case .always: setTucked(false)
    case .hover, .notch: setTucked(!island.model.hover && chatPanel?.isVisible != true)
    }
    place()
    // Honor the frontmost rule from the start: picking the mode in the open Setup window must not
    // drop the pill over it (didBecomeActive only fires on a transition into the active state).
    // An island that was already out in another mode is put away, not just left where it moved.
    if inNotch && NSApp.isActive {
      islandPanel.orderOut(nil)
      return
    }
    islandPanel.orderFrontRegardless()
    Logger(subsystem: "to.sulopuis.vahti", category: "Orb").notice("Orb shown on screen; \(self.orbDiagnostic, privacy: .public)")
  }

  // In the tucking modes: out the moment the pointer is on it, back in a moment after it leaves. The notch
  // wakes instantly - Fitts's law: the throw is the aiming - and lingers 400ms before sleeping again.
  private func hovered(_ inside: Bool) {
    glanceTimer?.invalidate()
    if inside {
      // A moment on the island, not just passing over it, slides out what the glance is about. In the
      // notch the card comes out beside the pill; only the one-line chip under the orb is skipped.
      glanceTimer = Timer.scheduledTimer(withTimeInterval: tucks ? 0.45 : 0.35, repeats: false) { [weak self] _ in
        MainActor.assumeIsolated { if self?.island.model.hover == true { self?.showGlance() } }
      }
    } else if !inside, !tucks, glanceOut {
      toastTimer?.invalidate()
      toastTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: false) { [weak self] _ in
        MainActor.assumeIsolated { if self?.onToast == false, self?.island.model.hover == false { self?.hideToast() } }
      }
    }
    guard tucks else { return }
    tuckTimer?.invalidate()
    if inside {
      if bubble?.isVisible == true { toastSeen = true }
      setTucked(false)
      // The nudge that was waiting behind the notch slides out once the island is open.
      if let w = waiting {
        Timer.scheduledTimer(withTimeInterval: 0.2, repeats: false) { [weak self] _ in
          MainActor.assumeIsolated { if self?.island.model.hover == true { self?.showToast(w.card, overdue: w.overdue, linger: nil) } }
        }
      }
    } else { tuckSoon(after: inNotch ? 0.4 : 1.2) }
  }

  private func tuckSoon(after seconds: TimeInterval) {
    tuckTimer?.invalidate()
    tuckTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.tucks, !self.island.model.hover, !self.onToast, self.chatPanel?.isVisible != true else { return }
        // A toast you didn't answer goes back behind the notch, which breathes until you hover it.
        if let c = self.toastCard, !self.toastSeen, self.bubble?.isVisible == true { self.waiting = (c.card, c.overdue, owed: self.toastIsOwed); withAnimation(islandSpring) { self.island.model.nudging = true } }
        self.hideToast()
        self.setTucked(true)
      }
    }
  }

  private func setTucked(_ tucked: Bool) {
    guard island.model.tucked != tucked else { return }
    // Keep the island visible while an update is downloading or installing so its attached card has an anchor.
    if tucked, updater?.busy == true { return }
    withAnimation(islandSpring) { island.model.tucked = tucked }
    reshaped()
  }

  // Something new came in: a ting, the rim runs wild, a tucked island pops out for a few seconds, and its toast comes
  // with it, straight away; the reminder schedule's half hour gap is for reminders, not for news.
  private func arrived(_ card: Card) {
    island.model.burst = Date()
    let hour = Calendar.current.component(.hour, from: Date())
    alert {
      if self.sound, hour >= 8, hour < 22, let ting = NSSound(named: "Glass") { ting.volume = 0.4; ting.play() }
    }
    guard chatPanel?.isVisible != true else { return }
    remember(card)
    if tucks { setTucked(false); showToast(card, overdue: false, linger: nil); tuckSoon(after: 5) }
    else { showToast(card, overdue: false, linger: 25) }
  }

  // MARK: Where the island sits

  private var screen: NSRect { (islandPanel.screen ?? NSScreen.main)?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900) }

  // Its middle is what's remembered, so growing out of the notch and back never moves it.
  private func place() {
    // In the notch the window hangs from the screen's top, centred under the camera housing; the island
    // inside it is drawn from the top (IslandView aligns top, the shader turns the outline upright).
    if inNotch, let ns = notchScreen {
      let f = ns.frame
      island.notchLaunchArea = NotchHover.launchArea(screen: f, inset: ns.safeAreaInsets.top,
        left: ns.auxiliaryTopLeftArea, right: ns.auxiliaryTopRightArea)
      islandPanel.setFrame(NSRect(x: f.midX - size.width / 2, y: f.maxY - size.height, width: size.width, height: size.height), display: true)
      movedIsland()
      return
    }
    let s = screen
    let mid = defaults.double(forKey: "vahtiIslandMid")
    let old = defaults.double(forKey: "vahtiIslandY")
    let center = mid > 0 ? mid : old > 0 ? old + 52 : s.minY + s.height * 0.3
    let y = min(max(center - size.height / 2, s.minY + 4), s.maxY - size.height - 4)
    islandPanel.setFrame(NSRect(x: s.maxX - size.width, y: y, width: size.width, height: size.height), display: true)
    movedIsland()
  }

  // Every placement route keeps separate chat/nudge windows attached, including display changes and Show.
  private func movedIsland() {
    island.track()
    if let p = chatPanel, p.isVisible { beside(p, size: p.frame.size) }
    if let b = bubble, b.isVisible { beside(b, size: b.frame.size) }
  }

  // The island grew or shrank inside its window: hovering and clicking follow its new outline.
  private func reshaped() {
    island.syncPointer()
    island.track()
  }

  // Up and down the edge; the panel and the nudge go with it. In the notch the pill hangs from the
  // camera housing; there is nowhere to drag it.
  private func drag(_ dy: CGFloat) {
    if inNotch { return }
    var f = islandPanel.frame
    f.origin.y = min(max(f.origin.y + dy, screen.minY + 4), screen.maxY - size.height - 4)
    islandPanel.setFrame(f, display: true)
    defaults.set(f.midY, forKey: "vahtiIslandMid")
    movedIsland()
  }

  private func menu() -> NSMenu {
    let m = NSMenu()
    func add(_ title: String, _ run: @escaping () -> Void) {
      let item = NSMenuItem(title: title, action: #selector(Companion.fire(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = run
      m.addItem(item)
    }
    for option in IslandMode.allCases {
      add(option.title) { [weak self] in self?.mode = option; self?.apply() }
      m.items.last?.state = option == mode ? .on : .off
    }
    add("Ting when something new comes in") { [weak self] in self?.defaults.set(!(self?.sound ?? true), forKey: "vahtiSound") }
    m.items.last?.state = sound ? .on : .off
    add("Glow around the notch") { [weak self] in self?.defaults.set(!(self?.notchGlow ?? true), forKey: "vahtiNotchGlow") }
    m.items.last?.state = notchGlow ? .on : .off
    m.addItem(.separator())
    add("Open Vahti") { viewer.show("/") }
    add("What's New") { [weak self] in self?.openNotes() }
    if let u = updater { add(u.pending.map { "Update to Vahti \($0)" } ?? "Check for Updates…") { u.checkNow() } }
    m.addItem(.separator())
    add("Quit Vahti") { viewer.quit() }
    return m
  }

  @objc private func fire(_ item: NSMenuItem) { (item.representedObject as? () -> Void)?() }

  // MARK: The panel

  // The search bar: in the upper middle of the screen you're on, gone again on Escape or a click anywhere else.
  // The shortcuts as Settings has them; the old ones let go first, so changing one never holds both.
  private func shortcuts() {
    hotKey = nil
    findKey = nil
    hotKey = HotKey(Shortcut.saved("open", or: .open)) { [weak self] in MainActor.assumeIsolated { self?.toggleChat() } }
    findKey = HotKey(Shortcut.saved("find", or: .find)) { [weak self] in MainActor.assumeIsolated { self?.toggleFind() } }
    store.shortcutErrors["open"] = hotKey?.registrationError
    store.shortcutErrors["find"] = findKey?.registrationError
  }

  func toggleFind() {
    if let p = findPanel, p.isVisible { closeFind(); return }
    if findPanel == nil {
      let view = FindView(model: find, open: { [weak self] r in self?.openFound(r) }, ask: { [weak self] q in self?.askFound(q) },
                          close: { [weak self] in self?.closeFind() }).followsReduceMotion()
      let host = NSHostingView(rootView: view.environment(\.openURL, LinkPolicy.action))
      host.sizingOptions = []
      let p = KeyPanel(contentRect: NSRect(origin: .zero, size: FindView.size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
      p.isFloatingPanel = true
      p.level = .floating
      p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
      p.backgroundColor = .clear
      p.isOpaque = false
      // The bar draws its own shadow (FindView); the window's would trace an old outline.
      p.hasShadow = false
      p.appearance = NSAppearance(named: .darkAqua)
      p.contentView = host
      findPanel = p
    }
    find.reset()
    placeFind()
    findPanel?.makeKeyAndOrderFront(nil)
    find.shown += 1
    findResign = NotificationCenter.default.addObserver(forName: NSWindow.didResignKeyNotification, object: findPanel, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.closeFind() }
    }
    Task { await find.warm() }
  }

  private func closeFind() {
    if let o = findResign { NotificationCenter.default.removeObserver(o); findResign = nil }
    findPanel?.orderOut(nil)
  }

  // In the upper middle of the screen the pointer is on. The window is tall and clear and never resizes; the bar sits
  // at its top and grows down inside it.
  private func placeFind() {
    guard let p = findPanel, let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? NSScreen.main else { return }
    let area = screen.visibleFrame
    let size = FindView.size
    let top = area.maxY - area.height * 0.2 + FindView.margin
    p.setFrame(NSRect(x: area.midX - size.width / 2, y: top - size.height, width: size.width, height: size.height), display: true)
  }

  // Where each result lives: a card or an event in Vahti's panel, a session in the Claude app, a file in Finder, a page
  // or a message in its app.
  private func openFound(_ r: FindResult) {
    closeFind()
    if let id = r.open.card { store.show = id; if chatPanel?.isVisible != true { toggleChat() } }
    else if let id = r.open.event { store.showEvent = id; if chatPanel?.isVisible != true { toggleChat() } }
    else if let s = r.open.file, let url = URL(string: s) { NSWorkspace.shared.activateFileViewerSelecting([url]) }
    else if let s = r.open.url, let url = URL(string: s) { LinkPolicy.open(url) }
    else if let id = r.open.app, let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) {
      NSWorkspace.shared.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration())
    }
  }

  // ⌘Return: the request as a question to Vahti, answered in a new chat in the panel.
  private func askFound(_ q: String) {
    closeFind()
    let key = store.newChatKey()
    store.ask(q, agent: "vahti", key: key)
    store.showChat = key
    if chatPanel?.isVisible != true { toggleChat() }
  }

  func toggleChat() {
    // A second click right after opening is someone who wasn't sure the first one landed, not someone closing it.
    if let p = chatPanel, p.isVisible {
      if CACurrentMediaTime() - openedAt > 0.5 { closeChat() }
      return
    }
    openedAt = CACurrentMediaTime()
    // Crossfade the hover card into the panel, growing from slightly smaller around the card’s centre.
    let card = bubble?.isVisible == true ? bubble?.frame : nil
    hideToast(intoPanel: card != nil)
    if tucks { setTucked(false) }
    if chatPanel == nil {
      let host = NSHostingView(rootView: CompanionView(close: { [weak self] in self?.closeChat() }).environment(store).environment(\.openURL, LinkPolicy.action).followsReduceMotion())
      host.sizingOptions = []
      let p = KeyPanel(contentRect: NSRect(origin: .zero, size: panelSize), styleMask: [.borderless, .nonactivatingPanel, .resizable],
                       backing: .buffered, defer: false)
      p.isFloatingPanel = true
      p.level = .floating
      p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
      p.backgroundColor = .clear
      p.isOpaque = false
      p.hasShadow = true
      p.appearance = NSAppearance(named: .darkAqua)
      p.contentView = host
      chatPanel = p
    }
    Task { await store.refresh() }
    beside(chatPanel!, size: panelSize)
    if let card, let p = chatPanel { grow(p, from: card) }
    chatPanel?.makeKeyAndOrderFront(nil)
    island.model.panel = true
    let shown = openedAt
    DispatchQueue.main.async {
      let ms = (CACurrentMediaTime() - shown) * 1000
      if ms > 60 { Lag.note("The panel took \(Int(ms)) ms to open") }
    }
    // A click anywhere else, in another app or in Vahti's own window, or Escape, puts the panel away.
    let outside: (NSEvent) -> Void = { [weak self] _ in MainActor.assumeIsolated { self?.closeChat() } }
    let inside: (NSEvent) -> NSEvent? = { [weak self] event in MainActor.assumeIsolated { self?.handle(event) ?? event } }
    var added: [Any] = []
    if let m = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown], handler: outside) { added.append(m) }
    if let m = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .keyDown], handler: inside) { added.append(m) }
    monitors = added
  }

  // The panel's first fifth of a second: from 94% around the card's middle to full size, and from clear to solid. A
  // layer transform and the window's alpha, so nothing is laid out again while it runs.
  private func grow(_ p: NSPanel, from card: NSRect) {
    // With Reduce motion the panel simply appears.
    if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { p.alphaValue = 1; return }
    guard let view = p.contentView else { return }
    view.wantsLayer = true
    guard let layer = view.layer else { return }
    let f = p.frame
    let at = CGPoint(x: min(max(card.midX - f.minX, 0), f.width), y: min(max(card.midY - f.minY, 0), f.height))
    var from = CATransform3DMakeTranslation(at.x, at.y, 0)
    from = CATransform3DScale(from, 0.94, 0.94, 1)
    from = CATransform3DTranslate(from, -at.x, -at.y, 0)
    let scale = CABasicAnimation(keyPath: "transform")
    scale.fromValue = NSValue(caTransform3D: from)
    scale.toValue = NSValue(caTransform3D: CATransform3DIdentity)
    scale.duration = 0.24
    scale.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.3, 1)
    layer.add(scale, forKey: "grow")
    p.alphaValue = 0
    NSAnimationContext.runAnimationGroup { ctx in
      ctx.duration = 0.18
      ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
      p.animator().alphaValue = 1
    }
  }

  private func handle(_ event: NSEvent) -> NSEvent? {
    if event.type == .leftMouseDown, event.window === chatPanel { Lag.input("A click in the panel", event) }
    if event.type == .keyDown {
      if event.keyCode == UInt16(kVK_Escape) { closeChat(); return nil }
      return event
    }
    if event.window !== chatPanel && event.window !== islandPanel { closeChat() }
    return event
  }

  private func closeChat() {
    monitors.forEach(NSEvent.removeMonitor)
    monitors = []
    chatPanel?.orderOut(nil)
    island.model.panel = false
    if tucks { tuckSoon(after: 1.2) }
  }

  // To the left of the island, centred on it as far as the screen allows.
  // Its window is wider than a tucked island, so this measures from the island as it's drawn, not from the window.
  private func beside(_ panel: NSPanel, size: NSSize) {
    let s = screen
    let o = islandPanel.frame
    let left = o.maxX - island.model.size.width
    let y = min(max(o.midY - size.height / 2, s.minY + 8), s.maxY - size.height - 8)
    panel.setFrame(NSRect(x: left - size.width - 8, y: y, width: size.width, height: size.height), display: true)
  }

  // MARK: Nudges

  private var nudges: [String: [Double]] {
    get { (defaults.dictionary(forKey: "vahtiNudges") as? [String: [Double]]) ?? [:] }
    set { defaults.set(newValue, forKey: "vahtiNudges") }
  }

  // Overdue first, then due today, then waiting; each once, and an overdue one again after a few hours if it's still there.
  private func due(_ b: Brief) -> Card? {
    let now = Date().timeIntervalSince1970
    func ok(_ c: Card, repeatable: Bool) -> Bool {
      guard let n = nudges[c.id] else { return true }
      return repeatable && n[0] < 3 && now - n[1] > again
    }
    return b.forgotten.first { ok($0, repeatable: true) } ?? b.today.tasks.first { ok($0, repeatable: true) } ?? b.open.first { ok($0, repeatable: false) }
  }

  private func check() {
    Task {
      await store.loadBrief()
      // Calendar and Reminders on the phone, kept in step every few minutes (PhoneSync).
      PhoneSync.shared.tick()
      guard let b = store.brief else { return }
      let cards = b.panel
      // The thing the notch breathes for is over: the wait and the glow go with it. A panel card
      // ends when it leaves the list (done, snoozed, handled off-device). An owed reply's task can
      // sit off the panel and daemon's owed list covers only the last 20 minutes, and the brief's
      // done preview is bounded, so an owed wait is reconciled against the card itself: it survives
      // while the task is open and ends when the task is done, snoozed, dismissed, handled, probably done - or gone.
      if let w = waiting {
        if w.owed {
          // The daemon decides: a terminal state or a confirmed 404 ends the wait; a failed
          // lookup decides nothing, so a daemon hiccup never steals an unseen reply's glow.
          let over: Bool
          switch await store.lookupCard(w.card.id) {
          case .card(let card): over = card.needsConfirmation || ["done", "handled", "snoozed", "dismissed"].contains(card.state ?? "open")
          case .missing: over = true
          case .failed: over = false
          }
          if over {
            waiting = nil
            if island.model.nudging { withAnimation(islandSpring) { island.model.nudging = false }; reshaped() }
          }
        } else if !cards.contains(where: { $0.id == w.card.id }) {
          waiting = nil
          if island.model.nudging { withAnimation(islandSpring) { island.model.nudging = false }; reshaped() }
        }
      }
      // Work a session left behind hasn't just arrived: it waits for a quiet nudge instead of a ting.
      if let seen, mode != .hidden, let fresh = cards.filter({ !seen.contains($0.id) && $0.card != "stalled" }).max(by: { $0.ts < $1.ts }) { arrived(fresh) }
      // A card that left the list because Vahti saw it done (not one you ticked yourself) gets its own moment.
      else if let seen, mode != .hidden, chatPanel?.isVisible != true,
              let gone = (b.done ?? []).filter({ $0.state == "handled" && seen.contains($0.id) && !cards.map(\.id).contains($0.id) && $0.reason?.hasPrefix("Merged into") != true })
                .max(by: { $0.ts < $1.ts }) { closed(gone) }
      // Someone you owe something wrote again: what you owe them comes out, once per message.
      else if seen != nil, mode != .hidden, chatPanel?.isVisible != true, let o = (b.owed ?? []).first(where: { !owedSeen($0) }) { remindOwed(o) }
      // The morning and evening brief, once each.
      else if seen != nil, mode != .hidden, chatPanel?.isVisible != true, let m = b.moment, defaults.integer(forKey: "vahtiBriefSeen") != m.at { remindBrief(m) }
      // A card under Probably done is known too: saying Not done puts it back without a ting.
      seen = Set((cards + (b.probablyDone ?? [])).map(\.id))
      guard islandPanel.isVisible else { return }
      offerNotes()
      offerOwnModel()
      if b.glance != island.model.glance { withAnimation(islandSpring) { island.model.glance = b.glance }; reshaped() }
      glanceAbout = b.glanceAbout
      let next = due(b)
      island.model.attention = next != nil ? 1 : 0
      let hour = Calendar.current.component(.hour, from: Date())
      guard let next, hour >= 9, hour < 21, Date().timeIntervalSince1970 - defaults.double(forKey: "vahtiLastNudge") > gap,
            chatPanel?.isVisible != true else { return }
      nudge(next, overdue: b.forgotten.contains { $0.id == next.id })
    }
  }

  // Offer the built-in runtime when it is missing. Download installs it in the background;
  // Later leaves installation available in Setup.
  private var lastOffer = 0.0
  func openNotes() {
    store.showNotes = true
    if chatPanel?.isVisible != true { toggleChat() }
  }

  // After an update, once: a card with what's new, which opens the notes in the panel. Tried again on the next check
  // while something else is out; on a fresh install it's only marked seen.
  private func offerNotes() {
    let version = Changelog.current
    guard !version.isEmpty, defaults.string(forKey: "vahtiNotesSeen") != version else { return }
    guard Changelog.updated, let release = Changelog.all.first(where: { $0.version == version }) else {
      defaults.set(version, forKey: "vahtiNotesSeen")
      return
    }
    guard mode != .hidden, bubble?.isVisible != true, chatPanel?.isVisible != true, updater?.pending == nil else { return }
    defaults.set(version, forKey: "vahtiNotesSeen")
    waiting = nil
    if island.model.nudging { withAnimation(islandSpring) { island.model.nudging = false }; reshaped() }
    toastCard = nil
    toastSeen = true
    glanceOut = false
    let model = ToastModel()
    toast = model
    // Said as what it is: under a bare "Vahti 0.4.1", the release title in the nudge's place read as a task.
    let host = FirstClickHost(rootView: NudgeView(model: model, line: "What's new in Vahti \(version)", text: release.title, actions: [
      .init(symbol: "doc.text", help: "What's new") { [weak self] in self?.hideToast(); self?.openNotes() },
      .init(symbol: "xmark", help: "Later, from the island's menu") { [weak self] in self?.hideToast() },
    ], open: { [weak self] in self?.hideToast(); self?.openNotes() }, hovered: { [weak self] inside in self?.toastHovered(inside) }))
    if tucks { setTucked(false); tuckSoon(after: 30) }
    present(host, linger: 30)
  }

  private func offerOwnModel() {
    let now = Date().timeIntervalSince1970
    let hour = Calendar.current.component(.hour, from: Date())
    guard !defaults.bool(forKey: "vahtiModelOffered"), mode != .hidden, hour >= 9, hour < 21, now - lastOffer > 600,
          bubble?.isVisible != true, chatPanel?.isVisible != true, updater?.pending == nil else { return }
    lastOffer = now
    Task {
      await store.loadSetup()
      guard let action = store.steps.first(where: { $0.id == "model" })?.action, action.id == "mlx",
            bubble?.isVisible != true, chatPanel?.isVisible != true else { return }
      defaults.set(true, forKey: "vahtiModelOffered")
      waiting = nil
      if island.model.nudging { withAnimation(islandSpring) { island.model.nudging = false }; reshaped() }
      toastCard = nil
      toastSeen = true
      glanceOut = false
      let model = ToastModel()
      toast = model
      let host = FirstClickHost(rootView: NudgeView(model: model, line: "Vahti's own AI", text: "Run it inside Vahti: half the memory, no Ollama. A 6 GB download.", actions: [
        .init(symbol: "arrow.down", help: "Download") { [weak self] in self?.store.act(action); self?.hideToast() },
        .init(symbol: "xmark", help: "Later, from Setup") { [weak self] in self?.hideToast() },
      ], open: { [weak self] in self?.hideToast(); viewer.show("/setup") }, hovered: { [weak self] inside in self?.toastHovered(inside) }))
      if tucks { setTucked(false); tuckSoon(after: 30) }
      present(host, linger: 30)
    }
  }

  // Each card is shown once, overdue ones again after a few hours; and nothing else for half an hour after.
  private func remember(_ card: Card) {
    let now = Date().timeIntervalSince1970
    var n = nudges
    n[card.id] = [(n[card.id]?[0] ?? 0) + 1, now]
    nudges = n
    defaults.set(now, forKey: "vahtiLastNudge")
  }

  private func nudge(_ card: Card, overdue: Bool) {
    remember(card)
    // Tucked away, it doesn't throw a toast at you: the notch breathes, and the toast comes out when you hover it.
    if tucks && island.model.tucked {
      waiting = (card, overdue, owed: false)
      withAnimation(islandSpring) { island.model.nudging = true }
      reshaped()
      return
    }
    showToast(card, overdue: overdue, linger: 25)
  }

  // The hover card names the event or task behind the compact glance. Suppress it while another
  // nudge or done card is visible or waiting behind the notch.
  private func showGlance() {
    guard waiting == nil, bubble?.isVisible != true, chatPanel?.isVisible != true else { return }
    if updater?.pending != nil { showUpdate(); return }
    if let day = store.brief?.day, !day.isEmpty { showToday(day); return }
    guard island.model.glance != nil, let g = glanceAbout, !g.text.isEmpty else { return }
    toastCard = nil
    toastSeen = true
    let model = ToastModel()
    toast = model
    let host = FirstClickHost(rootView: NudgeView(model: model, line: g.line, text: g.text, actions: [], open: { [weak self] in
      self?.hideToast(); self?.toggleChat()
    }, hovered: { [weak self] inside in self?.toastHovered(inside) }))
    present(host, linger: nil)
    glanceOut = true
  }

  // Hovering on a day with something on it: the Today card instead of the one glance, and it stays while you're on it.
  // A line opens its card in the panel; an event opens the panel.
  private func showToday(_ day: [DayLine]) {
    toastCard = nil
    toastSeen = true
    let model = ToastModel()
    toast = model
    let host = FirstClickHost(rootView: TodayView(model: model, lines: day, open: { [weak self] line in
      self?.hideToast()
      if let card = line.card { self?.store.show = card } else { self?.store.showEvent = line.id }
      self?.toggleChat()
    }, hovered: { [weak self] inside in self?.toastHovered(inside) }))
    present(host, linger: nil)
    glanceOut = true
  }

  // For measuring the island's open and close: as if the pointer came onto it, or left.
  func pretendHover(_ inside: Bool) {
    island.model.hover = inside
    hovered(inside)
  }

  // For trying the nudge out: the most pressing waiting card, now, whatever the hour.
  func nudgeNow() {
    guard let b = store.brief, let card = b.forgotten.first ?? b.today.tasks.first ?? b.open.first else { return }
    nudge(card, overdue: b.forgotten.contains { $0.id == card.id })
  }

  // The toast fades in beside the island and sits against it; hovering it keeps it, and it fades away after
  // `linger` seconds, or as soon as you leave it when it came out of the notch.
  private func owedSeen(_ o: Owed) -> Bool { (defaults.stringArray(forKey: "vahtiOwedSeen") ?? []).contains("\(o.card.id)@\(o.at)") }

  // Show the relevant card with Done and Later when a reminder matters. Scheduled briefs use
  // the island too; osascript notifications would open Script Editor instead of Vahti.
  private func remindBrief(_ m: BriefMoment) {
    defaults.set(m.at, forKey: "vahtiBriefSeen")
    island.model.burst = Date()
    waiting = nil
    if island.model.nudging { withAnimation(islandSpring) { island.model.nudging = false }; reshaped() }
    toastCard = nil
    toastSeen = island.model.hover
    glanceOut = false
    let model = ToastModel()
    toast = model
    let host = FirstClickHost(rootView: NudgeView(model: model, line: m.line, text: m.text, actions: [
      .init(symbol: "xmark", help: "Dismiss") { [weak self] in self?.hideToast() },
    ], open: { [weak self] in self?.hideToast(); self?.toggleChat() }, hovered: { [weak self] inside in self?.toastHovered(inside) }))
    if tucks { setTucked(false); tuckSoon(after: 8) }
    present(host, linger: 25)
  }

  private func remindOwed(_ o: Owed) {
    defaults.set(Array(((defaults.stringArray(forKey: "vahtiOwedSeen") ?? []) + ["\(o.card.id)@\(o.at)"]).suffix(200)), forKey: "vahtiOwedSeen")
    island.model.burst = Date()
    let line = "\(o.who) just wrote. You still owe this"
    if tucks { setTucked(false); showToast(o.card, overdue: false, linger: nil, line: line, owed: true); tuckSoon(after: 8) }
    else { showToast(o.card, overdue: false, linger: 25, line: line, owed: true) }
  }

  private func showToast(_ card: Card, overdue: Bool, linger: TimeInterval?, line custom: String? = nil, owed: Bool = false) {
    waiting = nil
    glanceOut = false
    toastCard = (card, overdue)
    toastSeen = island.model.hover
    toastIsOwed = owed
    if island.model.nudging { withAnimation(islandSpring) { island.model.nudging = false }; reshaped() }
    let model = ToastModel()
    toast = model
    let line: String = custom ?? (overdue ? "Overdue, from \(card.who)" : card.who)
    let host = FirstClickHost(rootView: NudgeView(model: model, line: line, text: card.headline, actions: [
      .init(symbol: "checkmark", help: "Mark done") { [weak self] in self?.toastCard = nil; self?.store.mark(card, "done"); self?.hideToast() },
      .init(symbol: "xmark", help: "Dismiss this card") { [weak self] in self?.toastCard = nil; self?.store.mark(card, "dismissed"); self?.hideToast() },
    ], open: { [weak self] in
      // Open the referenced card, even when the panel is already visible; this action is never a toggle.
      self?.toastCard = nil; self?.hideToast(); self?.store.show = card.id
      if self?.chatPanel?.isVisible != true { self?.toggleChat() }
    }, hovered: { [weak self] inside in self?.toastHovered(inside) }))
    present(host, linger: linger)
  }

  // Vahti ticked something off on its own: its chime (or one glow cycle), a green ripple from the orb, and a toast
  // where the check draws itself and the task is struck through, with how Vahti knows and a way to undo it.
  private func closed(_ card: Card) {
    let hour = Calendar.current.component(.hour, from: Date())
    alert {
      if self.sound, hour >= 8, hour < 22 { Chime.done() }
    }
    island.model.celebrated = Date()
    waiting = nil
    if island.model.nudging { withAnimation(islandSpring) { island.model.nudging = false }; reshaped() }
    glanceOut = false
    toastCard = nil
    toastSeen = true
    let model = ToastModel()
    toast = model
    let host = FirstClickHost(rootView: DoneView(model: model, headline: card.headline, how: howDone(card.reason), undo: { [weak self] in
      self?.store.mark(card, "open"); self?.hideToast()
    }, hovered: { [weak self] inside in self?.toastHovered(inside) }))
    if tucks { setTucked(false); tuckSoon(after: 5) }
    present(host, linger: tucks ? nil : 5)
  }

  // A newer Vahti (Updater.swift), out beside the island like a nudge. Unanswered, it slides back after half a minute and
  // comes out again on hover; once Update is clicked it stays until Vahti restarts.
  func showUpdate() {
    guard let u = updater, chatPanel?.isVisible != true || u.offer.phase != .available else { return }
    waiting = nil
    if island.model.nudging { withAnimation(islandSpring) { island.model.nudging = false }; reshaped() }
    toastCard = nil
    toastSeen = true
    glanceOut = false
    let model = ToastModel()
    toast = model
    let host = FirstClickHost(rootView: UpdateView(model: model, offer: u.offer, install: { u.install() }, later: { u.later() },
      hovered: { [weak self] inside in self?.toastHovered(inside) }))
    if tucks { setTucked(false); tuckSoon(after: 30) }
    present(host, linger: u.offer.phase == .available ? 30 : u.offer.phase.working ? nil : 6)
  }

  func hideUpdate() {
    updateOut = false
    hideToast()
  }

  private func present<V: View>(_ host: NSHostingView<V>, linger: TimeInterval?) {
    // Keep downloading or installing update cards above hover cards. Never open a card over the panel.
    if updateOut, updater?.busy == true, V.self != UpdateView.self { return }
    if chatPanel?.isVisible == true, V.self != UpdateView.self { return }
    updateOut = V.self == UpdateView.self
    let model = toast
    // As tall as its one or two lines need, measured once; then it's fixed, so its slide doesn't re-lay the window out.
    let size = NSSize(width: ceil(host.fittingSize.width), height: ceil(host.fittingSize.height))
    host.sizingOptions = []
    let p = bubble ?? NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isFloatingPanel = true
    p.level = .floating
    p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    p.backgroundColor = .clear
    p.isOpaque = false
    p.hasShadow = true
    p.appearance = NSAppearance(named: .darkAqua)
    p.contentView = host
    bubble = p
    beside(p, size: size)
    p.orderFrontRegardless()
    DispatchQueue.main.async { withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) { model.shown = true } }
    toastTimer?.invalidate()
    if let linger { toastTimer = Timer.scheduledTimer(withTimeInterval: linger, repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.hideToast() } } }
  }

  private func hideToast(intoPanel: Bool = false) {
    if updateOut, updater?.busy == true { return }
    toastTimer?.invalidate()
    onToast = false
    glanceOut = false
    guard let p = bubble, p.isVisible else { return }
    let model = toast
    if intoPanel { withAnimation(.easeOut(duration: 0.2)) { model.absorbed = true; model.shown = false } }
    else { withAnimation(.easeIn(duration: 0.18)) { model.shown = false } }
    Timer.scheduledTimer(withTimeInterval: 0.22, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { if self?.toast === model, !model.shown { p.orderOut(nil) } }
    }
  }

  private func toastHovered(_ inside: Bool) {
    onToast = inside
    if inside { toastSeen = true }
    toastTimer?.invalidate()
    tuckTimer?.invalidate()
    guard !inside else { return }
    if tucks { tuckSoon(after: 1.2) }
    else { toastTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.hideToast() } } }
  }
}

// These panels never become key, so their views must explicitly accept first clicks.
// The island uses the same behavior in IslandHost.
final class FirstClickHost: NSHostingView<AnyView> {
  convenience init<Content: View>(rootView: Content) { self.init(rootView: AnyView(rootView)) }
  required init(rootView: AnyView) {
    super.init(rootView: AnyView(rootView.environment(\.openURL, LinkPolicy.action).followsReduceMotion()))
  }
  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("Unavailable") }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// The nudge: one slim line of black glass beside the island. Who it's from and what, a tick and a clock on the right,
// and a click anywhere else opens it.
final class ToastModel: ObservableObject {
  @Published var shown = false
  // Going into the panel rather than back behind the island (see toggleChat).
  @Published var absorbed = false
}

// Cards fade and scale toward the island. Transitioning into the panel only fades them.
// Avoid horizontal movement, which would clip against the card-sized window.
struct CardMotion: ViewModifier {
  @ObservedObject var model: ToastModel

  func body(content: Content) -> some View {
    content
      .scaleEffect(model.shown || model.absorbed ? 1 : 0.96, anchor: .trailing)
      .opacity(model.shown ? 1 : 0)
  }
}

// How a finished card was finished, in a few words.
func doneLine(_ card: Card) -> String {
  if let reason = card.reason, reason.hasPrefix("Sent to ") { return reason }
  return card.state == "done" ? "You marked it done" : howDone(card.reason) ?? "Done"
}

// Format completion evidence as the speaker and their quoted message, without the internal evidence prefix.
func howDone(_ reason: String?) -> String? {
  guard var r = reason?.trimmingCharacters(in: .whitespaces), !r.isEmpty else { return nil }
  if r.hasPrefix("you said so: ") { return "You said \(r.dropFirst(13))" }
  if r == "you replied in this chat" { return "You replied in the chat" }
  r = r.replacingOccurrences(of: "Looks done: ", with: "")
  if let stamp = r.range(of: #"^[^:]*\d{1,2}:\d{2}: "#, options: .regularExpression) { r = String(r[stamp.upperBound...]) }
  if let colon = r.range(of: ": "), r.distance(from: r.startIndex, to: colon.lowerBound) < 40 {
    return "\(r[..<colon.lowerBound]): “\(r[colon.upperBound...])”"
  }
  return r
}

// The toast for something done: a green circle blooms, the tick draws itself, the task is struck through, and under
// it how Vahti knows. Only Undo, since there's nothing else to do; it slides away on its own.
struct DoneView: View {
  @ObservedObject var model: ToastModel
  let headline: String
  let how: String?
  let undo: () -> Void
  let hovered: (Bool) -> Void
  @State private var bloom = false
  @State private var tick = false
  @State private var struck = false

  var body: some View {
    HStack(spacing: 12) {
      ZStack {
        Circle().fill(Color(red: 0.2, green: 0.78, blue: 0.45)).scaleEffect(bloom ? 1 : 0.3).opacity(bloom ? 1 : 0)
        Circle().strokeBorder(Color(red: 0.45, green: 0.95, blue: 0.62).opacity(0.9), lineWidth: 1.2)
        Tick().trim(from: 0, to: tick ? 1 : 0)
          .stroke(Color.white, style: StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
          .frame(width: 11, height: 9)
      }
      .frame(width: 26, height: 26)
      VStack(alignment: .leading, spacing: 2) {
        Text("Done").font(.system(size: 11, weight: .medium)).foregroundStyle(Color(red: 0.45, green: 0.95, blue: 0.62))
        Text(headline).font(.system(size: 13, weight: .medium)).lineLimit(1)
          .foregroundStyle(struck ? Color.secondary : Color.primary)
          .overlay(alignment: .leading) {
            GeometryReader { g in
              Rectangle().fill(Color.secondary).frame(width: struck ? g.size.width : 0, height: 1.2).offset(y: g.size.height / 2)
            }
          }
        if let how { Text(how).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1) }
      }
      Spacer(minLength: 2)
      RoundButton(symbol: "arrow.uturn.backward", help: "Not done, put it back", action: undo)
    }
    .padding(.leading, 12).padding(.trailing, 10).padding(.vertical, 10)
    .frame(width: 320, alignment: .leading)
    .onHover(perform: hovered)
    .raisedSurface(radius: 10)
    .modifier(CardMotion(model: model))
    .onAppear {
      withAnimation(.spring(response: 0.34, dampingFraction: 0.58).delay(0.12)) { bloom = true }
      withAnimation(.easeOut(duration: 0.28).delay(0.3)) { tick = true }
      withAnimation(.easeInOut(duration: 0.5).delay(0.55)) { struck = true }
    }
  }
}

// A tick mark, drawn from its short arm to its long one.
struct Tick: Shape {
  func path(in r: CGRect) -> Path {
    var p = Path()
    p.move(to: CGPoint(x: r.minX, y: r.minY + r.height * 0.55))
    p.addLine(to: CGPoint(x: r.minX + r.width * 0.37, y: r.maxY))
    p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
    return p
  }
}

struct NudgeView: View {
  struct Action { let symbol: String; let help: String; let run: () -> Void }
  @ObservedObject var model: ToastModel
  var badge: String? = nil
  let line: String
  let text: String
  let actions: [Action]
  let open: () -> Void
  let hovered: (Bool) -> Void

  var body: some View {
    HStack(spacing: 10) {
      if let badge { Image(systemName: badge).font(.system(size: 18)).foregroundStyle(.green) }
      VStack(alignment: .leading, spacing: 1) {
        Text(line).font(.system(size: 11, weight: .medium)).foregroundStyle(.secondary).lineLimit(1)
        Text(text).font(.system(size: 13, weight: .medium)).lineLimit(2).fixedSize(horizontal: false, vertical: true)
      }
      Spacer(minLength: 2)
      ForEach(actions.indices, id: \.self) { i in RoundButton(symbol: actions[i].symbol, help: actions[i].help, action: actions[i].run) }
    }
    .padding(.leading, 14).padding(.trailing, 10).padding(.vertical, 10)
    .frame(width: 280, alignment: .leading)
    .contentShape(Rectangle())
    .onTapGesture(perform: open)
    .onHover(perform: hovered)
    .raisedSurface(radius: 10)
    .modifier(CardMotion(model: model))
  }
}

// The Today hover card shows today’s events and tomorrow’s relevant heads-ups.
// It appears quietly on hover and uses the same black glass as nudges.
struct TodayView: View {
  @ObservedObject var model: ToastModel
  let lines: [DayLine]
  let open: (DayLine) -> Void
  let hovered: (Bool) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      ForEach(lines, id: \.self) { line in TodayRow(line: line) { open(line) } }
    }
    .padding(6)
    .frame(width: 330, alignment: .leading)
    .onHover(perform: hovered)
    .raisedSurface(radius: 10)
    .modifier(CardMotion(model: model))
  }
}

struct TodayRow: View {
  let line: DayLine
  let open: () -> Void
  @State private var hover = false

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Text(line.when).font(.system(size: 11, weight: .medium)).foregroundStyle(.secondary).lineLimit(1)
        .frame(width: 88, alignment: .leading)
      VStack(alignment: .leading, spacing: 2) {
        Text(line.text).font(.system(size: 13, weight: .medium)).lineLimit(2).fixedSize(horizontal: false, vertical: true)
        if let detail = line.detail, !detail.isEmpty {
          Text(detail).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(2).fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, 10).padding(.vertical, 7)
    .background(RoundedRectangle(cornerRadius: 10).fill(hover ? Glass.hover : .clear))
    .contentShape(Rectangle())
    .onHover { hover = $0 }
    .onTapGesture(perform: open)
  }
}

// A small round button drawn as a hairline ring, lit on hover.
struct RoundButton: View {
  let symbol: String
  let help: String
  let action: () -> Void
  @State private var hover = false

  var body: some View {
    Button(action: action) {
      Image(systemName: symbol).font(.system(size: 11, weight: .semibold))
        .frame(width: 26, height: 26)
        .background(Circle().fill(hover ? Glass.hover : .clear))
        .overlay(Circle().strokeBorder(Glass.rim, lineWidth: 0.5))
    }
    .buttonStyle(.plain)
    .onHover { hover = $0 }
    .help(help)
  }
}

// MARK: The panel, laid out like a phone app: a list, a page per item with a way back, and a chat.

enum Screen: Equatable {
  case home
  case item(String)
  case event(String)
  case chat(String)
  case notes
}

// What changed in each version, newest first: app/changelog.json, the same file the repository's releases and the update's
// description are made from.
struct Release: Codable, Identifiable {
  let version: String
  let date: String
  let title: String
  let notes: [String]
  var id: String { version }
}

enum Changelog {
  static let all: [Release] = {
    guard let url = Bundle.main.url(forResource: "changelog", withExtension: "json"), let data = try? Data(contentsOf: url) else { return [] }
    return (try? JSONDecoder().decode([Release].self, from: data)) ?? []
  }()
  static var current: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }
  // Vahti was on this Mac before this version: its vault is older than a few hours. A fresh install has nothing new to tell.
  static var updated: Bool {
    let vault = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Vahti/vahti.db")
    guard let made = (try? FileManager.default.attributesOfItem(atPath: vault.path))?[.creationDate] as? Date else { return false }
    return Date().timeIntervalSince(made) > 6 * 3600
  }
}

struct CompanionView: View {
  @Environment(Store.self) var store
  let close: () -> Void
  @State private var screen: Screen = .home
  // Cards asked for by id that the lists don't hold, fetched once.
  @State private var fetched: [String: Card] = [:]
  @AppStorage("vahtiAgent") private var agent = "claude"
  @AppStorage("vahtiShowDone") private var showDone = false

  private var waiting: [Card] {
    guard let b = store.brief else { return [] }
    return Array(b.panel.prefix(12))
  }

  // What Vahti thinks is already done or not needed, apart from what's still yours to do.
  private var probablyDone: [Card] { Array((store.brief?.probablyDone ?? []).prefix(6)) }

  // The ones the second opinion doubts: listed quietly under the rest, so nothing real goes missing.
  private var maybe: [Card] { Array((store.brief?.maybe ?? []).prefix(6)) }

  // What Vahti ticked off on its own lately, so a toast you missed can be read again, and undone.
  private var doneByVahti: [Card] { Array((store.brief?.done ?? []).prefix(5)) }
  // The calendar's side of the Today card: events and timed reminders still ahead today, tomorrow's worth knowing, the
  // next one after; each opens its page (they showed on the card but led nowhere).
  private var comingUp: [DayLine] { (store.brief?.day ?? []).filter { $0.card == nil && $0.id != nil } }
  // The next timed thing on the calendar, today or in the coming days.
  private var nextEvent: Event? {
    let now = Int(Date().timeIntervalSince1970)
    return store.brief?.today.events.first { $0.allDay != true && $0.ts > now } ?? store.brief?.soon.events.first
  }

  var body: some View {
    ZStack {
      switch screen {
      case .home: home.transition(.move(edge: .leading).combined(with: .opacity))
      case .item(let id):
        if let c = (waiting + probablyDone + maybe + doneByVahti).first(where: { $0.id == id }) ?? fetched[id] { ItemPage(card: c, agent: $agent, back: { go(.home) }).id(c.id).transition(.move(edge: .trailing)) }
        // Fetch cards missing from the current lists by id, including distant dates and search results.
        else { Color.clear.task(id: id) { if let c = await store.card(id) { fetched[id] = c } else { go(.home) } } }
      case .event(let id): EventPage(id: id, agent: $agent, back: { go(.home) }).transition(.move(edge: .trailing))
      case .chat(let key): ChatPage(key: key, agent: $agent, back: { go(.home) }, new: { go(.chat(store.newChatKey())) }).transition(.move(edge: .trailing))
      case .notes: NotesPage(back: { go(.home) }).transition(.move(edge: .trailing))
      }
    }
    .frame(minWidth: 360, minHeight: 440)
    .task { await store.loadConversations() }
    // A line clicked on the Today card opens straight to its card.
    .onAppear {
      if let id = store.show { screen = .item(id); store.show = nil }
      else if let id = store.showEvent { screen = .event(id); store.showEvent = nil }
      else if store.showNotes { screen = .notes; store.showNotes = false }
      else if let key = store.showChat { screen = .chat(key); store.showChat = nil }
    }
    .onChange(of: store.show) { if let id = store.show { go(.item(id)); store.show = nil } }
    .onChange(of: store.showEvent) { if let id = store.showEvent { go(.event(id)); store.showEvent = nil } }
    .onChange(of: store.showNotes) { if store.showNotes { go(.notes); store.showNotes = false } }
    .onChange(of: store.showChat) { if let key = store.showChat { go(.chat(key)); store.showChat = nil } }
    // Hand-offs for the cards on the list are worked out ahead, so the menu is ready when an item opens.
    .task(id: waiting.map(\.id)) { store.warmHandoffs(waiting.map(\.id)) }
    .raisedSurface(radius: 10)
    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
  }

  private func go(_ s: Screen) { withAnimation(.easeOut(duration: 0.18)) { screen = s } }

  private var home: some View {
    VStack(spacing: 0) {
      HStack(spacing: 10) {
        VahtiMark().frame(width: 28, height: 28)
        VStack(alignment: .leading, spacing: 0) {
          Text("Vahti").font(.headline)
          Text(waiting.isEmpty ? "Nothing waiting" : "\(waiting.count) waiting on you").font(.caption).foregroundStyle(.secondary)
        }
        Spacer()
        Group {
          Menu {
            Button { store.checkNow() } label: { Label(store.checking ? "Checking…" : "Refresh", systemImage: "arrow.clockwise") }
              .disabled(store.checking)
            Button { viewer.show("/setup") } label: { Label("Settings", systemImage: "gearshape") }
            Button { viewer.show("/") } label: { Label("Open Vahti", systemImage: "macwindow") }
            Divider()
            Button { viewer.quit() } label: { Label("Quit Vahti", systemImage: "power") }
          } label: { Image(systemName: "ellipsis").frame(width: 24, height: 24).contentShape(Rectangle()) }
          .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
          .accessibilityLabel("More options").help("More options")
          Button(action: close) { Image(systemName: "xmark").frame(width: 24, height: 24).contentShape(Rectangle()) }
            .accessibilityLabel("Close panel").help("Close panel, return to notch (Esc)")
        }
        .buttonStyle(.borderless)
        .focusable(false)
      }
      .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 10)

      ScrollView {
        VStack(spacing: 2) {
          ForEach(store.conversations) { c in
            HomeRow(icon: "bubble.left.and.bubble.right", kicker: "Your chat with Vahti, \(dateLabel(c.last)) \(timeLabel(c.last))", title: c.q ?? "",
                    done: { store.archive(c.key) }, doneHelp: "Put this chat away") { go(.chat(c.key)) }
          }
          ForEach(waiting) { c in
            HomeRow(icon: Kind.of(c.card).symbol, brand: c.brand, kicker: c.kicker, title: c.headline, done: { store.mark(c, "done") }) { go(.item(c.id)) }
          }
          if waiting.isEmpty { AllClear(done: doneByVahti.filter { $0.state == "handled" }.count, next: comingUp.isEmpty ? nextEvent : nil) }
          // With why Vahti thinks so: the tick agrees, the card itself has Not done or Keep.
          if !probablyDone.isEmpty {
            Text("Probably done").font(.caption.weight(.medium)).foregroundStyle(.secondary)
              .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).padding(.top, 14).padding(.bottom, 2)
            ForEach(probablyDone) { c in
              HomeRow(icon: Kind.of(c.card).symbol, brand: c.brand, kicker: c.kicker, title: c.headline, done: { store.mark(c, c.confirmStatus) }, doneHelp: c.confirmAnswer, evidence: c.reason) { go(.item(c.id)) }
            }
          }
          if !comingUp.isEmpty {
            Text("Coming up").font(.caption.weight(.medium)).foregroundStyle(.secondary)
              .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).padding(.top, 14).padding(.bottom, 2)
            ForEach(comingUp, id: \.self) { line in
              HomeRow(icon: "calendar", kicker: [line.when, line.detail].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "), title: line.text,
                      hide: line.id.map { id in { store.hideEvent(id) } }) {
                if let id = line.id { go(.event(id)) }
              }
            }
          }
          if !maybe.isEmpty {
            Text("Maybe yours").font(.caption.weight(.medium)).foregroundStyle(.secondary)
              .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).padding(.top, 14).padding(.bottom, 2)
            ForEach(maybe) { c in
              HomeRow(icon: Kind.of(c.card).symbol, brand: c.brand, kicker: c.kicker, title: c.headline, done: { store.mark(c, c.confirmStatus) }, doneHelp: c.needsConfirmation ? c.confirmAnswer : "Mark done", evidence: c.needsConfirmation ? c.reason : nil) { go(.item(c.id)) }
                .opacity(0.75)
            }
          }
          // Folded away by default: one quiet row that opens the list of what Vahti ticked off.
          if !doneByVahti.isEmpty {
            Button { withAnimation(.easeOut(duration: 0.18)) { showDone.toggle() } } label: {
              HStack(spacing: 6) {
                Image(systemName: "checkmark.circle").foregroundStyle(Color(red: 0.45, green: 0.95, blue: 0.62).opacity(0.8))
                Text("Done").font(.caption.weight(.medium)).foregroundStyle(.secondary)
                Text("\(doneByVahti.count)").font(.caption).foregroundStyle(.tertiary)
                Spacer()
                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary).rotationEffect(.degrees(showDone ? 90 : 0))
              }
              .padding(.horizontal, 8).padding(.vertical, 6).contentShape(Rectangle())
            }
            .buttonStyle(.plain).focusable(false).padding(.top, 10)
            if showDone {
              ForEach(doneByVahti) { c in DoneRow(card: c, undo: { store.mark(c, "open") }) { go(.item(c.id)) } }
              Button("View more") { viewer.show("/done") }
                .buttonStyle(.borderless).font(.caption.weight(.medium))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8).padding(.vertical, 8)
                .help("Open the full Done list in Vahti")
            }
          }
        }
        .padding(.horizontal, 8)
      }

      // A question from here starts a new conversation; inside a chat, the box continues that one.
      InputBar(placeholder: "Ask Vahti anything…", agent: $agent) { q in
        let key = store.newChatKey()
        go(.chat(key))
        store.ask(q, agent: agent, key: key)
      }
      .padding(12)
    }
  }
}

// Nothing waiting: a calm tick in the orb's colours, what Vahti already handled, and what's next on the calendar.
struct AllClear: View {
  let done: Int
  let next: Event?

  var body: some View {
    VStack(spacing: 10) {
      Image(systemName: "checkmark")
        .font(.system(size: 18, weight: .medium)).foregroundStyle(Vahti.periLight)
        .frame(width: 48, height: 48)
        .background(Circle().fill(Vahti.peri.opacity(0.10)))
        .overlay(Circle().strokeBorder(LinearGradient(colors: [Vahti.periLight, Vahti.lavender.opacity(0.35)], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1.5))
      Text("All clear").font(.system(size: 20, weight: .medium)).tracking(-0.4)
      Text(done > 0 ? "Nothing is waiting on you, and Vahti ticked off \(done) for you." : "Nothing is waiting on you. Vahti taps the orb when something needs you.")
        .font(.system(size: 13)).foregroundStyle(Vahti.dim).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
      if let next {
        Label("Next: \(next.text), \(next.allDay == true ? dayLabel(next.day) : (dayLabel(next.day) == "Today" ? timeLabel(next.ts) : "\(dayLabel(next.day)) \(timeLabel(next.ts))"))", systemImage: "calendar")
          .font(.system(size: 12)).foregroundStyle(Vahti.faint).lineLimit(1)
          .padding(.horizontal, 11).padding(.vertical, 5)
          .overlay(Capsule().strokeBorder(Color.white.opacity(0.12), lineWidth: 1))
          .padding(.top, 4)
      }
    }
    .frame(maxWidth: .infinity)
    .padding(.horizontal, 24).padding(.top, 30).padding(.bottom, 16)
  }
}

// Something Vahti ticked off: struck through, with how it knows, and a way to put it back.
struct DoneRow: View {
  let card: Card
  let undo: () -> Void
  let open: () -> Void
  @State private var hover = false
  // Folded into another card rather than done.
  private var merged: Bool { card.reason?.hasPrefix("Merged into") == true }

  var body: some View {
    HStack(alignment: .center, spacing: 10) {
      Image(systemName: merged ? "arrow.triangle.merge" : "checkmark.circle.fill").font(.system(size: 15))
        .foregroundStyle(merged ? Color.secondary : Color(red: 0.45, green: 0.95, blue: 0.62).opacity(0.8))
      VStack(alignment: .leading, spacing: 2) {
        Text(doneLine(card)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        Text(card.headline).font(.callout).strikethrough().foregroundStyle(.secondary).lineLimit(1)
      }
      Spacer(minLength: 4)
      Button(action: undo) { Image(systemName: "arrow.uturn.backward").font(.caption) }
        .buttonStyle(.borderless).foregroundStyle(.secondary).help("Not done, put it back").focusable(false)
        .opacity(hover ? 1 : 0.5)
    }
    .padding(.horizontal, 8).padding(.vertical, 6)
    .background(RoundedRectangle(cornerRadius: 10).fill(hover ? Glass.hover : .clear))
    .contentShape(Rectangle())
    .onHover { hover = $0 }
    .onTapGesture(perform: open)
  }
}

// Rotate the symbol about its own circle, not its asymmetric image bounds.
// Use a continuous effect that stops cleanly when refresh ends.
struct RefreshIcon: View {
  let spinning: Bool

  var body: some View {
    if #available(macOS 15, *) {
      Image(systemName: "arrow.clockwise").symbolEffect(.rotate.wholeSymbol, options: .repeat(.continuous), isActive: spinning)
    } else if spinning {
      ProgressView().controlSize(.small)
    } else {
      Image(systemName: "arrow.clockwise")
    }
  }
}

// One waiting thing on the home screen: what it is, who's waiting, a quick check-off, and a tap to open it.
struct HomeRow: View {
  let icon: String
  var brand: String? = nil
  let kicker: String
  let title: String
  var done: (() -> Void)?
  var doneHelp = "Mark done"
  var evidence: String? = nil
  // Hide, shown on hover in place of the chevron: for a line Vahti got wrong or that isn't worth showing.
  var hide: (() -> Void)? = nil
  let open: () -> Void
  @State private var hover = false

  var body: some View {
    HStack(alignment: .center, spacing: 10) {
      if let done {
        Button(action: done) {
          Image(systemName: hover ? "checkmark.circle" : "circle").font(.system(size: 15))
        }
          .buttonStyle(.borderless).foregroundStyle(.secondary).help(doneHelp).focusable(false)
      } else {
        Image(systemName: icon).foregroundStyle(.secondary).frame(width: 18)
      }
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 4) {
          // Where it came from, as the app's mark (Brand), before "You promised in …".
          if let mark = Brand.image(brand) { BrandMark(image: mark, height: 10) }
          Text(kicker).lineLimit(1)
        }
        .font(.caption).foregroundStyle(.secondary)
        Text(title).font(.callout).lineLimit(2).foregroundStyle(.primary)
        if let evidence { Text(evidence).font(.caption).foregroundStyle(.secondary).lineLimit(3) }
      }
      Spacer(minLength: 4)
      if let hide, hover {
        Button(action: hide) { Image(systemName: "eye.slash").font(.caption) }
          .buttonStyle(.borderless).foregroundStyle(.secondary).help("Hide this").focusable(false)
      } else {
        Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
      }
    }
    .padding(.horizontal, 8).padding(.vertical, 8)
    .background(RoundedRectangle(cornerRadius: 10).fill(hover ? Glass.hover : .clear))
    .contentShape(Rectangle())
    .onHover { hover = $0 }
    .onTapGesture(perform: open)
  }
}

// A calendar event or timed reminder opens with its time, place, context and related messages,
// plus a link to Calendar or Reminders and an item-specific chat.
// Changelog entries are newest first; the full history is also on the product website.
struct NotesPage: View {
  let back: () -> Void

  private func day(_ iso: String) -> String {
    let f = DateFormatter()
    f.dateFormat = "yyyy-MM-dd"
    guard let d = f.date(from: iso) else { return iso }
    f.dateFormat = "MMM d"
    return f.string(from: d)
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Button(action: back) { Label("Back", systemImage: "chevron.left") }.buttonStyle(.borderless).focusable(false)
        Spacer()
        Button("All changes") { if let url = URL(string: "https://github.com/ollisulopuisto/vahti/releases") { LinkPolicy.open(url) } }
          .buttonStyle(.borderless).focusable(false)
      }
      .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 8)

      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Text("What's new").font(.title3.weight(.medium))
          ForEach(Changelog.all.prefix(6)) { r in
            VStack(alignment: .leading, spacing: 6) {
              Text("Vahti \(r.version), \(day(r.date))").font(.caption).foregroundStyle(.secondary)
              Text(r.title).font(.callout.weight(.medium)).fixedSize(horizontal: false, vertical: true)
              ForEach(r.notes, id: \.self) { note in
                Text(note).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
              }
            }
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.bottom, 16)
      }
    }
  }
}

struct EventPage: View {
  @Environment(Store.self) var store
  let id: String
  @Binding var agent: String
  let back: () -> Void
  @State private var info: EventInfo?
  @State private var missing = false

  // Reminders with a time reach Calendar as "Scheduled Reminders"; they're reminders to the owner, not events.
  private var reminder: Bool { info?.calendar == "Scheduled Reminders" }

  private var when: String {
    guard let info else { return "" }
    return info.allDay ? dateLabel(info.ts) : "\(dateLabel(info.ts)), \(timeLabel(info.ts))"
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Button(action: back) { Label("Back", systemImage: "chevron.left") }.buttonStyle(.borderless).focusable(false)
        Spacer()
        if let info {
          Button("Hide") { store.hideEvent(info.id); back() }
            .buttonStyle(.borderless).focusable(false)
            .help(info.id.hasPrefix("plan:") ? "Vahti misread this from a chat: stop showing it" : "Stop showing this in Vahti. It stays in Calendar.")
          if !info.id.hasPrefix("plan:") {
            Button(reminder ? "Open in Reminders" : "Open in Calendar") {
              if reminder, let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.reminders") {
                NSWorkspace.shared.openApplication(at: app, configuration: .init())
              } else if let url = URL(string: "calshow:\(Double(info.ts) - Date.timeIntervalBetween1970AndReferenceDate)") {
                LinkPolicy.open(url)
              }
            }
            .buttonStyle(.borderless).focusable(false)
          }
        }
      }
      .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 8)

      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          if let info {
            Text("\(reminder ? "Reminder" : info.calendar) · \(when)").font(.caption).foregroundStyle(.secondary)
            Text(info.label ?? info.title).font(.title3.weight(.medium)).fixedSize(horizontal: false, vertical: true)
            if info.label != nil, info.label != info.title {
              Text("“\(info.title)”").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            if let place = info.place { Label(place, systemImage: "mappin.and.ellipse").font(.callout).foregroundStyle(.secondary) }
            if let context = info.context, !context.isEmpty {
              Label(context, systemImage: "text.bubble").font(.callout).fixedSize(horizontal: false, vertical: true)
            }
            if !info.related.isEmpty {
              Text("From your chats").font(.caption.weight(.medium)).foregroundStyle(.secondary).padding(.top, 6)
              VStack(alignment: .leading, spacing: 10) {
                ForEach(info.related) { m in
                  VStack(alignment: .leading, spacing: 2) {
                    Text("\(m.who), \(sourceName(m.source)), \(dateLabel(m.ts))").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    Text(m.text).font(.callout).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                  }
                }
              }
              .padding(10)
              .frame(maxWidth: .infinity, alignment: .leading)
              .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Glass.hairline, lineWidth: 0.5))
            }
            Divider().padding(.vertical, 4)
            ChatThread(key: info.id, empty: "Ask anything about this: what to bring, who it's with, what was agreed.")
          } else if missing {
            Text("This isn't on the calendar any more.").font(.callout).foregroundStyle(.secondary).padding(.top, 30)
          } else {
            ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(.top, 40)
          }
        }
        .padding(.horizontal, 16).padding(.bottom, 8)
      }

      if let info {
        InputBar(placeholder: "Ask about this…", agent: $agent) { q in store.ask(q, agent: agent, key: info.id, item: info.id) }
          .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 12)
          .overlay(alignment: .top) { Rectangle().fill(Glass.hairline).frame(height: 0.5) }
      }
    }
    .task(id: id) {
      info = await store.event(id)
      missing = info == nil
    }
  }
}

// A page for one waiting thing: where it came from, the chat around it, what to do with it, and a chat about it.
struct ItemPage: View {
  @Environment(Store.self) var store
  let card: Card
  @Binding var agent: String
  let back: () -> Void
  // Once you're talking about it, what was said folds away so the conversation has the room; one tap brings it back.
  @State private var expandedContext: Set<String> = []
  @State private var infoRequest = 0
  @State private var decision = DetailActionState()
  @State private var exporting = false
  // Renaming it by hand: a double-click on the title, or the pencil beside it. Return keeps it, Escape doesn't.
  @State private var renaming = false
  @State private var newTitle = ""
  @FocusState private var titleFocused: Bool
  // Finished, whoever finished it: a card you marked done or not yours offered "Mark done" again.
  private var ticked: Bool { ["handled", "done", "dismissed"].contains(card.state ?? "") }
  // Show whether the owner or Vahti closed a card, and the supporting evidence when Vahti closed it.
  private var closedBy: String {
    if card.reason == "marked in the timeline" { return card.state == "dismissed" ? "You dismissed this card" : "You marked it done" }
    if card.reason == "ticked off in Reminders" { return "You ticked it off in Reminders" }
    if card.reason == "deleted in Reminders" { return "You deleted it in Reminders" }
    return howDone(card.reason).map { "Vahti saw it done: \($0)" } ?? "Done"
  }
  @State private var copied = false
  @State private var handed: String?
  @State private var handedWhy: String?
  @State private var openWhy: String?

  private var timeline: [ContextTimelineEntry] {
    let ctx = store.context.flatMap { $0.item.id == card.id ? $0 : nil }
    let original = ctx?.messages.map { m in
      "\(dateLabel(m.ts)) \(timeLabel(m.ts)) · \(m.from_me ? "You" : m.sender ?? "Unknown")\n\(m.text ?? "")"
    }.joined(separator: "\n\n")
    var entries = [ContextTimelineEntry(id: "original", title: "Original \(sourceName(card.source)) context",
      subtitle: card.thread ?? sourceName(card.source), timestamp: card.ts,
      text: original?.isEmpty == false ? original! : ctx?.item.text ?? card.text ?? "No original text is available.", url: card.chatURL)]
    for (index, activity) in (ctx?.since ?? []).enumerated() {
      let title: String
      switch activity.kind {
      case "browser": title = "Pull request page"
      case "git": title = "Commit"
      case "ai": title = "AI session"
      case "github": title = "GitHub update"
      case "vahti": title = "Conversation with Vahti"
      case "calls": title = "Connected call"
      default: title = "Later activity"
      }
      let detail = activity.line.range(of: "] ").map { String(activity.line[$0.upperBound...]) } ?? activity.line
      entries.append(ContextTimelineEntry(id: "activity-\(index)", title: title,
        subtitle: String(detail.prefix(120)), timestamp: activity.ts, text: activity.line, url: safeLink(activity.url)))
    }
    return entries
  }

  private var canOpenSource: Bool {
    card.canReply || (card.source == "ai" && store.handoffs[card.id]?.session?.opensIn != nil)
  }

  private func decide(_ status: String, opening: Bool = false) {
    guard !exporting else { return }
    Task {
      if opening {
        await decision.run(open: { await store.openSource(card) }, mark: { await store.markCard(card, status) }, finished: back)
      } else {
        await decision.run(mark: { await store.markCard(card, status) }, finished: back)
      }
    }
  }

  @ViewBuilder private var claims: some View {
    if card.maybe?.on == true { Button("Mine") { decide("mine") }.buttonStyle(.borderless) }
    if card.card == "appointment" { AppointmentCalendarButton(card: card) }
  }

  @ViewBuilder private var sends: some View {
    if card.source != "todoist" && card.source != "opentodo" {
      SendButtons(card: card, finished: back, prominent: false, onSendingChanged: { exporting = $0 })
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Button(action: back) { Label("Waiting", systemImage: "chevron.left") }.buttonStyle(.borderless).focusable(false)
        Spacer()
        if ticked {
          Button("Put back") { decide("open") }.buttonStyle(.borderless).disabled(decision.busy)
        }
      }.padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 8)

      // Title and source stay visible while the expandable timeline and conversation scroll.
      VStack(alignment: .leading, spacing: 10) {
        Text(card.kicker).font(.caption).foregroundStyle(.secondary)
        if renaming {
          TextField("Title", text: $newTitle)
            .textFieldStyle(.plain).font(.title3.weight(.medium)).focused($titleFocused)
            .onSubmit {
              let t = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
              if t.count > 1, t != card.headline { store.rename(card, to: t) }
              renaming = false
            }.onKeyPress(.escape) { renaming = false; return .handled }
        } else {
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(card.headline).font(.title3.weight(.medium)).lineLimit(4).help(card.headline).fixedSize(horizontal: false, vertical: true)
              .onTapGesture(count: 2) { newTitle = card.headline; renaming = true; titleFocused = true }
            Button { newTitle = card.headline; renaming = true; titleFocused = true } label: { Image(systemName: "pencil") }
              .buttonStyle(.borderless).foregroundStyle(.tertiary).help("Rename")
          }
        }
        if let hint = card.hint, !ticked { Label("Maybe done by: \(hint)", systemImage: "arrow.triangle.branch").font(.caption).foregroundStyle(.teal) }
        if ticked {
          if let url = safeLink(card.evidence_url) { Link(closedBy, destination: url).font(.caption) }
          else { Text(closedBy).font(.caption).foregroundStyle(.secondary) }
        }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.bottom, 16)

      ScrollViewReader { scroll in
        ScrollView {
          VStack(alignment: .leading, spacing: 18) {
            if card.needsConfirmation {
              VStack(alignment: .leading, spacing: 6) {
                Text(card.suggestionLabel).font(.caption.weight(.medium)).foregroundStyle(.secondary)
                if let reason = card.reason {
                  if let url = safeLink(card.evidence_url) {
                    Link(howDone(reason) ?? reason, destination: url).font(.caption)
                  } else {
                    Text(howDone(reason) ?? reason).font(.caption).textSelection(.enabled)
                  }
                }
                HStack {
                  Button(card.confirmAnswer) { decide(card.confirmStatus) }
                  Button(card.looksUnneeded ? "Keep" : "Not done") { decide("open") }
                }.buttonStyle(.borderless).disabled(decision.busy || exporting)
              }
            }
            ContextTimeline(entries: timeline, expanded: $expandedContext, openOriginal: canOpenSource ? {
              guard !exporting else { return }
              Task { await decision.inspect { await store.openSource(card) } }
            } : nil).disabled(decision.busy || exporting).id("context")
            if store.contextLoading { ProgressView("Loading context…").font(.caption) }
            else if store.context?.item.id != card.id {
              Button("Could not load more context. Retry") { store.select(card) }.font(.caption)
            }
            Divider()
            ChatThread(key: card.id, empty: "Ask about this task or open a context source above.")
          }.padding(.horizontal, 16).padding(.vertical, 8)
        }
        .onChange(of: infoRequest) { withAnimation { scroll.scrollTo("context", anchor: .top) } }
        .onChange(of: store.chats[card.id]?.count ?? 0) { withAnimation { scroll.scrollTo("end", anchor: .bottom) } }
        .onChange(of: store.asking.contains(card.id)) { withAnimation { scroll.scrollTo("end", anchor: .bottom) } }
        .onChange(of: store.partial[card.id]?.count ?? 0) { scroll.scrollTo("end", anchor: .bottom) }
      }

      // Fixed footer, outside the scroll view, above Ask.
      VStack(spacing: 10) {
        if let error = decision.error {
          Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        if !ticked {
          HStack {
            Button("Drop this") { decide("dismissed") }.help("Hide only this card, without learning who owns it.")
            Spacer()
            handOff
          }.buttonStyle(.borderless).font(.caption).foregroundStyle(.secondary).disabled(decision.busy || exporting)
          DetailIntentButtons(busy: decision.busy || exporting, canOpen: canOpenSource,
            didIt: { decide("done") }, tomorrow: { decide("snoozed") },
            openAndDone: { decide("done", opening: true) }, moreInfo: {
              expandedContext.insert("original")
              infoRequest += 1
            })
          // Preserve #62's existing export/claim/calendar paths without making them triage decisions.
          if (card.source != "todoist" && card.source != "opentodo") || card.maybe?.on == true || card.card == "appointment" {
            // On two lines when an appointment can also go to both to-do apps, so no label is cut.
            ViewThatFits(in: .horizontal) {
              HStack(spacing: 12) { claims; Spacer(minLength: 0); sends }
              VStack(spacing: 8) {
                HStack(spacing: 12) { claims; Spacer(minLength: 0) }
                HStack(spacing: 12) { Spacer(minLength: 0); sends }
              }
            }.controlSize(.small).disabled(decision.busy)
          }
        }
      }.padding(.horizontal, 12).padding(.top, 10)
        .overlay(alignment: .top) { Rectangle().fill(Glass.hairline).frame(height: 0.5) }

      InputBar(placeholder: "Ask about this…", agent: $agent, focusRequest: infoRequest) { q in
        store.ask(q, agent: agent, key: card.id, item: card.id)
      }.padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 12)
    }
    .onAppear { store.select(card) }
    .task { await store.loadChat(card.id) }
    .task { await store.loadHandoff(card.id) }
  }

  // One button: a new Claude session working on it; the arrow for Codex, or a note for a session that's already running.
  private var handOff: some View {
    let h = store.handoffs[card.id]
    return Menu {
      Button("Start a Claude session") { store.startSession(card.id, agent: "claude") }
      Button("Start a Codex session") { store.startSession(card.id, agent: "codex") }
      Divider()
      // The note works in any agent's chat; paste it wherever you want the work done.
      Button("Copy a note for any agent") { if let h { store.copy(h.short); copied = true } }.disabled(h == nil)
      Button("Copy the full brief") { Task { if await store.copyFullBrief(card.id) { copied = true } } }
      // Only what Vahti does in a running session itself needs to know which one.
      if let h, let s = h.session {
        Divider()
        if s.codex || s.provider == "chatgpt", s.opensIn == "app" {
          Button("Open “\(s.title)” in \(s.product) and copy note") {
            store.copy(h.short)
            copied = true
            store.openSession(card.id, s) { why in handedWhy = why }
          }
        }
        Button("Branch “\(s.title)” in Terminal") { store.startSession(card.id, agent: "claude", branch: true) }
      } else if h == nil {
        Divider()
        Text("Finding the session it belongs to…")
      }
      Divider()
      Button("Show in Vahti") { viewer.show("/"); store.select(card) }
    } label: {
      Label(handed ?? (copied ? "Copied, paste with ⌘V" : "Let AI deal with it…"), systemImage: handed != nil || copied ? "checkmark" : "arrow.up.forward")
    } primaryAction: {
      store.startSession(card.id, agent: "claude")
    }
    .fixedSize()
    .help(handedWhy ?? h?.session.map { "Starts a new Claude session with everything Vahti knows. Probably belongs to “\($0.title)”." } ?? "Starts a new Claude session with everything Vahti knows about this.")
    .onChange(of: copied) { if copied { Task { try? await Task.sleep(for: .seconds(4)); copied = false } } }
    .onChange(of: handed) { if handed != nil { Task { try? await Task.sleep(for: .seconds(7)); handed = nil; handedWhy = nil } } }
  }
}

struct ChatPage: View {
  @Environment(Store.self) var store
  let key: String
  @Binding var agent: String
  let back: () -> Void
  let new: () -> Void

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Button(action: back) { Label("Waiting", systemImage: "chevron.left") }.buttonStyle(.borderless).focusable(false)
        Spacer()
        Text("Chat").font(.headline)
        Spacer()
        Button(action: new) { Image(systemName: "square.and.pencil") }.buttonStyle(.borderless).focusable(false).help("New chat")
      }
      .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 8)
      ScrollViewReader { scroll in
        ScrollView {
          ChatThread(key: key, empty: "Ask about your day, a person, a promise, a chat. Claude and Codex search your vault; Vahti answers from today's brief, and about an item from everything the vault shows about it.")
            .padding(.horizontal, 16)
        }
        .onChange(of: store.chats[key]?.count ?? 0) { withAnimation { scroll.scrollTo("end", anchor: .bottom) } }
        .onChange(of: store.asking.contains(key)) { withAnimation { scroll.scrollTo("end", anchor: .bottom) } }
        .onChange(of: store.partial[key]?.count ?? 0) { scroll.scrollTo("end", anchor: .bottom) }
      }
      InputBar(placeholder: "Ask Vahti…", agent: $agent) { q in store.ask(q, agent: agent, key: key) }.padding(12)
    }
    .task(id: key) { await store.loadChat(key) }
  }
}

// MARK: Chat

// A conversation: your questions on the right, Vahti's answers on the left beside the orb, and dots while it thinks.
struct ChatThread: View {
  @Environment(Store.self) var store
  let key: String
  let empty: String

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      let turns = store.chats[key] ?? []
      if turns.isEmpty && !store.asking.contains(key) {
        Text(empty).font(.callout).foregroundStyle(.secondary)
      }
      ForEach(turns) { turn in
        VStack(alignment: .leading, spacing: 8) {
          mine(turn.q)
          HStack(alignment: .top, spacing: 8) {
            VahtiMark().frame(width: 22, height: 22).padding(.top, 2)
            VStack(alignment: .leading, spacing: 4) {
              Text(markdown(turn.a))
                .font(.callout)
                .textSelection(.enabled)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
              ActionButtons(actions: turn.actions).padding(.top, 2)
              HStack(spacing: 8) {
                Text(turn.from).font(.caption2).foregroundStyle(.tertiary)
                Button { store.say(turn.a) } label: { Image(systemName: "speaker.wave.2").font(.caption2) }.buttonStyle(.borderless).help("Say it")
              }
              .padding(.leading, 4)
              if let note = turn.note {
                Label("Vahti will remember: \(note)", systemImage: "person.text.rectangle").font(.caption2).foregroundStyle(.teal).padding(.leading, 4)
                  .help("Saved to Who you are on the Setup page, where you can change it")
              }
            }
            Spacer(minLength: 30)
          }
        }
      }
      if store.asking.contains(key) {
        if let q = store.pending[key] { mine(q) }
        // The answer grows in place as it's written; until the first words, dots and what it's doing.
        if let text = store.partial[key], !text.isEmpty {
          HStack(alignment: .top, spacing: 8) {
            VahtiMark().frame(width: 22, height: 22).padding(.top, 2)
            Text(markdown(text))
              .font(.callout)
              .padding(.horizontal, 12).padding(.vertical, 8)
              .background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
            Spacer(minLength: 30)
          }
        } else {
          HStack(alignment: .center, spacing: 8) {
            VahtiMark().frame(width: 22, height: 22)
            TypingDots()
              .padding(.horizontal, 12).padding(.vertical, 10)
              .background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
            if let step = store.step[key] { WorkingLine(step: step) }
          }
          .animation(.easeOut(duration: 0.25), value: store.step[key])
        }
      }
      Color.clear.frame(height: 1).id("end")
    }
  }
}


extension ChatThread {
  // Your side of the conversation.
  func mine(_ q: String) -> some View {
    HStack {
      Spacer(minLength: 50)
      Text(q)
        .font(.callout)
        .foregroundStyle(.white)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(LinearGradient(colors: [Color(red: 0.36, green: 0.48, blue: 0.95), Color(red: 0.50, green: 0.40, blue: 0.92)], startPoint: .topLeading, endPoint: .bottomTrailing),
                    in: RoundedRectangle(cornerRadius: 10))
    }
  }
}

struct TypingDots: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    // With Reduce motion the dots hold still at a steady middle opacity.
    if reduceMotion {
      HStack(spacing: 4) { ForEach(0..<3) { _ in Circle().frame(width: 6, height: 6).opacity(0.6) } }.foregroundStyle(.secondary)
    } else {
      dots
    }
  }

  private var dots: some View {
    SwiftUI.TimelineView(.animation(minimumInterval: 1.0 / 30)) { ctx in
      let t = ctx.date.timeIntervalSinceReferenceDate
      HStack(spacing: 4) {
        ForEach(0..<3) { i in
          Circle().frame(width: 6, height: 6)
            .opacity(0.3 + 0.7 * max(0, sin(t * 5 - Double(i) * 0.7)))
        }
      }
      .foregroundStyle(.secondary)
    }
  }
}

// The box you type into: who answers, the question, and a send button.
struct InputBar: View {
  let placeholder: String
  @Binding var agent: String
  var focusRequest: Int = 0
  let send: (String) -> Void
  @State private var text = ""
  @FocusState private var focused: Bool

  var body: some View {
    HStack(spacing: 8) {
      Menu {
        Button("Claude") { agent = "claude" }
        Button("Codex unavailable: access cannot be limited to Vahti") {}.disabled(true)
        Button("Vahti, on this Mac") { agent = "vahti" }
      } label: {
        Text(["claude": "Claude", "codex": "Codex"][agent] ?? "Vahti").font(.caption.weight(.medium))
      }
      .onAppear { if agent == "codex" { agent = "claude" } }
      .menuStyle(.borderlessButton)
      .fixedSize()
      .focusable(false)
      TextField(placeholder, text: $text)
        .textFieldStyle(.plain)
        .focused($focused)
        .onSubmit(submit)
        .onChange(of: focusRequest) { focused = true }
      Button(action: submit) {
        Image(systemName: "arrow.up.circle.fill").font(.system(size: 20))
          .foregroundStyle(text.trimmingCharacters(in: .whitespaces).isEmpty ? Color.secondary : Color.accentColor)
      }
      .buttonStyle(.borderless)
      .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
      .focusable(false)
    }
    .padding(.leading, 12).padding(.trailing, 6).padding(.vertical, 6)
    .background(Color.white.opacity(0.05), in: Capsule())
    .overlay(Capsule().strokeBorder(focused ? Glass.rim : Glass.hairline, lineWidth: 0.5))
    // Ready to type on every page you open; asked for once the page has slid in, or the request is lost mid-slide.
    .task {
      try? await Task.sleep(for: .milliseconds(260))
      focused = true
    }
  }

  private func submit() {
    let q = text.trimmingCharacters(in: .whitespaces)
    guard !q.isEmpty else { return }
    text = ""
    send(q)
  }
}

// A compact chat bubble for an item's context.
struct MiniBubble: View {
  let message: Context.Message

  var body: some View {
    HStack {
      if message.from_me { Spacer(minLength: 30) }
      VStack(alignment: message.from_me ? .trailing : .leading, spacing: 1) {
        if !message.from_me { Text(message.sender ?? "").font(.caption2.weight(.medium)).foregroundStyle(.secondary) }
        Text(markdown(message.text ?? ""))
          .font(.caption)
          .padding(.horizontal, 8).padding(.vertical, 4)
          .background(RoundedRectangle(cornerRadius: 9).fill(message.from_me ? Color.accentColor.opacity(0.22) : Color.secondary.opacity(0.14)))
          .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(message.picked ? Color.orange : .clear, lineWidth: 1.2))
      }
      if !message.from_me { Spacer(minLength: 30) }
    }
  }
}
