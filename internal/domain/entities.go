// Package domain contains the pure business entities, errors and repository
// contracts for Meridien ERP. It has no dependency on database drivers,
// transport frameworks or the desktop shell.
package domain

import "time"

// Product is an item in the merchant's catalog. Prices are stored in integer
// minor units (cents) so monetary arithmetic never uses floating point.
type Product struct {
	ID          string
	SKU         string
	Name        string
	Description string
	PriceCents  int64
	StockQty    int
	IsActive    bool
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// OrderStatus is the lifecycle state of an order.
type OrderStatus string

const (
	OrderStatusPending   OrderStatus = "pending"
	OrderStatusCompleted OrderStatus = "completed"
	OrderStatusCancelled OrderStatus = "cancelled"
)

// Order is a customer order with its line items snapshotted at checkout.
// DeliveryAddress is an immutable snapshot captured when the address is chosen.
type Order struct {
	ID              string
	CustomerID      string
	CustomerName    string
	ItemCount       int
	TotalCents      int64
	Status          OrderStatus
	Notes           string
	Items           []OrderItem
	DeliveryAddress *OrderAddress
	CreatedAt       time.Time
	UpdatedAt       time.Time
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
	Attributes []OrderAddressAttribute
}

// OrderAddressRequest selects a saved customer address by ID, or supplies a
// one-off address for this order only. An empty AddressID means manual entry.
type OrderAddressRequest struct {
	AddressID  string
	Label      string
	Line1      string
	Line2      string
	Attributes map[string]string
}

// OrderItem is a single line in an order. SKU, name and unit price are
// snapshotted at placement time so historical orders never change when the
// product catalog is edited.
type OrderItem struct {
	ID             string
	OrderID        string
	ProductID      string
	SKU            string
	Name           string
	Quantity       int
	UnitPriceCents int64
}

// PlaceOrderCommand is the intent passed into the order placement use case.
// Callers submit only SKU and quantity; the catalog resolves all pricing.
type PlaceOrderCommand struct {
	CustomerID      string
	Notes           string
	Lines           []OrderLine
	DeliveryAddress *OrderAddressRequest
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

// CustomerAddress is one of a customer's delivery/billing addresses. Line1 is
// the required address line; Line2 doubles as the landmark/extra line.
// Attributes maps an AddressFieldDefinition ID to its stored value.
type CustomerAddress struct {
	ID         string
	CustomerID string
	Label      string
	Line1      string
	Line2      string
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

// Overview aggregates the headline metrics shown on the dashboard.
type Overview struct {
	TotalRevenueCents int64
	TotalOrders       int
	PendingOrders     int
	CompletedOrders   int
	CancelledOrders   int
	TotalProducts     int
	TotalCustomers    int
	LowStockCount     int
	LowStockThreshold int
}

// RevenuePoint is a single bucket in the revenue time series.
type RevenuePoint struct {
	Date         string // YYYY-MM-DD (UTC)
	RevenueCents int64
	OrderCount   int
}

// Settings is the single local business profile configuration.
type Settings struct {
	BusinessName      string
	Currency          string
	LowStockThreshold int
}
