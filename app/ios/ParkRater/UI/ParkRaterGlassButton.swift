import SwiftUI
import UIKit

enum ParkRaterGlassButtonVariant: String {
  case primary
  case secondary
  case destructive
}

final class ParkRaterGlassButtonModel: ObservableObject {
  @Published var title = ""
  @Published var systemImage = ""
  @Published var variant: ParkRaterGlassButtonVariant = .secondary
  @Published var enabled = true
  @Published var compact = false
  @Published var accessibilityLabel = ""
  var onPress: (() -> Void)?
}

/// Applique le style Liquid Glass natif sur iOS 26, et les styles bordés
/// système sur les versions antérieures.
struct ParkRaterGlassButtonStyleModifier: ViewModifier {
  let variant: ParkRaterGlassButtonVariant

  @ViewBuilder
  func body(content: Content) -> some View {
    if #available(iOS 26.0, *) {
      switch variant {
      case .primary:
        content.buttonStyle(.glassProminent).tint(ParkRaterGlassPalette.accent)
      case .destructive:
        content.buttonStyle(.glassProminent).tint(.red)
      case .secondary:
        content.buttonStyle(.glass)
      }
    } else {
      switch variant {
      case .primary:
        content.buttonStyle(.borderedProminent).tint(ParkRaterGlassPalette.accent)
      case .destructive:
        content.buttonStyle(.borderedProminent).tint(.red)
      case .secondary:
        content.buttonStyle(.bordered).tint(ParkRaterGlassPalette.accent)
      }
    }
  }
}

struct ParkRaterGlassButtonContent: View {
  @ObservedObject var model: ParkRaterGlassButtonModel

  var body: some View {
    Button(role: model.variant == .destructive ? ButtonRole.destructive : nil) {
      model.onPress?()
    } label: {
      label.frame(maxWidth: .infinity)
    }
    .disabled(!model.enabled)
    .modifier(ParkRaterGlassButtonStyleModifier(variant: model.variant))
    .buttonBorderShape(.capsule)
    .controlSize(model.compact ? .regular : .large)
    .accessibilityLabel(Text(model.accessibilityLabel.isEmpty ? model.title : model.accessibilityLabel))
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  @ViewBuilder
  private var label: some View {
    if model.systemImage.isEmpty {
      Text(model.title)
        .font(.body.weight(.semibold))
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    } else {
      Label(model.title, systemImage: model.systemImage)
        .font(.body.weight(.semibold))
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }
  }
}

@objc(ParkRaterGlassButton)
final class ParkRaterGlassButton: ParkRaterSwiftUIHostView {
  private let model = ParkRaterGlassButtonModel()

  @objc dynamic var title = "" { didSet { model.title = title } }
  @objc dynamic var systemImage = "" { didSet { model.systemImage = systemImage } }
  @objc dynamic var variant = "secondary" {
    didSet { model.variant = ParkRaterGlassButtonVariant(rawValue: variant) ?? .secondary }
  }
  @objc dynamic var enabled = true { didSet { model.enabled = enabled } }
  @objc dynamic var compact = false { didSet { model.compact = compact } }
  @objc dynamic var label = "" { didSet { model.accessibilityLabel = label } }
  @objc dynamic var onButtonPress: RCTBubblingEventBlock?

  override init(frame: CGRect) {
    super.init(frame: frame)
    configureView()
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    configureView()
  }

  private func configureView() {
    model.onPress = { [weak self] in
      self?.onButtonPress?([:])
    }
    installRootView(ParkRaterGlassButtonContent(model: model))
  }
}
