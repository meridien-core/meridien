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

type ProductOptionDTO struct {
	Key    string   `json:"key"`
	Name   string   `json:"name"`
	Values []string `json:"values"`
}

type ProductVariantDTO struct {
	ID         string            `json:"id"`
	ProductID  string            `json:"productId"`
	Label      string            `json:"label"`
	Options    map[string]string `json:"options"`
	SKU        string            `json:"sku"`
	PriceCents int64             `json:"priceCents"`
	StockQty   int               `json:"stockQty"`
	IsActive   bool              `json:"isActive"`
	SortOrder  int               `json:"sortOrder"`
	CreatedAt  string            `json:"createdAt"`
	UpdatedAt  string            `json:"updatedAt"`
}

type ProductDTO struct {
	ID          string              `json:"id"`
	Name        string              `json:"name"`
	Description string              `json:"description"`
	IsActive    bool                `json:"isActive"`
	Options     []ProductOptionDTO  `json:"options"`
	Variants    []ProductVariantDTO `json:"variants"`
	StockQty    int                 `json:"stockQty"`
	CreatedAt   string              `json:"createdAt"`
	UpdatedAt   string              `json:"updatedAt"`
}

func ProductFromDomain(p domain.Product) ProductDTO {
	options := make([]ProductOptionDTO, 0, len(p.Options))
	for _, opt := range p.Options {
		values := make([]string, len(opt.Values))
		copy(values, opt.Values)
		options = append(options, ProductOptionDTO{
			Key:    opt.Key,
			Name:   opt.Name,
			Values: values,
		})
	}
	variants := make([]ProductVariantDTO, 0, len(p.Variants))
	totalStock := 0
	for _, v := range p.Variants {
		opts := make(map[string]string, len(v.Options))
		for k, value := range v.Options {
			opts[k] = value
		}
		if v.IsActive {
			totalStock += v.StockQty
		}
		variants = append(variants, ProductVariantDTO{
			ID:         v.ID,
			ProductID:  v.ProductID,
			Label:      v.Label,
			Options:    opts,
			SKU:        v.SKU,
			PriceCents: v.PriceCents,
			StockQty:   v.StockQty,
			IsActive:   v.IsActive,
			SortOrder:  v.SortOrder,
			CreatedAt:  formatTime(v.CreatedAt),
			UpdatedAt:  formatTime(v.UpdatedAt),
		})
	}
	return ProductDTO{
		ID:          p.ID,
		Name:        p.Name,
		Description: p.Description,
		IsActive:    p.IsActive,
		Options:     options,
		Variants:    variants,
		StockQty:    totalStock,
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

type ProductOptionInput struct {
	Key    string   `json:"key"`
	Name   string   `json:"name"`
	Values []string `json:"values"`
}

type ProductVariantInput struct {
	ID         string            `json:"id"`
	Options    map[string]string `json:"options"`
	SKU        string            `json:"sku"`
	PriceCents int64             `json:"priceCents"`
	StockQty   int               `json:"stockQty"`
	IsActive   bool              `json:"isActive"`
}

type CreateProductInput struct {
	Name        string                `json:"name"`
	Description string                `json:"description"`
	IsActive    bool                  `json:"isActive"`
	Options     []ProductOptionInput  `json:"options"`
	Variants    []ProductVariantInput `json:"variants"`
}

type UpdateProductInput struct {
	ID          string                `json:"id"`
	Name        string                `json:"name"`
	Description string                `json:"description"`
	IsActive    bool                  `json:"isActive"`
	Options     []ProductOptionInput  `json:"options"`
	Variants    []ProductVariantInput `json:"variants"`
}

func ProductOptionsFromInput(inputs []ProductOptionInput) []domain.ProductOption {
	out := make([]domain.ProductOption, 0, len(inputs))
	for _, in := range inputs {
		values := make([]string, len(in.Values))
		copy(values, in.Values)
		out = append(out, domain.ProductOption{
			Key:    in.Key,
			Name:   in.Name,
			Values: values,
		})
	}
	return out
}

func ProductVariantsFromInput(inputs []ProductVariantInput) []domain.ProductVariant {
	out := make([]domain.ProductVariant, 0, len(inputs))
	for _, in := range inputs {
		options := make(map[string]string, len(in.Options))
		for k, v := range in.Options {
			options[k] = v
		}
		out = append(out, domain.ProductVariant{
			ID:         in.ID,
			Options:    options,
			SKU:        in.SKU,
			PriceCents: in.PriceCents,
			StockQty:   in.StockQty,
			IsActive:   in.IsActive,
		})
	}
	return out
}

// ─── Inventory ───────────────────────────────────────────────────────────────

type InventoryItemDTO struct {
	VariantID     string `json:"variantId"`
	ProductID     string `json:"productId"`
	ProductName   string `json:"productName"`
	VariantLabel  string `json:"variantLabel"`
	SKU           string `json:"sku"`
	PriceCents    int64  `json:"priceCents"`
	StockQty      int    `json:"stockQty"`
	LedgerQty     int    `json:"ledgerQty"`
	Reconciled    bool   `json:"reconciled"`
	ProductActive bool   `json:"productActive"`
	VariantActive bool   `json:"variantActive"`
	UpdatedAt     string `json:"updatedAt"`
}

func InventoryItemsFromDomain(items []domain.InventoryItem) []InventoryItemDTO {
	out := make([]InventoryItemDTO, 0, len(items))
	for _, item := range items {
		out = append(out, InventoryItemDTO{
			VariantID:     item.VariantID,
			ProductID:     item.ProductID,
			ProductName:   item.ProductName,
			VariantLabel:  item.VariantLabel,
			SKU:           item.SKU,
			PriceCents:    item.PriceCents,
			StockQty:      item.StockQty,
			LedgerQty:     item.LedgerQty,
			Reconciled:    item.Reconciled(),
			ProductActive: item.ProductActive,
			VariantActive: item.VariantActive,
			UpdatedAt:     formatTime(item.UpdatedAt),
		})
	}
	return out
}

type StockMovementFilterInput struct {
	VariantID string `json:"variantId"`
	Query     string `json:"query"`
	Source    string `json:"source"`
	Limit     int    `json:"limit"`
}

func StockMovementFilterFromInput(in StockMovementFilterInput) domain.StockMovementFilter {
	return domain.StockMovementFilter{
		VariantID: in.VariantID,
		Query:     in.Query,
		Source:    in.Source,
		Limit:     in.Limit,
	}
}

// ─── Orders ──────────────────────────────────────────────────────────────────

type OrderItemOptionDTO struct {
	Key   string `json:"key"`
	Name  string `json:"name"`
	Value string `json:"value"`
}

type OrderItemDTO struct {
	ID             string               `json:"id"`
	ProductID      string               `json:"productId"`
	VariantID      string               `json:"variantId"`
	SKU            string               `json:"sku"`
	Name           string               `json:"name"`
	VariantLabel   string               `json:"variantLabel"`
	VariantOptions []OrderItemOptionDTO `json:"variantOptions"`
	Quantity       int                  `json:"quantity"`
	UnitPriceCents int64                `json:"unitPriceCents"`
}

// AddressLocationDTO is the built-in geographic part of an address. On input
// the backend resolves and overwrites the display names from the installed
// country pack, keeping only ids/postal-code/free-text area trusted.
type AddressLocationDTO struct {
	CountryCode       string `json:"countryCode"`
	CountryName       string `json:"countryName"`
	CountryNameAr     string `json:"countryNameAr"`
	GovernorateID     string `json:"governorateId"`
	GovernorateName   string `json:"governorateName"`
	GovernorateNameAr string `json:"governorateNameAr"`
	CityID            string `json:"cityId"`
	CityName          string `json:"cityName"`
	CityNameAr        string `json:"cityNameAr"`
	AreaID            string `json:"areaId"`
	AreaName          string `json:"areaName"`
	AreaNameAr        string `json:"areaNameAr"`
	PostalCode        string `json:"postalCode"`
}

func AddressLocationFromDomain(l domain.AddressLocation) AddressLocationDTO {
	return AddressLocationDTO{
		CountryCode:       l.CountryCode,
		CountryName:       l.CountryName,
		CountryNameAr:     l.CountryNameAr,
		GovernorateID:     l.GovernorateID,
		GovernorateName:   l.GovernorateName,
		GovernorateNameAr: l.GovernorateNameAr,
		CityID:            l.CityID,
		CityName:          l.CityName,
		CityNameAr:        l.CityNameAr,
		AreaID:            l.AreaID,
		AreaName:          l.AreaName,
		AreaNameAr:        l.AreaNameAr,
		PostalCode:        l.PostalCode,
	}
}

func AddressLocationFromInput(in AddressLocationDTO) domain.AddressLocation {
	return domain.AddressLocation{
		CountryCode:       in.CountryCode,
		CountryName:       in.CountryName,
		CountryNameAr:     in.CountryNameAr,
		GovernorateID:     in.GovernorateID,
		GovernorateName:   in.GovernorateName,
		GovernorateNameAr: in.GovernorateNameAr,
		CityID:            in.CityID,
		CityName:          in.CityName,
		CityNameAr:        in.CityNameAr,
		AreaID:            in.AreaID,
		AreaName:          in.AreaName,
		AreaNameAr:        in.AreaNameAr,
		PostalCode:        in.PostalCode,
	}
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
	Location   AddressLocationDTO         `json:"location"`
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
		Location:   AddressLocationFromDomain(a.Location),
		Attributes: attrs,
	}
}

type OrderAddressInput struct {
	AddressID  string             `json:"addressId"`
	Label      string             `json:"label"`
	Line1      string             `json:"line1"`
	Line2      string             `json:"line2"`
	Location   AddressLocationDTO `json:"location"`
	Attributes map[string]string  `json:"attributes"`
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
		Location:   AddressLocationFromInput(input.Location),
		Attributes: attrs,
	}
}

type OrderDTO struct {
	ID                   string            `json:"id"`
	CustomerID           string            `json:"customerId"`
	CustomerName         string            `json:"customerName"`
	ItemCount            int               `json:"itemCount"`
	TotalCents           int64             `json:"totalCents"`
	DeliveryFeeCents     int64             `json:"deliveryFeeCents"`
	ShippingMethod       string            `json:"shippingMethod"`
	ShippingProviderCode string            `json:"shippingProviderCode"`
	ShippingProviderName string            `json:"shippingProviderName"`
	ShippingRegionID     string            `json:"shippingRegionId"`
	ShippingRegionName   string            `json:"shippingRegionName"`
	ShippingRegionNameAr string            `json:"shippingRegionNameAr"`
	ShippingZoneID       string            `json:"shippingZoneId"`
	ShippingZoneName     string            `json:"shippingZoneName"`
	ShippingZoneNameAr   string            `json:"shippingZoneNameAr"`
	ShippingAreaID       string            `json:"shippingAreaId"`
	ShippingAreaName     string            `json:"shippingAreaName"`
	ShippingAreaNameAr   string            `json:"shippingAreaNameAr"`
	Status               string            `json:"status"`
	PaymentMethod        string            `json:"paymentMethod"`
	PaymentStatus        string            `json:"paymentStatus"`
	PaymentUpdatedAt     string            `json:"paymentUpdatedAt"`
	Notes                string            `json:"notes"`
	Items                []OrderItemDTO    `json:"items"`
	DeliveryAddress      *OrderAddressDTO  `json:"deliveryAddress"`
	Shipment             *OrderShipmentDTO `json:"shipment"`
	CreatedAt            string            `json:"createdAt"`
	UpdatedAt            string            `json:"updatedAt"`
}

func OrderFromDomain(o domain.Order) OrderDTO {
	items := make([]OrderItemDTO, 0, len(o.Items))
	for _, it := range o.Items {
		options := make([]OrderItemOptionDTO, 0, len(it.VariantOptions))
		for _, opt := range it.VariantOptions {
			options = append(options, OrderItemOptionDTO{
				Key:   opt.Key,
				Name:  opt.Name,
				Value: opt.Value,
			})
		}
		items = append(items, OrderItemDTO{
			ID:             it.ID,
			ProductID:      it.ProductID,
			VariantID:      it.VariantID,
			SKU:            it.SKU,
			Name:           it.Name,
			VariantLabel:   it.VariantLabel,
			VariantOptions: options,
			Quantity:       it.Quantity,
			UnitPriceCents: it.UnitPriceCents,
		})
	}
	itemCount := o.ItemCount
	if len(items) > 0 {
		itemCount = len(items)
	}
	return OrderDTO{
		ID:                   o.ID,
		CustomerID:           o.CustomerID,
		CustomerName:         o.CustomerName,
		ItemCount:            itemCount,
		TotalCents:           o.TotalCents,
		DeliveryFeeCents:     o.DeliveryFeeCents,
		ShippingMethod:       o.ShippingMethod,
		ShippingProviderCode: o.ShippingProviderCode,
		ShippingProviderName: o.ShippingProviderName,
		ShippingRegionID:     o.ShippingRegionID,
		ShippingRegionName:   o.ShippingRegionName,
		ShippingRegionNameAr: o.ShippingRegionNameAr,
		ShippingZoneID:       o.ShippingZoneID,
		ShippingZoneName:     o.ShippingZoneName,
		ShippingZoneNameAr:   o.ShippingZoneNameAr,
		ShippingAreaID:       o.ShippingAreaID,
		ShippingAreaName:     o.ShippingAreaName,
		ShippingAreaNameAr:   o.ShippingAreaNameAr,
		Status:               string(o.Status),
		PaymentMethod:        o.PaymentMethod,
		PaymentStatus:        o.PaymentStatus,
		PaymentUpdatedAt:     formatTime(o.PaymentUpdatedAt),
		Notes:                o.Notes,
		Items:                items,
		DeliveryAddress:      OrderAddressFromDomain(o.DeliveryAddress),
		Shipment:             OrderShipmentFromDomain(o.Shipment),
		CreatedAt:            formatTime(o.CreatedAt),
		UpdatedAt:            formatTime(o.UpdatedAt),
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
	CustomerID           string             `json:"customerId"`
	Notes                string             `json:"notes"`
	PaymentMethod        string             `json:"paymentMethod"`
	PaymentStatus        string             `json:"paymentStatus"`
	Lines                []OrderLineInput   `json:"lines"`
	DeliveryAddress      *OrderAddressInput `json:"deliveryAddress"`
	DeliveryFeeCents     int64              `json:"deliveryFeeCents"`
	ShippingMethod       string             `json:"shippingMethod"`
	ShippingProviderCode string             `json:"shippingProviderCode"`
	ShippingRegionID     string             `json:"shippingRegionId"`
	ShippingZoneID       string             `json:"shippingZoneId"`
	ShippingAreaID       string             `json:"shippingAreaId"`
}

type OrderItemInput struct {
	ItemID   string `json:"itemId"`
	SKU      string `json:"sku"`
	Quantity int    `json:"quantity"`
}

// ─── Customers ───────────────────────────────────────────────────────────────

type AddressDTO struct {
	ID         string             `json:"id"`
	CustomerID string             `json:"customerId"`
	Label      string             `json:"label"`
	Line1      string             `json:"line1"`
	Line2      string             `json:"line2"`
	Location   AddressLocationDTO `json:"location"`
	IsDefault  bool               `json:"isDefault"`
	Attributes map[string]string  `json:"attributes"`
	CreatedAt  string             `json:"createdAt"`
	UpdatedAt  string             `json:"updatedAt"`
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
		Location:   AddressLocationFromDomain(a.Location),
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
	ID         string             `json:"id"`
	Label      string             `json:"label"`
	Line1      string             `json:"line1"`
	Line2      string             `json:"line2"`
	Location   AddressLocationDTO `json:"location"`
	IsDefault  bool               `json:"isDefault"`
	Attributes map[string]string  `json:"attributes"`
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
			Location:   AddressLocationFromInput(in.Location),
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

type LowStockItemDTO struct {
	ProductID    string `json:"productId"`
	ProductName  string `json:"productName"`
	VariantID    string `json:"variantId"`
	VariantLabel string `json:"variantLabel"`
	SKU          string `json:"sku"`
	StockQty     int    `json:"stockQty"`
}

type StockMovementDTO struct {
	ID            string `json:"id"`
	VariantID     string `json:"variantId"`
	ProductID     string `json:"productId"`
	ProductName   string `json:"productName"`
	VariantLabel  string `json:"variantLabel"`
	SKU           string `json:"sku"`
	PreviousStock int    `json:"previousStock"`
	Delta         int    `json:"delta"`
	NewStock      int    `json:"newStock"`
	Source        string `json:"source"`
	Reason        string `json:"reason"`
	Note          string `json:"note"`
	OrderID       string `json:"orderId"`
	CreatedAt     string `json:"createdAt"`
}

func StockMovementFromDomain(m domain.StockMovement) StockMovementDTO {
	return StockMovementDTO{
		ID:            m.ID,
		VariantID:     m.VariantID,
		ProductID:     m.ProductID,
		ProductName:   m.ProductName,
		VariantLabel:  m.VariantLabel,
		SKU:           m.SKU,
		PreviousStock: m.PreviousStock,
		Delta:         m.Delta,
		NewStock:      m.NewStock,
		Source:        m.Source,
		Reason:        m.Reason,
		Note:          m.Note,
		OrderID:       m.OrderID,
		CreatedAt:     formatTime(m.CreatedAt),
	}
}

func StockMovementsFromDomain(movements []domain.StockMovement) []StockMovementDTO {
	out := make([]StockMovementDTO, 0, len(movements))
	for _, movement := range movements {
		out = append(out, StockMovementFromDomain(movement))
	}
	return out
}

func LowStockItemsFromDomain(items []domain.LowStockItem) []LowStockItemDTO {
	out := make([]LowStockItemDTO, 0, len(items))
	for _, item := range items {
		out = append(out, LowStockItemDTO{
			ProductID:    item.ProductID,
			ProductName:  item.ProductName,
			VariantID:    item.VariantID,
			VariantLabel: item.VariantLabel,
			SKU:          item.SKU,
			StockQty:     item.StockQty,
		})
	}
	return out
}

type OverviewDTO struct {
	GrossSalesCents   int64 `json:"grossSalesCents"`
	UnsettledCODCents int64 `json:"unsettledCodCents"`
	CarrierCostCents  int64 `json:"carrierCostCents"`
	TotalOrders       int   `json:"totalOrders"`
	PendingOrders     int   `json:"pendingOrders"`
	ProcessingOrders  int   `json:"processingOrders"`
	ShippedOrders     int   `json:"shippedOrders"`
	DeliveredOrders   int   `json:"deliveredOrders"`
	CompletedOrders   int   `json:"completedOrders"`
	CancelledOrders   int   `json:"cancelledOrders"`
	ReturnedOrders    int   `json:"returnedOrders"`
	TotalProducts     int   `json:"totalProducts"`
	TotalCustomers    int   `json:"totalCustomers"`
	LowStockCount     int   `json:"lowStockCount"`
	LowStockThreshold int   `json:"lowStockThreshold"`
}

func OverviewFromDomain(o domain.Overview) OverviewDTO {
	return OverviewDTO{
		GrossSalesCents:   o.GrossSalesCents,
		UnsettledCODCents: o.UnsettledCODCents,
		CarrierCostCents:  o.CarrierCostCents,
		TotalOrders:       o.TotalOrders,
		PendingOrders:     o.PendingOrders,
		ProcessingOrders:  o.ProcessingOrders,
		ShippedOrders:     o.ShippedOrders,
		DeliveredOrders:   o.DeliveredOrders,
		CompletedOrders:   o.CompletedOrders,
		CancelledOrders:   o.CancelledOrders,
		ReturnedOrders:    o.ReturnedOrders,
		TotalProducts:     o.TotalProducts,
		TotalCustomers:    o.TotalCustomers,
		LowStockCount:     o.LowStockCount,
		LowStockThreshold: o.LowStockThreshold,
	}
}

type RevenuePointDTO struct {
	Date            string `json:"date"`
	GrossSalesCents int64  `json:"grossSalesCents"`
	OrderCount      int    `json:"orderCount"`
}

type SettingsDTO struct {
	BusinessName            string `json:"businessName"`
	Currency                string `json:"currency"`
	LowStockThreshold       int    `json:"lowStockThreshold"`
	BusinessPhone           string `json:"businessPhone"`
	BusinessEmail           string `json:"businessEmail"`
	BusinessAddress         string `json:"businessAddress"`
	TaxRegistrationNumber   string `json:"taxRegistrationNumber"`
	DefaultDeliveryFeeCents int64  `json:"defaultDeliveryFeeCents"`
}

func SettingsFromDomain(s domain.Settings) SettingsDTO {
	return SettingsDTO{
		BusinessName:            s.BusinessName,
		Currency:                s.Currency,
		LowStockThreshold:       s.LowStockThreshold,
		BusinessPhone:           s.BusinessPhone,
		BusinessEmail:           s.BusinessEmail,
		BusinessAddress:         s.BusinessAddress,
		TaxRegistrationNumber:   s.TaxRegistrationNumber,
		DefaultDeliveryFeeCents: s.DefaultDeliveryFeeCents,
	}
}

type SettingsInput struct {
	BusinessName            string `json:"businessName"`
	Currency                string `json:"currency"`
	LowStockThreshold       int    `json:"lowStockThreshold"`
	BusinessPhone           string `json:"businessPhone"`
	BusinessEmail           string `json:"businessEmail"`
	BusinessAddress         string `json:"businessAddress"`
	TaxRegistrationNumber   string `json:"taxRegistrationNumber"`
	DefaultDeliveryFeeCents int64  `json:"defaultDeliveryFeeCents"`
}

type DatabaseInfoDTO struct {
	Path      string `json:"path"`
	SizeBytes int64  `json:"sizeBytes"`
}

// ─── Country address data ───────────────────────────────────────────────────

type CountrySummaryDTO struct {
	Code        string            `json:"code"`
	Names       map[string]string `json:"names"`
	Version     string            `json:"version"`
	Builtin     bool              `json:"builtin"`
	Source      string            `json:"source"`
	Attribution string            `json:"attribution"`
	Regions     int               `json:"regions"`
	Cities      int               `json:"cities"`
	Areas       int               `json:"areas"`
	UpdatedAt   string            `json:"updatedAt"`
}

type CountryPackDTO struct {
	FormatVersion int                          `json:"formatVersion"`
	Code          string                       `json:"code"`
	Version       string                       `json:"version"`
	Names         map[string]string            `json:"names"`
	Labels        map[string]map[string]string `json:"labels"`
	Source        string                       `json:"source"`
	Attribution   string                       `json:"attribution"`
	Regions       []CountryRegionDTO           `json:"regions"`
}

type CountryRegionDTO struct {
	ID     string            `json:"id"`
	Names  map[string]string `json:"names"`
	Cities []CountryCityDTO  `json:"cities"`
}

type CountryCityDTO struct {
	ID    string            `json:"id"`
	Names map[string]string `json:"names"`
	Areas []CountryAreaDTO  `json:"areas"`
}

type CountryAreaDTO struct {
	ID    string            `json:"id"`
	Names map[string]string `json:"names"`
}
