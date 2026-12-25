// Package dto defines the JSON-ready data shapes exchanged between Go and the
// React frontend through Wails bindings.
package dto

import (
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

func formatTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

// ─── Products ────────────────────────────────────────────────────────────────

type ProductDTO struct {
	ID          string `json:"id"`
	SKU         string `json:"sku"`
	Name        string `json:"name"`
	Description string `json:"description"`
	PriceCents  int64  `json:"priceCents"`
	StockQty    int    `json:"stockQty"`
	IsActive    bool   `json:"isActive"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

func ProductFromDomain(p domain.Product) ProductDTO {
	return ProductDTO{
		ID:          p.ID,
		SKU:         p.SKU,
		Name:        p.Name,
		Description: p.Description,
		PriceCents:  p.PriceCents,
		StockQty:    p.StockQty,
		IsActive:    p.IsActive,
		CreatedAt:   formatTime(p.CreatedAt),
		UpdatedAt:   formatTime(p.UpdatedAt),
	}
}

func ProductsFromDomain(products []domain.Product) []ProductDTO {
	out := make([]ProductDTO, 0, len(products))
	for _, p := range products {
		out = append(out, ProductFromDomain(p))
	}
	return out
}

type CreateProductInput struct {
	SKU         string `json:"sku"`
	Name        string `json:"name"`
	Description string `json:"description"`
	PriceCents  int64  `json:"priceCents"`
	StockQty    int    `json:"stockQty"`
	IsActive    bool   `json:"isActive"`
}

type UpdateProductInput struct {
	ID          string `json:"id"`
	SKU         string `json:"sku"`
	Name        string `json:"name"`
	Description string `json:"description"`
	PriceCents  int64  `json:"priceCents"`
	IsActive    bool   `json:"isActive"`
}

// ─── Orders ──────────────────────────────────────────────────────────────────

type OrderItemDTO struct {
	ID             string `json:"id"`
	ProductID      string `json:"productId"`
	SKU            string `json:"sku"`
	Name           string `json:"name"`
	Quantity       int    `json:"quantity"`
	UnitPriceCents int64  `json:"unitPriceCents"`
}

type OrderDTO struct {
	ID           string         `json:"id"`
	CustomerID   string         `json:"customerId"`
	CustomerName string         `json:"customerName"`
	ItemCount    int            `json:"itemCount"`
	TotalCents   int64          `json:"totalCents"`
	Status       string         `json:"status"`
	Notes        string         `json:"notes"`
	Items        []OrderItemDTO `json:"items"`
	CreatedAt    string         `json:"createdAt"`
	UpdatedAt    string         `json:"updatedAt"`
}

func OrderFromDomain(o domain.Order) OrderDTO {
	items := make([]OrderItemDTO, 0, len(o.Items))
	for _, it := range o.Items {
		items = append(items, OrderItemDTO{
			ID:             it.ID,
			ProductID:      it.ProductID,
			SKU:            it.SKU,
			Name:           it.Name,
			Quantity:       it.Quantity,
			UnitPriceCents: it.UnitPriceCents,
		})
	}
	itemCount := o.ItemCount
	if len(items) > 0 {
		itemCount = len(items)
	}
	return OrderDTO{
		ID:           o.ID,
		CustomerID:   o.CustomerID,
		CustomerName: o.CustomerName,
		ItemCount:    itemCount,
		TotalCents:   o.TotalCents,
		Status:       string(o.Status),
		Notes:        o.Notes,
		Items:        items,
		CreatedAt:    formatTime(o.CreatedAt),
		UpdatedAt:    formatTime(o.UpdatedAt),
	}
}

func OrdersFromDomain(orders []domain.Order) []OrderDTO {
	out := make([]OrderDTO, 0, len(orders))
	for _, o := range orders {
		out = append(out, OrderFromDomain(o))
	}
	return out
}

type OrderPageDTO struct {
	Orders []OrderDTO `json:"orders"`
	Total  int        `json:"total"`
}

type OrderLineInput struct {
	SKU      string `json:"sku"`
	Quantity int    `json:"quantity"`
}

type PlaceOrderInput struct {
	CustomerID string           `json:"customerId"`
	Notes      string           `json:"notes"`
	Lines      []OrderLineInput `json:"lines"`
}

// ─── Customers ───────────────────────────────────────────────────────────────

type CustomerDTO struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Phone      string `json:"phone"`
	Email      string `json:"email"`
	Notes      string `json:"notes"`
	OrderCount int    `json:"orderCount"`
	CreatedAt  string `json:"createdAt"`
	UpdatedAt  string `json:"updatedAt"`
}

func CustomerFromDomain(c domain.Customer) CustomerDTO {
	return CustomerDTO{
		ID:         c.ID,
		Name:       c.Name,
		Phone:      c.Phone,
		Email:      c.Email,
		Notes:      c.Notes,
		OrderCount: c.OrderCount,
		CreatedAt:  formatTime(c.CreatedAt),
		UpdatedAt:  formatTime(c.UpdatedAt),
	}
}

func CustomersFromDomain(customers []domain.Customer) []CustomerDTO {
	out := make([]CustomerDTO, 0, len(customers))
	for _, c := range customers {
		out = append(out, CustomerFromDomain(c))
	}
	return out
}

type CustomerInput struct {
	Name  string `json:"name"`
	Phone string `json:"phone"`
	Email string `json:"email"`
	Notes string `json:"notes"`
}

type UpdateCustomerInput struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Phone string `json:"phone"`
	Email string `json:"email"`
	Notes string `json:"notes"`
}

// ─── Dashboard & settings ────────────────────────────────────────────────────

type OverviewDTO struct {
	TotalRevenueCents int64 `json:"totalRevenueCents"`
	TotalOrders       int   `json:"totalOrders"`
	PendingOrders     int   `json:"pendingOrders"`
	CompletedOrders   int   `json:"completedOrders"`
	CancelledOrders   int   `json:"cancelledOrders"`
	TotalProducts     int   `json:"totalProducts"`
	TotalCustomers    int   `json:"totalCustomers"`
	LowStockCount     int   `json:"lowStockCount"`
	LowStockThreshold int   `json:"lowStockThreshold"`
}

func OverviewFromDomain(o domain.Overview) OverviewDTO {
	return OverviewDTO{
		TotalRevenueCents: o.TotalRevenueCents,
		TotalOrders:       o.TotalOrders,
		PendingOrders:     o.PendingOrders,
		CompletedOrders:   o.CompletedOrders,
		CancelledOrders:   o.CancelledOrders,
		TotalProducts:     o.TotalProducts,
		TotalCustomers:    o.TotalCustomers,
		LowStockCount:     o.LowStockCount,
		LowStockThreshold: o.LowStockThreshold,
	}
}

type RevenuePointDTO struct {
	Date         string `json:"date"`
	RevenueCents int64  `json:"revenueCents"`
	OrderCount   int    `json:"orderCount"`
}

type SettingsDTO struct {
	BusinessName      string `json:"businessName"`
	Currency          string `json:"currency"`
	LowStockThreshold int    `json:"lowStockThreshold"`
}

func SettingsFromDomain(s domain.Settings) SettingsDTO {
	return SettingsDTO{
		BusinessName:      s.BusinessName,
		Currency:          s.Currency,
		LowStockThreshold: s.LowStockThreshold,
	}
}

type SettingsInput struct {
	BusinessName      string `json:"businessName"`
	Currency          string `json:"currency"`
	LowStockThreshold int    `json:"lowStockThreshold"`
}

type DatabaseInfoDTO struct {
	Path      string `json:"path"`
	SizeBytes int64  `json:"sizeBytes"`
}
