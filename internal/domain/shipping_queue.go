package domain

// ShippingQueueView selects one virtual tab of the Shipping workspace.
type ShippingQueueView string

const (
	ShippingViewNeeds   ShippingQueueView = "needs"
	ShippingViewReady   ShippingQueueView = "ready"
	ShippingViewShipped ShippingQueueView = "shipped"
	ShippingViewAll     ShippingQueueView = "all"
)

// ShippingQueueFilter is the server-side query contract for the Shipping queue.
type ShippingQueueFilter struct {
	View     ShippingQueueView
	Query    string
	Page     int
	PageSize int
}

// ShippingQueueCounts holds authoritative per-tab totals for a search query.
type ShippingQueueCounts struct {
	Needs   int
	Ready   int
	Shipped int
	All     int
}

// ShippingQueuePage is one deterministic page of Shipping queue orders.
type ShippingQueuePage struct {
	Orders   []Order
	Total    int
	Page     int
	PageSize int
	Counts   ShippingQueueCounts
}

// SettlementQueueFilter is the server-side query contract for the COD
// awaiting-settlement card.
type SettlementQueueFilter struct {
	Query    string
	Page     int
	PageSize int
}

// SettlementQueuePage is one deterministic page of unsettled COD orders.
type SettlementQueuePage struct {
	Orders     []Order
	Total      int
	Page       int
	PageSize   int
	TotalCents int64
}
