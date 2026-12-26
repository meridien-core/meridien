package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/analytics"
	"github.com/meridien-engine/meridien-desktop/internal/customer"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/dto"
	"github.com/meridien-engine/meridien-desktop/internal/erp"
	"github.com/meridien-engine/meridien-desktop/internal/export"
	"github.com/meridien-engine/meridien-desktop/internal/inventory"
	"github.com/meridien-engine/meridien-desktop/internal/store"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

const appVersion = "0.1.0"

// App is the Wails-bound facade. Every exported method is callable from the
// frontend via window.go.main.App.<Method>.
type App struct {
	ctx       context.Context
	store     *store.Store
	erp       *erp.Service
	inventory *inventory.Service
	customers *customer.Service
	analytics *analytics.Service
	settings  domain.SettingsRepository
}

// NewApp opens the local SQLite database and wires the service layer.
func NewApp() (*App, error) {
	dbPath, err := defaultDBPath()
	if err != nil {
		return nil, err
	}
	st, err := store.Open(dbPath)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}

	productRepo := store.NewProductRepository(st)
	inventoryRepo := store.NewInventoryRepository(st)
	orderRepo := store.NewOrderRepository(st)
	customerRepo := store.NewCustomerRepository(st)
	addressFieldRepo := store.NewAddressFieldRepository(st)
	analyticsRepo := store.NewAnalyticsRepository(st)
	settingsRepo := store.NewSettingsRepository(st)

	return &App{
		store:     st,
		erp:       erp.NewService(productRepo, orderRepo),
		inventory: inventory.NewService(inventoryRepo),
		customers: customer.NewService(customerRepo, addressFieldRepo),
		analytics: analytics.NewService(analyticsRepo),
		settings:  settingsRepo,
	}, nil
}

func defaultDBPath() (string, error) {
	if path := os.Getenv("MERIDIEN_DB_PATH"); path != "" {
		return path, nil
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("resolve user config directory: %w", err)
	}
	return filepath.Join(dir, "MeridienERP", "meridien.sqlite"), nil
}

func (a *App) Startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) Shutdown(ctx context.Context) {
	if a.store != nil {
		_ = a.store.Close()
	}
}

func (a *App) requireCtx() (context.Context, error) {
	if a.ctx == nil {
		return nil, errors.New("application is not ready")
	}
	return a.ctx, nil
}

// ─── Products ────────────────────────────────────────────────────────────────

func (a *App) ListProducts(query string, includeInactive bool) ([]dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	products, err := a.erp.ListProducts(ctx, query, includeInactive)
	if err != nil {
		return nil, err
	}
	return dto.ProductsFromDomain(products), nil
}

func (a *App) GetProduct(id string) (dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ProductDTO{}, err
	}
	p, err := a.erp.GetProduct(ctx, id)
	if err != nil {
		return dto.ProductDTO{}, err
	}
	return dto.ProductFromDomain(*p), nil
}

func (a *App) CreateProduct(input dto.CreateProductInput) (dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ProductDTO{}, err
	}
	p, err := a.erp.CreateProduct(ctx, &domain.Product{
		Name:        input.Name,
		Description: input.Description,
		IsActive:    input.IsActive,
		Options:     dto.ProductOptionsFromInput(input.Options),
		Variants:    dto.ProductVariantsFromInput(input.Variants),
	})
	if err != nil {
		return dto.ProductDTO{}, err
	}
	return dto.ProductFromDomain(*p), nil
}

func (a *App) UpdateProduct(input dto.UpdateProductInput) (dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ProductDTO{}, err
	}
	p, err := a.erp.UpdateProduct(ctx, &domain.Product{
		ID:          input.ID,
		Name:        input.Name,
		Description: input.Description,
		IsActive:    input.IsActive,
		Options:     dto.ProductOptionsFromInput(input.Options),
		Variants:    dto.ProductVariantsFromInput(input.Variants),
	})
	if err != nil {
		return dto.ProductDTO{}, err
	}
	return dto.ProductFromDomain(*p), nil
}

func (a *App) ArchiveProduct(id string) error {
	ctx, err := a.requireCtx()
	if err != nil {
		return err
	}
	return a.erp.ArchiveProduct(ctx, id)
}

// ─── Inventory ───────────────────────────────────────────────────────────────

func (a *App) ListInventory(query string, includeInactive bool) ([]dto.InventoryItemDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	items, err := a.inventory.List(ctx, query, includeInactive)
	if err != nil {
		return nil, err
	}
	return dto.InventoryItemsFromDomain(items), nil
}

func (a *App) AdjustVariantStock(variantID string, delta int, reason, note string) (dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ProductDTO{}, err
	}
	p, err := a.inventory.AdjustVariantStock(ctx, variantID, delta, reason, note)
	if err != nil {
		return dto.ProductDTO{}, err
	}
	return dto.ProductFromDomain(*p), nil
}

func (a *App) ListStockMovements(variantID string, limit int) ([]dto.StockMovementDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	movements, err := a.inventory.ListStockMovements(ctx, variantID, limit)
	if err != nil {
		return nil, err
	}
	return dto.StockMovementsFromDomain(movements), nil
}

func (a *App) SearchStockMovements(filter dto.StockMovementFilterInput) ([]dto.StockMovementDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	movements, err := a.inventory.SearchMovements(ctx, dto.StockMovementFilterFromInput(filter))
	if err != nil {
		return nil, err
	}
	return dto.StockMovementsFromDomain(movements), nil
}

// ─── Orders ──────────────────────────────────────────────────────────────────

func (a *App) ListOrders(query, status string, limit, offset int) (dto.OrderPageDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderPageDTO{}, err
	}
	orders, total, err := a.erp.ListOrders(ctx, query, status, limit, offset)
	if err != nil {
		return dto.OrderPageDTO{}, err
	}
	return dto.OrderPageDTO{Orders: dto.OrdersFromDomain(orders), Total: total}, nil
}

func (a *App) GetOrder(id string) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, err
	}
	order, err := a.erp.GetOrder(ctx, id)
	if err != nil {
		return dto.OrderDTO{}, err
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) PlaceOrder(input dto.PlaceOrderInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, err
	}
	lines := make([]domain.OrderLine, 0, len(input.Lines))
	for _, line := range input.Lines {
		lines = append(lines, domain.OrderLine{SKU: line.SKU, Quantity: line.Quantity})
	}
	order, err := a.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID:       input.CustomerID,
		Notes:            input.Notes,
		Lines:            lines,
		DeliveryAddress:  dto.OrderAddressRequestFromInput(input.DeliveryAddress),
		DeliveryFeeCents: input.DeliveryFeeCents,
	})
	if err != nil {
		return dto.OrderDTO{}, err
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderItems(id string, items []dto.OrderItemInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, err
	}
	updates := make([]domain.OrderItemUpdate, 0, len(items))
	for _, item := range items {
		updates = append(updates, domain.OrderItemUpdate{
			ItemID:   item.ItemID,
			SKU:      item.SKU,
			Quantity: item.Quantity,
		})
	}
	order, err := a.erp.UpdateOrderItems(ctx, id, updates)
	if err != nil {
		return dto.OrderDTO{}, err
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderStatus(id, status string) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, err
	}
	order, err := a.erp.UpdateOrderStatus(ctx, id, domain.OrderStatus(status))
	if err != nil {
		return dto.OrderDTO{}, err
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderCustomer(id, customerID string) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, err
	}
	order, err := a.erp.UpdateOrderCustomer(ctx, id, customerID)
	if err != nil {
		return dto.OrderDTO{}, err
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderAddress(id string, input dto.OrderAddressInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, err
	}
	order, err := a.erp.UpdateOrderAddress(ctx, id, dto.OrderAddressRequestFromInput(&input))
	if err != nil {
		return dto.OrderDTO{}, err
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) ClearOrderAddress(id string) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, err
	}
	order, err := a.erp.UpdateOrderAddress(ctx, id, nil)
	if err != nil {
		return dto.OrderDTO{}, err
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderDeliveryFee(id string, deliveryFeeCents int64) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, err
	}
	order, err := a.erp.UpdateOrderDeliveryFee(ctx, id, deliveryFeeCents)
	if err != nil {
		return dto.OrderDTO{}, err
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) ListOrdersByCustomer(customerID string) ([]dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	orders, err := a.erp.ListOrdersByCustomer(ctx, customerID)
	if err != nil {
		return nil, err
	}
	return dto.OrdersFromDomain(orders), nil
}

// ─── Customers ───────────────────────────────────────────────────────────────

func (a *App) ListCustomers(query string) ([]dto.CustomerDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	customers, err := a.customers.List(ctx, query)
	if err != nil {
		return nil, err
	}
	return dto.CustomersFromDomain(customers), nil
}

func (a *App) CreateCustomer(input dto.CustomerInput) (dto.CustomerDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.CustomerDTO{}, err
	}
	c, err := a.customers.Create(ctx, &domain.Customer{
		Type:      domain.CustomerType(input.Type),
		Name:      input.Name,
		Phone:     input.Phone,
		Phone2:    input.Phone2,
		Email:     input.Email,
		Notes:     input.Notes,
		Addresses: dto.AddressesFromInput(input.Addresses),
	})
	if err != nil {
		return dto.CustomerDTO{}, err
	}
	return dto.CustomerFromDomain(*c), nil
}

func (a *App) UpdateCustomer(input dto.UpdateCustomerInput) (dto.CustomerDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.CustomerDTO{}, err
	}
	c, err := a.customers.Update(ctx, &domain.Customer{
		ID:        input.ID,
		Type:      domain.CustomerType(input.Type),
		Name:      input.Name,
		Phone:     input.Phone,
		Phone2:    input.Phone2,
		Email:     input.Email,
		Notes:     input.Notes,
		Addresses: dto.AddressesFromInput(input.Addresses),
	})
	if err != nil {
		return dto.CustomerDTO{}, err
	}
	return dto.CustomerFromDomain(*c), nil
}

// ─── Address fields ──────────────────────────────────────────────────────────

func (a *App) ListAddressFields() ([]dto.AddressFieldDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	fields, err := a.customers.ListAddressFields(ctx)
	if err != nil {
		return nil, err
	}
	return dto.AddressFieldsFromDomain(fields), nil
}

func (a *App) CreateAddressField(input dto.AddressFieldInput) (dto.AddressFieldDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.AddressFieldDTO{}, err
	}
	f, err := a.customers.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name:      input.Name,
		FieldType: domain.AddressFieldType(input.FieldType),
		Required:  input.Required,
		Enabled:   input.Enabled,
		Options:   input.Options,
	})
	if err != nil {
		return dto.AddressFieldDTO{}, err
	}
	return dto.AddressFieldFromDomain(*f), nil
}

func (a *App) UpdateAddressField(input dto.UpdateAddressFieldInput) (dto.AddressFieldDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.AddressFieldDTO{}, err
	}
	f, err := a.customers.UpdateAddressField(ctx, &domain.AddressFieldDefinition{
		ID:        input.ID,
		Name:      input.Name,
		FieldType: domain.AddressFieldType(input.FieldType),
		Required:  input.Required,
		Enabled:   input.Enabled,
		Options:   input.Options,
	})
	if err != nil {
		return dto.AddressFieldDTO{}, err
	}
	return dto.AddressFieldFromDomain(*f), nil
}

func (a *App) RemoveAddressField(id string) (bool, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return false, err
	}
	return a.customers.RemoveAddressField(ctx, id)
}

func (a *App) ReorderAddressFields(ids []string) error {
	ctx, err := a.requireCtx()
	if err != nil {
		return err
	}
	return a.customers.ReorderAddressFields(ctx, ids)
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

func (a *App) GetOverview() (dto.OverviewDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OverviewDTO{}, err
	}
	settings, err := a.settings.Get(ctx)
	if err != nil {
		return dto.OverviewDTO{}, err
	}
	overview, err := a.analytics.Overview(ctx, settings.LowStockThreshold)
	if err != nil {
		return dto.OverviewDTO{}, err
	}
	return dto.OverviewFromDomain(*overview), nil
}

func (a *App) GetRevenueSeries(days int) ([]dto.RevenuePointDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	series, err := a.analytics.RevenueSeries(ctx, days)
	if err != nil {
		return nil, err
	}
	out := make([]dto.RevenuePointDTO, 0, len(series))
	for _, p := range series {
		out = append(out, dto.RevenuePointDTO{
			Date:         p.Date,
			RevenueCents: p.RevenueCents,
			OrderCount:   p.OrderCount,
		})
	}
	return out, nil
}

func (a *App) GetLowStock(threshold int) ([]dto.LowStockItemDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, err
	}
	if threshold <= 0 {
		settings, err := a.settings.Get(ctx)
		if err != nil {
			return nil, err
		}
		threshold = settings.LowStockThreshold
	}
	items, err := a.analytics.LowStock(ctx, threshold)
	if err != nil {
		return nil, err
	}
	return dto.LowStockItemsFromDomain(items), nil
}

// ─── Settings & data ─────────────────────────────────────────────────────────

func (a *App) GetSettings() (dto.SettingsDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.SettingsDTO{}, err
	}
	settings, err := a.settings.Get(ctx)
	if err != nil {
		return dto.SettingsDTO{}, err
	}
	return dto.SettingsFromDomain(*settings), nil
}

func (a *App) SaveSettings(input dto.SettingsInput) (dto.SettingsDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.SettingsDTO{}, err
	}
	settings, err := a.settings.Save(ctx, &domain.Settings{
		BusinessName:      input.BusinessName,
		Currency:          input.Currency,
		LowStockThreshold: input.LowStockThreshold,
	})
	if err != nil {
		return dto.SettingsDTO{}, err
	}
	return dto.SettingsFromDomain(*settings), nil
}

func (a *App) GetDatabaseInfo() (dto.DatabaseInfoDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.DatabaseInfoDTO{}, err
	}
	_ = ctx
	size, err := a.store.SizeBytes()
	if err != nil {
		return dto.DatabaseInfoDTO{}, err
	}
	return dto.DatabaseInfoDTO{Path: a.store.Path(), SizeBytes: size}, nil
}

func (a *App) BackupDatabase() (string, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return "", err
	}
	dest, err := wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{
		Title:           "Backup Meridien ERP database",
		DefaultFilename: fmt.Sprintf("meridien-backup-%s.sqlite", time.Now().Format("20060102-150405")),
		Filters: []wailsruntime.FileFilter{
			{DisplayName: "SQLite database (*.sqlite)", Pattern: "*.sqlite"},
		},
	})
	if err != nil {
		return "", err
	}
	if dest == "" {
		return "", nil // user cancelled
	}
	if err := a.store.BackupTo(ctx, dest); err != nil {
		return "", err
	}
	return dest, nil
}

func (a *App) ExportOrdersCSV() (string, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return "", err
	}
	settings, err := a.settings.Get(ctx)
	if err != nil {
		return "", err
	}

	all := make([]domain.Order, 0)
	for offset := 0; ; {
		page, total, err := a.erp.ListOrders(ctx, "", "", 200, offset)
		if err != nil {
			return "", err
		}
		all = append(all, page...)
		offset += len(page)
		if len(page) < 200 || len(all) >= total {
			break
		}
	}

	data, err := export.OrdersCSV(all, settings.Currency)
	if err != nil {
		return "", err
	}

	dest, err := wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{
		Title:           "Export orders to CSV",
		DefaultFilename: fmt.Sprintf("meridien-orders-%s.csv", time.Now().Format("20060102-150405")),
		Filters: []wailsruntime.FileFilter{
			{DisplayName: "CSV file (*.csv)", Pattern: "*.csv"},
		},
	})
	if err != nil {
		return "", err
	}
	if dest == "" {
		return "", nil // user cancelled
	}
	if err := os.WriteFile(dest, data, 0o644); err != nil {
		return "", fmt.Errorf("write CSV export: %w", err)
	}
	return dest, nil
}

func (a *App) GetAppVersion() string {
	return appVersion
}
