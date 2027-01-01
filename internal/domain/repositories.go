package domain

import "context"

type ProductRepository interface {
	List(ctx context.Context, query string, includeInactive bool) ([]Product, error)
	GetByID(ctx context.Context, id string) (*Product, error)
	Create(ctx context.Context, p *Product) (*Product, error)
	Update(ctx context.Context, p *Product) (*Product, error)
	Archive(ctx context.Context, id string) error
}

// InventoryRepository owns stock balances, adjustments and the immutable stock
// movement ledger. Catalog metadata and pricing stay in ProductRepository.
type InventoryRepository interface {
	ListInventory(ctx context.Context, query string, includeInactive bool) ([]InventoryItem, error)
	AdjustVariantStock(ctx context.Context, variantID string, delta int, reason, note string) (*Product, error)
	ListStockMovements(ctx context.Context, variantID string, limit int) ([]StockMovement, error)
	ListMovements(ctx context.Context, filter StockMovementFilter) ([]StockMovement, error)
}

type OrderRepository interface {
	List(ctx context.Context, query, status string, limit, offset int) ([]Order, int, error)
	GetByID(ctx context.Context, id string) (*Order, error)
	ListByCustomer(ctx context.Context, customerID string) ([]Order, error)
	ListReadyToShip(ctx context.Context) ([]Order, error)
	ListAwaitingSettlement(ctx context.Context) ([]Order, error)
	ListShippingQueue(ctx context.Context, filter ShippingQueueFilter) (ShippingQueuePage, error)
	ListSettlementQueue(ctx context.Context, filter SettlementQueueFilter) (SettlementQueuePage, error)
	PlaceOrder(ctx context.Context, cmd PlaceOrderCommand) (*Order, error)
	UpdateItems(ctx context.Context, id string, items []OrderItemUpdate) (*Order, error)
	UpdateStatus(ctx context.Context, id string, status OrderStatus) (*Order, error)
	SetCustomer(ctx context.Context, orderID, customerID string) (*Order, error)
	SetAddress(ctx context.Context, orderID string, req *OrderAddressRequest) (*Order, error)
	SetDeliveryFee(ctx context.Context, orderID string, feeCents int64) (*Order, error)
	SetShipment(ctx context.Context, shipment *OrderShipment) (*Order, error)
	UpdateShipmentDetails(ctx context.Context, orderID, trackingNumber string, actualCostCents *int64) (*Order, error)
	RecordShipmentEvent(ctx context.Context, orderID, status, note string) (*Order, error)
	SetPayment(ctx context.Context, orderID, method, status string) (*Order, error)
	SettleCOD(ctx context.Context, orderID string) (*Order, error)
}

// ReconciliationRepository is the persistence boundary for bulk courier
// reconciliation imports. It is independent of Wails so a future CLI can call
// the same service methods.
type ReconciliationRepository interface {
	GetByID(ctx context.Context, id string) (*Order, error)
	FindOrdersByTracking(ctx context.Context, tracking string) ([]Order, error)
	LatestImportByHash(ctx context.Context, sha256 string) (*ShippingImportBatchSummary, error)
	ApplyShippingImport(ctx context.Context, cmd ShippingImportApplyBatch) (*ShippingImportApplyResult, error)
}

type CustomerRepository interface {
	List(ctx context.Context, query string) ([]Customer, error)
	GetByID(ctx context.Context, id string) (*Customer, error)
	Create(ctx context.Context, c *Customer) (*Customer, error)
	Update(ctx context.Context, c *Customer) (*Customer, error)
}

type AddressFieldRepository interface {
	List(ctx context.Context) ([]AddressFieldDefinition, error)
	GetByID(ctx context.Context, id string) (*AddressFieldDefinition, error)
	Create(ctx context.Context, f *AddressFieldDefinition) (*AddressFieldDefinition, error)
	Update(ctx context.Context, f *AddressFieldDefinition) (*AddressFieldDefinition, error)
	Remove(ctx context.Context, id string) (deleted bool, err error)
	HasValues(ctx context.Context, id string) (bool, error)
	Reorder(ctx context.Context, ids []string) error
}

type AnalyticsRepository interface {
	Overview(ctx context.Context, lowStockThreshold int) (*Overview, error)
	RevenueSeries(ctx context.Context, days int) ([]RevenuePoint, error)
	LowStock(ctx context.Context, threshold int) ([]LowStockItem, error)
}

type SettingsRepository interface {
	Get(ctx context.Context) (*Settings, error)
	Save(ctx context.Context, s *Settings) (*Settings, error)
}
