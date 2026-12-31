// Package domain contains the pure business entities, errors and repository
// contracts for Meridien ERP. It has no dependency on database drivers,
// transport frameworks or the desktop shell.
package domain

import "time"

// Product is the shared catalog item. Every sellable unit is a ProductVariant
// with its own SKU, price and stock. Simple products have no options and one
// default variant. Prices are stored in integer minor units (cents).
type Product struct {
	ID          string
	Name        string
	Description string
	IsActive    bool
	Options     []ProductOption
	Variants    []ProductVariant
	StockQty    int // derived total across active, non-archived variants
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// ProductOption is an ordered variation axis such as Color or Size.
type ProductOption struct {
	Key    string
	Name   string
	Values []string
}

// ProductVariant is a sellable combination of option values.
type ProductVariant struct {
	ID         string
	ProductID  string
	Label      string            // derived, e.g. "Red / M"; empty for simple products
	Options    map[string]string // option key -> selected value; empty for simple products
	SKU        string
	PriceCents int64
	StockQty   int
	IsActive   bool
	SortOrder  int
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// OrderStatus is the lifecycle state of an order.
type OrderStatus string

const (
	OrderStatusPending    OrderStatus = "pending"
	OrderStatusProcessing OrderStatus = "processing"
	OrderStatusShipped    OrderStatus = "shipped"
	OrderStatusDelivered  OrderStatus = "delivered"
	OrderStatusCompleted  OrderStatus = "completed"
	OrderStatusCancelled  OrderStatus = "cancelled"
	OrderStatusReturned   OrderStatus = "returned"
)

// Payment methods and statuses tracked on an order. Empty values represent
// legacy orders created before payment tracking or intentionally unknown
// payment details.
const (
	PaymentMethodCOD      = "cod"
	PaymentMethodCash     = "cash"
	PaymentMethodInstapay = "instapay"
	PaymentMethodWallet   = "wallet"
	PaymentMethodCard     = "card"
)

const (
	PaymentStatusUnpaid       = "unpaid"
	PaymentStatusPaid         = "paid"
	PaymentStatusCODCollected = "cod_collected"
	PaymentStatusSettled      = "settled"
	PaymentStatusRefunded     = "refunded"
)

// ValidPaymentMethod reports whether method is one of the supported customer
// payment methods.
func ValidPaymentMethod(method string) bool {
	switch method {
	case PaymentMethodCOD, PaymentMethodCash, PaymentMethodInstapay,
		PaymentMethodWallet, PaymentMethodCard:
		return true
	default:
		return false
	}
}

// ValidPaymentStatus reports whether status is one of the supported order
// payment states.
func ValidPaymentStatus(status string) bool {
	switch status {
	case PaymentStatusUnpaid, PaymentStatusPaid, PaymentStatusCODCollected,
		PaymentStatusSettled, PaymentStatusRefunded:
		return true
	default:
		return false
	}
}

// Order is a customer order with its line items snapshotted at checkout.
// DeliveryAddress is an immutable snapshot captured when the address is chosen.
type Order struct {
	ID                   string
	CustomerID           string
	CustomerName         string
	CustomerPhone        string
	ItemCount            int
	TotalCents           int64
	DeliveryFeeCents     int64
	Status               OrderStatus
	PaymentMethod        string
	PaymentStatus        string
	PaymentUpdatedAt     time.Time
	Notes                string
	ShippingMethod       string
	ShippingProviderCode string
	ShippingProviderName string
	ShippingRegionID     string
	ShippingRegionName   string
	ShippingRegionNameAr string
	ShippingZoneID       string
	ShippingZoneName     string
	ShippingZoneNameAr   string
	ShippingAreaID       string
	ShippingAreaName     string
	ShippingAreaNameAr   string
	Items                []OrderItem
	DeliveryAddress      *OrderAddress
	Shipment             *OrderShipment
	CreatedAt            time.Time
	UpdatedAt            time.Time
}

// OrderAddressAttribute is one custom address field value frozen onto an order.
// Name is snapshotted alongside the value so later field renames or removals
// never rewrite historical orders.
type OrderAddressAttribute struct {
	FieldID string
	Name    string
	Value   string
}

// OrderAddress is the delivery address snapshot stored on an order.
type OrderAddress struct {
	Label      string
	Line1      string
	Line2      string
	Location   AddressLocation
	Attributes []OrderAddressAttribute
}

// OrderAddressRequest selects a saved customer address by ID, or supplies a
// one-off address for this order only. An empty AddressID means manual entry.
type OrderAddressRequest struct {
	AddressID  string
	Label      string
	Line1      string
	Line2      string
	Location   AddressLocation
	Attributes map[string]string
}

// OrderItemOption is one option name/value pair frozen onto an order item.
type OrderItemOption struct {
	Key   string
	Name  string
	Value string
}

// OrderItem is a single line in an order. SKU, product name, variant label,
// option values and unit price are snapshotted at placement time so historical
// orders never change when the product catalog is edited.
type OrderItem struct {
	ID             string
	OrderID        string
	ProductID      string
	VariantID      string
	SKU            string
	Name           string
	VariantLabel   string
	VariantOptions []OrderItemOption
	Quantity       int
	UnitPriceCents int64
}

// OrderItemUpdate replaces the full set of line items on a pending order.
// ItemID identifies an existing line (kept with its original price snapshot);
// an empty ItemID adds a new line resolved from the catalog by SKU.
type OrderItemUpdate struct {
	ItemID   string
	SKU      string
	Quantity int
}

// PlaceOrderCommand is the intent passed into the order placement use case.
// Callers submit only SKU and quantity; the catalog resolves all pricing.
type PlaceOrderCommand struct {
	CustomerID           string
	Notes                string
	PaymentMethod        string
	PaymentStatus        string
	Lines                []OrderLine
	DeliveryAddress      *OrderAddressRequest
	DeliveryFeeCents     int64
	ShippingMethod       string
	ShippingProviderCode string
	ShippingProviderName string
	ShippingRegionID     string
	ShippingRegionName   string
	ShippingRegionNameAr string
	ShippingZoneID       string
	ShippingZoneName     string
	ShippingZoneNameAr   string
	ShippingAreaID       string
	ShippingAreaName     string
	ShippingAreaNameAr   string
}

// OrderLine is a requested product and quantity.
type OrderLine struct {
	SKU      string
	Quantity int
}

// CustomerType distinguishes people from businesses for display and filtering.
type CustomerType string

const (
	CustomerTypeIndividual CustomerType = "individual"
	CustomerTypeBusiness   CustomerType = "business"
)

// AddressFieldType is the input kind for a user-defined address field.
type AddressFieldType string

const (
	AddressFieldText     AddressFieldType = "text"
	AddressFieldTextarea AddressFieldType = "textarea"
	AddressFieldNumber   AddressFieldType = "number"
	AddressFieldDropdown AddressFieldType = "dropdown"
	AddressFieldCheckbox AddressFieldType = "checkbox"
)

// AddressFieldDefinition describes a user-managed custom address attribute.
// Definitions are global (shared by every address) and ordered by SortOrder.
type AddressFieldDefinition struct {
	ID        string
	Name      string
	FieldType AddressFieldType
	Required  bool
	Enabled   bool
	SortOrder int
	Options   []string
	CreatedAt time.Time
	UpdatedAt time.Time
}

// AddressLocation is the built-in geographic part of an address. New
// addresses select these values from an installed country pack; names are
// snapshotted alongside the stable ids so historical addresses stay readable
// when packs change. Legacy pre-geography addresses may carry free-text names
// without ids.
type AddressLocation struct {
	CountryCode       string
	CountryName       string
	CountryNameAr     string
	GovernorateID     string
	GovernorateName   string
	GovernorateNameAr string
	CityID            string
	CityName          string
	CityNameAr        string
	AreaID            string
	AreaName          string
	AreaNameAr        string
	PostalCode        string
}

// CustomerAddress is one of a customer's delivery/billing addresses. Line1 is
// the required address line; Line2 doubles as the landmark/extra line.
// Attributes maps an AddressFieldDefinition ID to its stored value.
type CustomerAddress struct {
	ID         string
	CustomerID string
	Label      string
	Line1      string
	Line2      string
	Location   AddressLocation
	IsDefault  bool
	SortOrder  int
	Attributes map[string]string
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// Customer is a local customer record with zero or more addresses. OrderCount
// is derived from the orders table and is never persisted on the row itself.
type Customer struct {
	ID         string
	Type       CustomerType
	Name       string
	Phone      string
	Phone2     string
	Email      string
	Notes      string
	Addresses  []CustomerAddress
	OrderCount int
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// LowStockItem identifies one active variant at or below the threshold.
type LowStockItem struct {
	ProductID    string
	ProductName  string
	VariantID    string
	VariantLabel string
	SKU          string
	StockQty     int
}

// InventoryItem is one sellable variant with its current stock level and the
// catalog metadata needed by the inventory workspace.
type InventoryItem struct {
	VariantID     string
	ProductID     string
	ProductName   string
	VariantLabel  string
	SKU           string
	PriceCents    int64
	StockQty      int
	LedgerQty     int
	ProductActive bool
	VariantActive bool
	UpdatedAt     time.Time
}

// Reconciled reports whether the stock audit ledger sums to the live balance.
func (i InventoryItem) Reconciled() bool {
	return i.LedgerQty == i.StockQty
}

// StockMovementFilter narrows the inventory audit ledger.
type StockMovementFilter struct {
	VariantID string
	Query     string
	Source    string
	Limit     int
}

// Stock movement sources recorded in the audit log.
const (
	StockSourceOpening        = "opening"
	StockSourceOpeningBalance = "opening_balance"
	StockSourceProductEdit    = "product_edit"
	StockSourceManual         = "manual_adjust"
	StockSourceOrderSale      = "order_sale"
	StockSourceOrderCancel    = "order_cancel"
	StockSourceOrderReturn    = "order_return"
	StockSourceOrderEdit      = "order_edit"
)

// StockMovement is an immutable stock audit entry. Product/variant details are
// snapshotted so history survives renames, archival and variant removal.
type StockMovement struct {
	ID            string
	VariantID     string
	ProductID     string
	ProductName   string
	VariantLabel  string
	SKU           string
	PreviousStock int
	Delta         int
	NewStock      int
	Source        string
	Reason        string
	Note          string
	OrderID       string
	CreatedAt     time.Time
}

// Overview aggregates the headline metrics shown on the dashboard.
type Overview struct {
	GrossSalesCents   int64
	UnsettledCODCents int64
	CarrierCostCents  int64
	TotalOrders       int
	PendingOrders     int
	ProcessingOrders  int
	ShippedOrders     int
	DeliveredOrders   int
	CompletedOrders   int
	CancelledOrders   int
	ReturnedOrders    int
	TotalProducts     int
	TotalCustomers    int
	LowStockCount     int
	LowStockThreshold int
}

// RevenuePoint is a single bucket in the gross-sales time series.
type RevenuePoint struct {
	Date            string // YYYY-MM-DD (UTC)
	GrossSalesCents int64
	OrderCount      int
}

// Settings is the single local business profile configuration.
type Settings struct {
	BusinessName            string
	Currency                string
	LowStockThreshold       int
	BusinessPhone           string
	BusinessEmail           string
	BusinessAddress         string
	TaxRegistrationNumber   string
	DefaultDeliveryFeeCents int64
}
