package dto

import (
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type ShippingDatasetDTO struct {
	ProviderCode string `json:"providerCode"`
	Version      string `json:"version"`
	Kind         string `json:"kind"`
	Partial      bool   `json:"partial"`
	IsBuiltin    bool   `json:"isBuiltin"`
	SourceJSON   string `json:"sourceJson"`
	LicenseNote  string `json:"licenseNote"`
	RegionCount  int    `json:"regionCount"`
	CityCount    int    `json:"cityCount"`
	AreaCount    int    `json:"areaCount"`
	ImportedAt   string `json:"importedAt"`
}

func ShippingDatasetFromDomain(d *domain.ShippingDataset) *ShippingDatasetDTO {
	if d == nil {
		return nil
	}
	return &ShippingDatasetDTO{
		ProviderCode: d.ProviderCode,
		Version:      d.Version,
		Kind:         d.Kind,
		Partial:      d.Partial,
		IsBuiltin:    d.IsBuiltin,
		SourceJSON:   d.SourceJSON,
		LicenseNote:  d.LicenseNote,
		RegionCount:  d.RegionCount,
		CityCount:    d.CityCount,
		AreaCount:    d.AreaCount,
		ImportedAt:   formatTime(d.ImportedAt),
	}
}

type ShippingProviderDTO struct {
	Code              string              `json:"code"`
	NameEn            string              `json:"nameEn"`
	NameAr            string              `json:"nameAr"`
	IsActive          bool                `json:"isActive"`
	IsBuiltin         bool                `json:"isBuiltin"`
	UseDefaultMap     bool                `json:"useDefaultMap"`
	DefaultPriceCents int64               `json:"defaultPriceCents"`
	IsDefault         bool                `json:"isDefault"`
	Dataset           *ShippingDatasetDTO `json:"dataset"`
	CreatedAt         string              `json:"createdAt"`
	UpdatedAt         string              `json:"updatedAt"`
}

func ShippingProviderFromDomain(p domain.ShippingProvider) ShippingProviderDTO {
	return ShippingProviderDTO{
		Code:              p.Code,
		NameEn:            p.NameEn,
		NameAr:            p.NameAr,
		IsActive:          p.IsActive,
		IsBuiltin:         p.IsBuiltin,
		UseDefaultMap:     p.UseDefaultMap,
		DefaultPriceCents: p.DefaultPriceCents,
		IsDefault:         p.IsDefault,
		Dataset:           ShippingDatasetFromDomain(p.Dataset),
		CreatedAt:         formatTime(p.CreatedAt),
		UpdatedAt:         formatTime(p.UpdatedAt),
	}
}

func ShippingProvidersFromDomain(providers []domain.ShippingProvider) []ShippingProviderDTO {
	out := make([]ShippingProviderDTO, 0, len(providers))
	for _, p := range providers {
		out = append(out, ShippingProviderFromDomain(p))
	}
	return out
}

type ShippingProviderInput struct {
	NameEn string `json:"nameEn"`
	NameAr string `json:"nameAr"`
}

type UpdateShippingProviderInput struct {
	Code              string `json:"code"`
	NameEn            string `json:"nameEn"`
	NameAr            string `json:"nameAr"`
	IsActive          bool   `json:"isActive"`
	DefaultPriceCents int64  `json:"defaultPriceCents"`
}

type ShippingRegionDTO struct {
	ID        string `json:"id"`
	NameEn    string `json:"nameEn"`
	NameAr    string `json:"nameAr"`
	ZoneCount int    `json:"zoneCount"`
	AreaCount int    `json:"areaCount"`
}

func ShippingRegionsFromDomain(regions []domain.ShippingRegion) []ShippingRegionDTO {
	out := make([]ShippingRegionDTO, 0, len(regions))
	for _, r := range regions {
		out = append(out, ShippingRegionDTO{
			ID:        r.ExternalID,
			NameEn:    r.NameEn,
			NameAr:    r.NameAr,
			ZoneCount: r.ZoneCount,
			AreaCount: r.AreaCount,
		})
	}
	return out
}

type ShippingZoneDTO struct {
	ID                string `json:"id"`
	RegionID          string `json:"regionId"`
	NameEn            string `json:"nameEn"`
	NameAr            string `json:"nameAr"`
	AreaCount         int    `json:"areaCount"`
	DefaultPriceCents int64  `json:"defaultPriceCents"`
	PriceCents        int64  `json:"priceCents"`
	HasOverride       bool   `json:"hasOverride"`
}

func ShippingZoneFromDomain(z domain.ShippingZone) ShippingZoneDTO {
	return ShippingZoneDTO{
		ID:                z.ExternalID,
		RegionID:          z.RegionExternalID,
		NameEn:            z.NameEn,
		NameAr:            z.NameAr,
		AreaCount:         z.AreaCount,
		DefaultPriceCents: z.DefaultPriceCents,
		PriceCents:        z.PriceCents,
		HasOverride:       z.HasOverride,
	}
}

func ShippingZonesFromDomain(zones []domain.ShippingZone) []ShippingZoneDTO {
	out := make([]ShippingZoneDTO, 0, len(zones))
	for _, z := range zones {
		out = append(out, ShippingZoneFromDomain(z))
	}
	return out
}

type ShippingAreaDTO struct {
	ID               string `json:"id"`
	ZoneID           string `json:"zoneId"`
	NameEn           string `json:"nameEn"`
	NameAr           string `json:"nameAr"`
	PickupAvailable  *bool  `json:"pickupAvailable"`
	DropoffAvailable *bool  `json:"dropoffAvailable"`
}

func ShippingAreasFromDomain(areas []domain.ShippingArea) []ShippingAreaDTO {
	out := make([]ShippingAreaDTO, 0, len(areas))
	for _, a := range areas {
		out = append(out, ShippingAreaDTO{
			ID:               a.ExternalID,
			ZoneID:           a.ZoneExternalID,
			NameEn:           a.NameEn,
			NameAr:           a.NameAr,
			PickupAvailable:  a.PickupAvailable,
			DropoffAvailable: a.DropoffAvailable,
		})
	}
	return out
}

type ShippingZonePriceInput struct {
	ProviderCode string `json:"providerCode"`
	RegionID     string `json:"regionId"`
	ZoneID       string `json:"zoneId"`
	PriceCents   int64  `json:"priceCents"`
}

type ShipmentEventDTO struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	Note      string `json:"note"`
	CreatedAt string `json:"createdAt"`
}

type OrderShipmentDTO struct {
	ID              string             `json:"id"`
	OrderID         string             `json:"orderId"`
	ProviderCode    string             `json:"providerCode"`
	ProviderName    string             `json:"providerName"`
	RegionID        string             `json:"regionId"`
	RegionName      string             `json:"regionName"`
	RegionNameAr    string             `json:"regionNameAr"`
	ZoneID          string             `json:"zoneId"`
	ZoneName        string             `json:"zoneName"`
	ZoneNameAr      string             `json:"zoneNameAr"`
	AreaID          string             `json:"areaId"`
	AreaName        string             `json:"areaName"`
	AreaNameAr      string             `json:"areaNameAr"`
	CostCents       int64              `json:"costCents"`
	ActualCostCents *int64             `json:"actualCostCents"`
	TrackingNumber  string             `json:"trackingNumber"`
	Address         OrderAddressDTO    `json:"address"`
	Events          []ShipmentEventDTO `json:"events"`
	ResolvedAt      string             `json:"resolvedAt"`
	CreatedAt       string             `json:"createdAt"`
	UpdatedAt       string             `json:"updatedAt"`
}

func OrderShipmentFromDomain(s *domain.OrderShipment) *OrderShipmentDTO {
	if s == nil {
		return nil
	}
	address := OrderAddressFromDomain(&s.Address)
	events := make([]ShipmentEventDTO, 0, len(s.Events))
	for _, event := range s.Events {
		events = append(events, ShipmentEventDTO{
			ID:        event.ID,
			Status:    event.Status,
			Note:      event.Note,
			CreatedAt: formatTime(event.CreatedAt),
		})
	}
	return &OrderShipmentDTO{
		ID:              s.ID,
		OrderID:         s.OrderID,
		ProviderCode:    s.ProviderCode,
		ProviderName:    s.ProviderName,
		RegionID:        s.RegionID,
		RegionName:      s.RegionName,
		RegionNameAr:    s.RegionNameAr,
		ZoneID:          s.ZoneID,
		ZoneName:        s.ZoneName,
		ZoneNameAr:      s.ZoneNameAr,
		AreaID:          s.AreaID,
		AreaName:        s.AreaName,
		AreaNameAr:      s.AreaNameAr,
		CostCents:       s.CostCents,
		ActualCostCents: s.ActualCostCents,
		TrackingNumber:  s.TrackingNumber,
		Address:         *address,
		Events:          events,
		ResolvedAt:      formatTime(s.ResolvedAt),
		CreatedAt:       formatTime(s.CreatedAt),
		UpdatedAt:       formatTime(s.UpdatedAt),
	}
}

type ShippingAddressResolutionDTO struct {
	ProviderCode   string `json:"providerCode"`
	ProviderName   string `json:"providerName"`
	ProviderNameAr string `json:"providerNameAr"`
	RegionID       string `json:"regionId"`
	RegionName     string `json:"regionName"`
	RegionNameAr   string `json:"regionNameAr"`
	RegionMatched  bool   `json:"regionMatched"`
	ZoneID         string `json:"zoneId"`
	ZoneName       string `json:"zoneName"`
	ZoneNameAr     string `json:"zoneNameAr"`
	ZoneMatched    bool   `json:"zoneMatched"`
	AreaID         string `json:"areaId"`
	AreaName       string `json:"areaName"`
	AreaNameAr     string `json:"areaNameAr"`
	AreaMatched    bool   `json:"areaMatched"`
	PriceCents     int64  `json:"priceCents"`
	HasPrice       bool   `json:"hasPrice"`
}

func ShippingAddressResolutionFromDomain(r *domain.ShippingAddressResolution) ShippingAddressResolutionDTO {
	if r == nil {
		return ShippingAddressResolutionDTO{}
	}
	return ShippingAddressResolutionDTO{
		ProviderCode:   r.ProviderCode,
		ProviderName:   r.ProviderName,
		ProviderNameAr: r.ProviderNameAr,
		RegionID:       r.RegionID,
		RegionName:     r.RegionName,
		RegionNameAr:   r.RegionNameAr,
		RegionMatched:  r.RegionMatched,
		ZoneID:         r.ZoneID,
		ZoneName:       r.ZoneName,
		ZoneNameAr:     r.ZoneNameAr,
		ZoneMatched:    r.ZoneMatched,
		AreaID:         r.AreaID,
		AreaName:       r.AreaName,
		AreaNameAr:     r.AreaNameAr,
		AreaMatched:    r.AreaMatched,
		PriceCents:     r.PriceCents,
		HasPrice:       r.HasPrice,
	}
}

type ShipOrderInput struct {
	ProviderCode    string           `json:"providerCode"`
	RegionID        string           `json:"regionId"`
	ZoneID          string           `json:"zoneId"`
	AreaID          string           `json:"areaId"`
	Address         *OrderAddressDTO `json:"address"`
	TrackingNumber  string           `json:"trackingNumber"`
	ActualCostCents *int64           `json:"actualCostCents"`
}

type ShipmentDetailsInput struct {
	TrackingNumber  string `json:"trackingNumber"`
	ActualCostCents *int64 `json:"actualCostCents"`
}

type ShipmentEventInput struct {
	Status string `json:"status"`
	Note   string `json:"note"`
}

type OrderPaymentInput struct {
	PaymentMethod string `json:"paymentMethod"`
	PaymentStatus string `json:"paymentStatus"`
}

func OrderAddressFromDTO(dto OrderAddressDTO) domain.OrderAddress {
	attrs := make([]domain.OrderAddressAttribute, 0, len(dto.Attributes))
	for _, attr := range dto.Attributes {
		attrs = append(attrs, domain.OrderAddressAttribute{
			FieldID: attr.FieldID,
			Name:    attr.Name,
			Value:   attr.Value,
		})
	}
	return domain.OrderAddress{
		Label:      dto.Label,
		Line1:      dto.Line1,
		Line2:      dto.Line2,
		Location:   AddressLocationFromInput(dto.Location),
		Attributes: attrs,
	}
}

type SkippedOrderStatusDTO struct {
	OrderID string `json:"orderId"`
	Reason  string `json:"reason"`
}

type UpdateOrdersStatusResultDTO struct {
	Updated []OrderDTO              `json:"updated"`
	Skipped []SkippedOrderStatusDTO `json:"skipped"`
}

// ─── Shipping queue ──────────────────────────────────────────────────────────

type ShippingQueueQueryInput struct {
	View     string `json:"view"`
	Query    string `json:"query"`
	Page     int    `json:"page"`
	PageSize int    `json:"pageSize"`
}

type ShippingQueueCountsDTO struct {
	Needs   int `json:"needs"`
	Ready   int `json:"ready"`
	Shipped int `json:"shipped"`
	All     int `json:"all"`
}

type ShippingQueueDTO struct {
	Orders   []OrderDTO             `json:"orders"`
	Total    int                    `json:"total"`
	Page     int                    `json:"page"`
	PageSize int                    `json:"pageSize"`
	Counts   ShippingQueueCountsDTO `json:"counts"`
}

func ShippingQueueFromDomain(page domain.ShippingQueuePage) ShippingQueueDTO {
	return ShippingQueueDTO{
		Orders:   OrdersFromDomain(page.Orders),
		Total:    page.Total,
		Page:     page.Page,
		PageSize: page.PageSize,
		Counts: ShippingQueueCountsDTO{
			Needs:   page.Counts.Needs,
			Ready:   page.Counts.Ready,
			Shipped: page.Counts.Shipped,
			All:     page.Counts.All,
		},
	}
}

type SettlementQueueQueryInput struct {
	Query    string `json:"query"`
	Page     int    `json:"page"`
	PageSize int    `json:"pageSize"`
}

type SettlementQueueDTO struct {
	Orders     []OrderDTO `json:"orders"`
	Total      int        `json:"total"`
	Page       int        `json:"page"`
	PageSize   int        `json:"pageSize"`
	TotalCents int64      `json:"totalCents"`
}

func SettlementQueueFromDomain(page domain.SettlementQueuePage) SettlementQueueDTO {
	return SettlementQueueDTO{
		Orders:     OrdersFromDomain(page.Orders),
		Total:      page.Total,
		Page:       page.Page,
		PageSize:   page.PageSize,
		TotalCents: page.TotalCents,
	}
}
