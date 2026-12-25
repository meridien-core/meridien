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
type Order struct {
	ID           string
	CustomerID   string
	CustomerName string
	ItemCount    int
	TotalCents   int64
	Status       OrderStatus
	Notes        string
	Items        []OrderItem
	CreatedAt    time.Time
	UpdatedAt    time.Time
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
	CustomerID string
	Notes      string
	Lines      []OrderLine
}

// OrderLine is a requested product and quantity.
type OrderLine struct {
	SKU      string
	Quantity int
}

// Customer is a lightweight local customer record. OrderCount is derived from
// the orders table and is never persisted on the customer row itself.
type Customer struct {
	ID         string
	Name       string
	Phone      string
	Email      string
	Notes      string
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
