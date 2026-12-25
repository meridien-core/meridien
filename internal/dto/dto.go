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

type OrderAddressAttributeDTO struct {
	FieldID string `json:"fieldId"`
	Name    string `json:"name"`
	Value   string `json:"value"`
}

type OrderAddressDTO struct {
	Label      string                     `json:"label"`
	Line1      string                     `json:"line1"`
	Line2      string                     `json:"line2"`
	Attributes []OrderAddressAttributeDTO `json:"attributes"`
}

func OrderAddressFromDomain(a *domain.OrderAddress) *OrderAddressDTO {
	if a == nil {
		return nil
	}
	attrs := make([]OrderAddressAttributeDTO, 0, len(a.Attributes))
	for _, attr := range a.Attributes {
		attrs = append(attrs, OrderAddressAttributeDTO{
			FieldID: attr.FieldID,
			Name:    attr.Name,
			Value:   attr.Value,
		})
	}
	return &OrderAddressDTO{
		Label:      a.Label,
		Line1:      a.Line1,
		Line2:      a.Line2,
		Attributes: attrs,
	}
}

type OrderAddressInput struct {
	AddressID  string            `json:"addressId"`
	Label      string            `json:"label"`
	Line1      string            `json:"line1"`
	Line2      string            `json:"line2"`
	Attributes map[string]string `json:"attributes"`
}

func OrderAddressRequestFromInput(input *OrderAddressInput) *domain.OrderAddressRequest {
	if input == nil {
		return nil
	}
	attrs := make(map[string]string, len(input.Attributes))
	for k, v := range input.Attributes {
		attrs[k] = v
	}
	return &domain.OrderAddressRequest{
		AddressID:  input.AddressID,
		Label:      input.Label,
		Line1:      input.Line1,
		Line2:      input.Line2,
		Attributes: attrs,
	}
}

type OrderDTO struct {
	ID              string           `json:"id"`
	CustomerID      string           `json:"customerId"`
	CustomerName    string           `json:"customerName"`
	ItemCount       int              `json:"itemCount"`
	TotalCents      int64            `json:"totalCents"`
	Status          string           `json:"status"`
	Notes           string           `json:"notes"`
	Items           []OrderItemDTO   `json:"items"`
	DeliveryAddress *OrderAddressDTO `json:"deliveryAddress"`
	CreatedAt       string           `json:"createdAt"`
	UpdatedAt       string           `json:"updatedAt"`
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
		ID:              o.ID,
		CustomerID:      o.CustomerID,
		CustomerName:    o.CustomerName,
		ItemCount:       itemCount,
		TotalCents:      o.TotalCents,
		Status:          string(o.Status),
		Notes:           o.Notes,
		Items:           items,
		DeliveryAddress: OrderAddressFromDomain(o.DeliveryAddress),
		CreatedAt:       formatTime(o.CreatedAt),
		UpdatedAt:       formatTime(o.UpdatedAt),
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
	CustomerID      string             `json:"customerId"`
	Notes           string             `json:"notes"`
	Lines           []OrderLineInput   `json:"lines"`
	DeliveryAddress *OrderAddressInput `json:"deliveryAddress"`
}

// ─── Customers ───────────────────────────────────────────────────────────────

type AddressDTO struct {
	ID         string            `json:"id"`
	CustomerID string            `json:"customerId"`
	Label      string            `json:"label"`
	Line1      string            `json:"line1"`
	Line2      string            `json:"line2"`
	IsDefault  bool              `json:"isDefault"`
	Attributes map[string]string `json:"attributes"`
	CreatedAt  string            `json:"createdAt"`
	UpdatedAt  string            `json:"updatedAt"`
}

func AddressFromDomain(a domain.CustomerAddress) AddressDTO {
	attrs := make(map[string]string, len(a.Attributes))
	for k, v := range a.Attributes {
		attrs[k] = v
	}
	return AddressDTO{
		ID:         a.ID,
		CustomerID: a.CustomerID,
		Label:      a.Label,
		Line1:      a.Line1,
		Line2:      a.Line2,
		IsDefault:  a.IsDefault,
		Attributes: attrs,
		CreatedAt:  formatTime(a.CreatedAt),
		UpdatedAt:  formatTime(a.UpdatedAt),
	}
}

type CustomerDTO struct {
	ID         string       `json:"id"`
	Type       string       `json:"type"`
	Name       string       `json:"name"`
	Phone      string       `json:"phone"`
	Phone2     string       `json:"phone2"`
	Email      string       `json:"email"`
	Notes      string       `json:"notes"`
	Addresses  []AddressDTO `json:"addresses"`
	OrderCount int          `json:"orderCount"`
	CreatedAt  string       `json:"createdAt"`
	UpdatedAt  string       `json:"updatedAt"`
}

func CustomerFromDomain(c domain.Customer) CustomerDTO {
	addresses := make([]AddressDTO, 0, len(c.Addresses))
	for _, a := range c.Addresses {
		addresses = append(addresses, AddressFromDomain(a))
	}
	return CustomerDTO{
		ID:         c.ID,
		Type:       string(c.Type),
		Name:       c.Name,
		Phone:      c.Phone,
		Phone2:     c.Phone2,
		Email:      c.Email,
		Notes:      c.Notes,
		Addresses:  addresses,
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

type AddressInput struct {
	ID         string            `json:"id"`
	Label      string            `json:"label"`
	Line1      string            `json:"line1"`
	Line2      string            `json:"line2"`
	IsDefault  bool              `json:"isDefault"`
	Attributes map[string]string `json:"attributes"`
}

func AddressesFromInput(inputs []AddressInput) []domain.CustomerAddress {
	out := make([]domain.CustomerAddress, 0, len(inputs))
	for _, in := range inputs {
		attrs := make(map[string]string, len(in.Attributes))
		for k, v := range in.Attributes {
			attrs[k] = v
		}
		out = append(out, domain.CustomerAddress{
			ID:         in.ID,
			Label:      in.Label,
			Line1:      in.Line1,
			Line2:      in.Line2,
			IsDefault:  in.IsDefault,
			Attributes: attrs,
		})
	}
	return out
}

type CustomerInput struct {
	Type      string         `json:"type"`
	Name      string         `json:"name"`
	Phone     string         `json:"phone"`
	Phone2    string         `json:"phone2"`
	Email     string         `json:"email"`
	Notes     string         `json:"notes"`
	Addresses []AddressInput `json:"addresses"`
}

type UpdateCustomerInput struct {
	ID        string         `json:"id"`
	Type      string         `json:"type"`
	Name      string         `json:"name"`
	Phone     string         `json:"phone"`
	Phone2    string         `json:"phone2"`
	Email     string         `json:"email"`
	Notes     string         `json:"notes"`
	Addresses []AddressInput `json:"addresses"`
}

// ─── Address fields ──────────────────────────────────────────────────────────

type AddressFieldDTO struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	FieldType string   `json:"fieldType"`
	Required  bool     `json:"required"`
	Enabled   bool     `json:"enabled"`
	SortOrder int      `json:"sortOrder"`
	Options   []string `json:"options"`
	CreatedAt string   `json:"createdAt"`
	UpdatedAt string   `json:"updatedAt"`
}

func AddressFieldFromDomain(f domain.AddressFieldDefinition) AddressFieldDTO {
	options := make([]string, len(f.Options))
	copy(options, f.Options)
	return AddressFieldDTO{
		ID:        f.ID,
		Name:      f.Name,
		FieldType: string(f.FieldType),
		Required:  f.Required,
		Enabled:   f.Enabled,
		SortOrder: f.SortOrder,
		Options:   options,
		CreatedAt: formatTime(f.CreatedAt),
		UpdatedAt: formatTime(f.UpdatedAt),
	}
}

func AddressFieldsFromDomain(fields []domain.AddressFieldDefinition) []AddressFieldDTO {
	out := make([]AddressFieldDTO, 0, len(fields))
	for _, f := range fields {
		out = append(out, AddressFieldFromDomain(f))
	}
	return out
}

type AddressFieldInput struct {
	Name      string   `json:"name"`
	FieldType string   `json:"fieldType"`
	Required  bool     `json:"required"`
	Enabled   bool     `json:"enabled"`
	Options   []string `json:"options"`
}

type UpdateAddressFieldInput struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	FieldType string   `json:"fieldType"`
	Required  bool     `json:"required"`
	Enabled   bool     `json:"enabled"`
	Options   []string `json:"options"`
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
