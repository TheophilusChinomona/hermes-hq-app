import UIKit

// [grocery] Change Items on a grocery cart: every item with its quantity, by group. Update Cart hands the changes back
// to the chat, which sends them (ChatViewController+Shopping.swift). No price is worked out here: the store's new
// total comes back on a new card.

final class CartQuantitiesSheet: UIViewController, UITableViewDataSource, UITableViewDelegate {
    private let order: ShoppingCards.Order
    private let groups: [ShoppingCards.GroceryGroup]
    private let onUpdate: ([Int: Int]) -> Void
    private let table = UITableView(frame: .zero, style: .insetGrouped)
    /// Item index → its new quantity; only those that differ.
    private(set) var changes: [Int: Int] = [:]
    private lazy var update = UIBarButtonItem(title: hqText("Update Cart"), primaryAction: UIAction(title: hqText("Update Cart")) { [weak self] _ in self?.send() })

    init(order: ShoppingCards.Order, onUpdate: @escaping ([Int: Int]) -> Void) {
        self.order = order
        groups = ShoppingCards.groceryGroups(order)
        self.onUpdate = onUpdate
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    static func present(_ order: ShoppingCards.Order, from host: UIViewController, onUpdate: @escaping ([Int: Int]) -> Void) {
        let page = CartQuantitiesSheet(order: order, onUpdate: onUpdate)
        host.present(ChatSheet.wrap(page, title: hqText("Change Items"), detents: [.large()]), animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = HQPalette.sheetPage
        table.backgroundColor = .clear
        table.dataSource = self
        table.delegate = self
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 60
        table.allowsSelection = false
        table.register(CartQuantityCell.self, forCellReuseIdentifier: "item")
        table.accessibilityIdentifier = "cart.items"
        table.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(table)
        NSLayoutConstraint.activate([
            table.topAnchor.constraint(equalTo: view.topAnchor),
            table.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            table.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            table.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        update.style = .done
        update.isEnabled = false
        // The bar's own ink reads cyan on the fill, and full strength while it is off in dark mode.
        update.tintColor = ChatPalette.tintFill
        for state in [UIControl.State.normal, .highlighted] { update.setTitleTextAttributes([.foregroundColor: ChatPalette.onTintFill], for: state) }
        update.setTitleTextAttributes([.foregroundColor: ChatPalette.label3], for: .disabled)
        update.accessibilityIdentifier = "cart.update"
        navigationItem.rightBarButtonItem = update
    }

    #if DEBUG
    /// Screenshots: `-HQDemoGroceryChanged` with two quantities changed.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard ChatDemo.flag("-HQDemoGroceryChanged"), changes.isEmpty else { return }
        set(0, to: 2)
        set(2, to: 0)
        table.reloadData()
    }
    #endif

    /// The new quantity of an item. Removing the last item left is a cancellation, which the card has a button for.
    func set(_ index: Int, to next: Int) {
        guard order.items.indices.contains(index) else { return }
        let was = changes[index]
        changes[index] = next == order.items[index].qty ? nil : next
        if order.items.indices.allSatisfy({ quantity($0) == 0 }) { changes[index] = was }
        update.isEnabled = !changes.isEmpty
        // A stray swipe doesn't drop changes; the close button does.
        (navigationController ?? self).isModalInPresentation = !changes.isEmpty
    }

    func quantity(_ index: Int) -> Int { changes[index] ?? order.items[index].qty }

    private func send() {
        guard !changes.isEmpty else { return }
        update.isEnabled = false
        let changes = changes
        dismiss(animated: true) { [onUpdate] in onUpdate(changes) }
    }

    // MARK: Table

    func numberOfSections(in tableView: UITableView) -> Int { groups.count }
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { groups[section].items.count }
    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        groups[section].name.isEmpty ? nil : groups[section].name
    }
    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        section == groups.count - 1 ? hqText("Your Bot will get a new total from the store.") : nil
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "item", for: indexPath) as! CartQuantityCell
        let index = groups[indexPath.section].items[indexPath.row]
        cell.show(order.items[index], quantity: quantity(index), index: index)
        cell.onChange = { [weak self, weak cell] next in
            guard let self else { return }
            set(index, to: next)
            cell?.show(order.items[index], quantity: quantity(index), index: index)
            // The "Was 2" line can add or remove a line of text.
            table.performBatchUpdates(nil)
        }
        return cell
    }
}

final class CartQuantityCell: UITableViewCell {
    var onChange: ((Int) -> Void)?
    private let title = UILabel(), detail = UILabel(), count = UILabel(), stepper = UIStepper()
    private let row = UIStackView()

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        title.font = HQFont.style(.body)
        title.textColor = ChatPalette.label
        detail.font = HQFont.style(.footnote)
        detail.textColor = ChatPalette.label2
        for label in [title, detail] { label.numberOfLines = 0 }
        count.font = HQFont.style(.body, weight: .semibold)
        count.textColor = ChatPalette.label
        count.textAlignment = .right
        count.isAccessibilityElement = false
        count.setContentCompressionResistancePriority(.required, for: .horizontal)
        count.widthAnchor.constraint(greaterThanOrEqualToConstant: dp(24)).isActive = true
        stepper.setContentHuggingPriority(.required, for: .horizontal)
        stepper.setContentCompressionResistancePriority(.required, for: .horizontal)
        stepper.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            onChange?(Int(stepper.value))
        }, for: .valueChanged)
        let words = UIStackView(arrangedSubviews: [title, detail])
        words.axis = .vertical
        words.spacing = dp(2)
        let amount = UIStackView(arrangedSubviews: [count, stepper])
        amount.spacing = dp(10)
        amount.alignment = .center
        row.addArrangedSubview(words)
        row.addArrangedSubview(amount)
        row.spacing = dp(12)
        row.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(row)
        let guide = contentView.layoutMarginsGuide
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: guide.topAnchor), row.bottomAnchor.constraint(equalTo: guide.bottomAnchor),
            row.leadingAnchor.constraint(equalTo: guide.leadingAnchor), row.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
            row.heightAnchor.constraint(greaterThanOrEqualToConstant: dp(36)),
        ])
        arrange()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (cell: CartQuantityCell, _) in cell.arrange() }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    /// At accessibility text sizes the stepper sits under the words.
    private func arrange() {
        let large = traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        row.axis = large ? .vertical : .horizontal
        row.alignment = large ? .leading : .center
    }

    func show(_ item: ShoppingCards.Item, quantity: Int, index: Int) {
        title.text = item.title
        title.textColor = quantity == 0 ? ChatPalette.label2 : ChatPalette.label
        let changed = quantity == item.qty ? "" : quantity == 0 ? hqText("Will be removed") : String(format: hqText("Was %@"), String(item.qty))
        detail.text = [item.detail, item.backup.isEmpty ? "" : String(format: hqText("Backup: %@"), item.backup), changed]
            .filter { !$0.isEmpty }.joined(separator: "\n")
        detail.isHidden = detail.text?.isEmpty != false
        count.text = String(quantity)
        stepper.minimumValue = 0
        stepper.maximumValue = Double(max(ShoppingCards.maxQuantity, item.qty))
        stepper.value = Double(quantity)
        stepper.accessibilityLabel = item.title
        stepper.accessibilityValue = String(quantity)
        stepper.accessibilityIdentifier = "cart.quantity.\(index)"
    }
}
