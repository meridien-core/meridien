package domain

import "time"

// ShippingProvider is a locally managed shipping company entry. A provider is
// either backed by a frozen carrier zoning dataset or by the canonical country
// geographic map until a dataset is imported.
type ShippingProvider struct {
	Code              string
	NameEn            string
	NameAr            string
	IsActive          bool
	IsBuiltin         bool
	UseDefaultMap     bool
	DefaultPriceCents int64
	IsDefault         bool
	Dataset           *ShippingDataset
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

// ShippingDataset is the metadata for one frozen carrier coverage snapshot.
type ShippingDataset struct {
	ProviderCode string
	Version      string
	Kind         string
	Partial      bool
	IsBuiltin    bool
	SourceJSON   string
	LicenseNote  string
	RegionCount  int
	CityCount    int
	AreaCount    int
	ImportedAt   time.Time
}

// ShippingRegion is a provider governorate/region entry.
type ShippingRegion struct {
	ExternalID string
	NameEn     string
	NameAr     string
	ZoneCount  int
	AreaCount  int
	SortOrder  int
}

// ShippingZone is the level-2 pricing/destination unit (Bosta Zone, ABS City,
// or canonical city/markaz when the provider uses the default map).
type ShippingZone struct {
	ExternalID        string
	RegionExternalID  string
	NameEn            string
	NameAr            string
	AreaCount         int
	DefaultPriceCents int64
	PriceCents        int64
	HasOverride       bool
	SortOrder         int
}

// ShippingArea is the level-3 destination unit (carrier district/area).
type ShippingArea struct {
	ExternalID       string
	ZoneExternalID   string
	NameEn           string
	NameAr           string
	PickupAvailable  *bool
	DropoffAvailable *bool
	SortOrder        int
}

// ResolvedShippingDestination is a validated carrier destination with its
// effective zone price.
type ResolvedShippingDestination struct {
	ProviderCode   string
	ProviderName   string
	ProviderNameAr string
	RegionID       string
	RegionName     string
	RegionNameAr   string
	ZoneID         string
	ZoneName       string
	ZoneNameAr     string
	AreaID         string
	AreaName       string
	AreaNameAr     string
	PriceCents     int64
}

// Customer-facing shipping resolution choices. The order delivery fee and
// future accounting carrier cost are intentionally separate.
const (
	ShippingMethodFree  = "free"
	ShippingMethodFixed = "fixed"
)

// ShippingAddressResolution previews how an order address matches a carrier's
// frozen destination hierarchy. Matched fields are filled automatically; the
// UI only asks for missing, ambiguous or corrected fields.
type ShippingAddressResolution struct {
	ProviderCode   string
	ProviderName   string
	ProviderNameAr string
	RegionID       string
	RegionName     string
	RegionNameAr   string
	RegionMatched  bool
	ZoneID         string
	ZoneName       string
	ZoneNameAr     string
	ZoneMatched    bool
	AreaID         string
	AreaName       string
	AreaNameAr     string
	AreaMatched    bool
	PriceCents     int64
	HasPrice       bool
}

// Shipment event statuses written to the append-only fulfillment timeline.
// Order status remains the authoritative state; these events add carrier
// progress detail such as in-transit scans and failed delivery attempts.
const (
	ShipmentEventPrepared       = "prepared"
	ShipmentEventShipped        = "shipped"
	ShipmentEventInTransit      = "in_transit"
	ShipmentEventOutForDelivery = "out_for_delivery"
	ShipmentEventDelivered      = "delivered"
	ShipmentEventFailedAttempt  = "failed_attempt"
	ShipmentEventReturned       = "returned"
)

// ValidShipmentEventStatus reports whether status is a supported manual
// shipment event. Prepared/shipped/delivered/returned are normally written by
// order lifecycle actions; manual events cover carrier progress updates.
func ValidShipmentEventStatus(status string) bool {
	switch status {
	case ShipmentEventPrepared, ShipmentEventShipped, ShipmentEventInTransit,
		ShipmentEventOutForDelivery, ShipmentEventDelivered,
		ShipmentEventFailedAttempt, ShipmentEventReturned:
		return true
	default:
		return false
	}
}

// ShipmentEvent is one immutable entry in an order's shipment timeline.
type ShipmentEvent struct {
	ID         string
	ShipmentID string
	OrderID    string
	Status     string
	Note       string
	Source     string
	SourceRef  string
	CreatedAt  time.Time
}

// OrderShipment is the frozen shipping assignment for an order. It stores the
// carrier destination, carrier zone cost snapshot and a full address snapshot
// so later dataset/address/price changes never rewrite historical shipments.
// CostCents is internal carrier cost, separate from the order delivery fee.
// ActualCostCents optionally records the final courier charge when it differs
// from the frozen zone estimate.
type OrderShipment struct {
	ID              string
	OrderID         string
	ProviderCode    string
	ProviderName    string
	RegionID        string
	RegionName      string
	RegionNameAr    string
	ZoneID          string
	ZoneName        string
	ZoneNameAr      string
	AreaID          string
	AreaName        string
	AreaNameAr      string
	CostCents       int64
	ActualCostCents *int64
	TrackingNumber  string
	Address         OrderAddress
	ResolvedAt      time.Time
	CreatedAt       time.Time
	UpdatedAt       time.Time
	Events          []ShipmentEvent
}

// EffectiveCostCents returns the final carrier cost when recorded, falling
// back to the frozen zone cost snapshot before an actual charge is entered.
func (s *OrderShipment) EffectiveCostCents() int64 {
	if s == nil {
		return 0
	}
	if s.ActualCostCents != nil {
		return *s.ActualCostCents
	}
	return s.CostCents
}

// ShippingImportArea is one area/district row in a normalized dataset import.
type ShippingImportArea struct {
	ExternalID       string
	NameEn           string
	NameAr           string
	PickupAvailable  *bool
	DropoffAvailable *bool
}

// ShippingImportCity is one city/zone row in a normalized dataset import.
type ShippingImportCity struct {
	ExternalID string
	NameEn     string
	NameAr     string
	Areas      []ShippingImportArea
}

// ShippingImportRegion is one region row in a normalized dataset import.
type ShippingImportRegion struct {
	ExternalID string
	NameEn     string
	NameAr     string
	Cities     []ShippingImportCity
}

// ShippingImport is a fully validated frozen carrier dataset ready to store.
type ShippingImport struct {
	Dataset ShippingDataset
	Regions []ShippingImportRegion
}

// OrderStatusSkip reports one order that was intentionally left unchanged by
// a bulk status action.
type OrderStatusSkip struct {
	OrderID string
	Reason  string
}
