package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/analytics"
	"github.com/meridien-engine/meridien-desktop/internal/customer"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/dto"
	"github.com/meridien-engine/meridien-desktop/internal/erp"
	"github.com/meridien-engine/meridien-desktop/internal/export"
	"github.com/meridien-engine/meridien-desktop/internal/inventory"
	reconcilepkg "github.com/meridien-engine/meridien-desktop/internal/reconcile"
	shippingpkg "github.com/meridien-engine/meridien-desktop/internal/shipping"
	"github.com/meridien-engine/meridien-desktop/internal/store"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// appVersion is overridden at release time via -ldflags "-X main.appVersion=...".
var appVersion = "0.3.0"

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
	countries *store.CountryPackRepository
	shipping  *shippingpkg.Service
	reconcile *reconcilepkg.Service
}

// NewApp opens the local SQLite database and wires the service layer.
func NewApp() (*App, error) {
	dbPath, err := defaultDBPath()
	if err != nil {
		return nil, domain.Encode(err)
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
	countryRepo := store.NewCountryPackRepository(st)
	shippingRepo := store.NewShippingRepository(st)
	shippingSvc := shippingpkg.NewService(shippingRepo, countryRepo)
	if err := shippingSvc.EnsureBuiltinDatasets(context.Background()); err != nil {
		_ = st.Close()
		return nil, fmt.Errorf("seed built-in shipping datasets: %w", err)
	}
	erpSvc := erp.NewService(productRepo, orderRepo)

	return &App{
		store:     st,
		erp:       erpSvc,
		inventory: inventory.NewService(inventoryRepo),
		customers: customer.NewService(customerRepo, addressFieldRepo),
		analytics: analytics.NewService(analyticsRepo),
		settings:  settingsRepo,
		countries: countryRepo,
		shipping:  shippingSvc,
		reconcile: reconcilepkg.NewService(orderRepo),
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
	return resolveDBPath(dir)
}

// resolveDBPath returns the Meridien Core database path inside configDir. When
// upgrading from Meridien ERP, an existing database (and its WAL sidecars) is
// moved once into the new MeridienCore directory so existing data is preserved.
func resolveDBPath(configDir string) (string, error) {
	newDir := filepath.Join(configDir, "MeridienCore")
	newPath := filepath.Join(newDir, "meridien.sqlite")
	legacyPath := filepath.Join(configDir, "MeridienERP", "meridien.sqlite")

	if _, err := os.Stat(newPath); err == nil {
		return newPath, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("inspect database path: %w", err)
	}

	legacyInfo, err := os.Stat(legacyPath)
	if errors.Is(err, os.ErrNotExist) {
		return newPath, nil
	}
	if err != nil {
		return "", fmt.Errorf("inspect legacy database path: %w", err)
	}
	if legacyInfo.IsDir() {
		return "", fmt.Errorf("legacy database path is a directory: %s", legacyPath)
	}
	if err := os.MkdirAll(newDir, 0o755); err != nil {
		return "", fmt.Errorf("create database directory: %w", err)
	}
	files := make([]legacyDBFile, 0, 3)
	for _, suffix := range []string{"", "-wal", "-shm"} {
		src := legacyPath + suffix
		if _, err := os.Stat(src); errors.Is(err, os.ErrNotExist) {
			continue
		} else if err != nil {
			return "", fmt.Errorf("inspect legacy database file: %w", err)
		}
		dst := newPath + suffix
		if _, err := os.Stat(dst); err == nil {
			return "", fmt.Errorf("migrate legacy database: destination %s already exists", dst)
		} else if !errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("inspect database migration destination: %w", err)
		}
		files = append(files, legacyDBFile{src: src, dst: dst})
	}
	if err := moveLegacyDBFiles(files, os.Rename); err != nil {
		return "", err
	}
	return newPath, nil
}

type legacyDBFile struct {
	src string
	dst string
}

// moveLegacyDBFiles moves the main database and its WAL/SHM sidecars as a
// group and rolls back any completed moves if a later move fails.
func moveLegacyDBFiles(files []legacyDBFile, rename func(string, string) error) error {
	moved := make([]legacyDBFile, 0, len(files))
	for _, file := range files {
		if err := rename(file.src, file.dst); err != nil {
			rollbackErrs := make([]string, 0)
			for i := len(moved) - 1; i >= 0; i-- {
				if rerr := rename(moved[i].dst, moved[i].src); rerr != nil {
					rollbackErrs = append(rollbackErrs, rerr.Error())
				}
			}
			if len(rollbackErrs) > 0 {
				return fmt.Errorf("migrate legacy database file: %w (rollback failed: %s)", err, strings.Join(rollbackErrs, "; "))
			}
			return fmt.Errorf("migrate legacy database file: %w", err)
		}
		moved = append(moved, file)
	}
	return nil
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
		return nil, domain.Encode(err)
	}
	products, err := a.erp.ListProducts(ctx, query, includeInactive)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.ProductsFromDomain(products), nil
}

func (a *App) GetProduct(id string) (dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ProductDTO{}, domain.Encode(err)
	}
	p, err := a.erp.GetProduct(ctx, id)
	if err != nil {
		return dto.ProductDTO{}, domain.Encode(err)
	}
	return dto.ProductFromDomain(*p), nil
}

func (a *App) CreateProduct(input dto.CreateProductInput) (dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ProductDTO{}, domain.Encode(err)
	}
	p, err := a.erp.CreateProduct(ctx, &domain.Product{
		Name:        input.Name,
		Description: input.Description,
		IsActive:    input.IsActive,
		Options:     dto.ProductOptionsFromInput(input.Options),
		Variants:    dto.ProductVariantsFromInput(input.Variants),
	})
	if err != nil {
		return dto.ProductDTO{}, domain.Encode(err)
	}
	return dto.ProductFromDomain(*p), nil
}

func (a *App) UpdateProduct(input dto.UpdateProductInput) (dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ProductDTO{}, domain.Encode(err)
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
		return dto.ProductDTO{}, domain.Encode(err)
	}
	return dto.ProductFromDomain(*p), nil
}

func (a *App) ArchiveProduct(id string) error {
	ctx, err := a.requireCtx()
	if err != nil {
		return domain.Encode(err)
	}
	err = a.erp.ArchiveProduct(ctx, id)
	return domain.Encode(err)
}

// ─── Inventory ───────────────────────────────────────────────────────────────

func (a *App) ListInventory(query string, includeInactive bool) ([]dto.InventoryItemDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	items, err := a.inventory.List(ctx, query, includeInactive)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.InventoryItemsFromDomain(items), nil
}

func (a *App) AdjustVariantStock(variantID string, delta int, reason, note string) (dto.ProductDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ProductDTO{}, domain.Encode(err)
	}
	p, err := a.inventory.AdjustVariantStock(ctx, variantID, delta, reason, note)
	if err != nil {
		return dto.ProductDTO{}, domain.Encode(err)
	}
	return dto.ProductFromDomain(*p), nil
}

func (a *App) ListStockMovements(variantID string, limit int) ([]dto.StockMovementDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	movements, err := a.inventory.ListStockMovements(ctx, variantID, limit)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.StockMovementsFromDomain(movements), nil
}

func (a *App) SearchStockMovements(filter dto.StockMovementFilterInput) ([]dto.StockMovementDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	movements, err := a.inventory.SearchMovements(ctx, dto.StockMovementFilterFromInput(filter))
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.StockMovementsFromDomain(movements), nil
}

// ─── Orders ──────────────────────────────────────────────────────────────────

func (a *App) ListOrders(query, status string, limit, offset int) (dto.OrderPageDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderPageDTO{}, domain.Encode(err)
	}
	orders, total, err := a.erp.ListOrders(ctx, query, status, limit, offset)
	if err != nil {
		return dto.OrderPageDTO{}, domain.Encode(err)
	}
	return dto.OrderPageDTO{Orders: dto.OrdersFromDomain(orders), Total: total}, nil
}

func (a *App) GetOrder(id string) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.GetOrder(ctx, id)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) PlaceOrder(input dto.PlaceOrderInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	lines := make([]domain.OrderLine, 0, len(input.Lines))
	for _, line := range input.Lines {
		lines = append(lines, domain.OrderLine{SKU: line.SKU, Quantity: line.Quantity})
	}
	order, err := a.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID:           input.CustomerID,
		Notes:                input.Notes,
		PaymentMethod:        input.PaymentMethod,
		PaymentStatus:        input.PaymentStatus,
		Lines:                lines,
		DeliveryAddress:      dto.OrderAddressRequestFromInput(input.DeliveryAddress),
		DeliveryFeeCents:     input.DeliveryFeeCents,
		ShippingMethod:       input.ShippingMethod,
		ShippingProviderCode: input.ShippingProviderCode,
		ShippingRegionID:     input.ShippingRegionID,
		ShippingZoneID:       input.ShippingZoneID,
		ShippingAreaID:       input.ShippingAreaID,
	})
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderItems(id string, items []dto.OrderItemInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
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
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderStatus(id, status string) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.UpdateOrderStatus(ctx, id, domain.OrderStatus(status))
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

// UpdateOrdersStatus applies one lifecycle action to several orders and
// returns per-order skip reasons for selections that were not eligible.
func (a *App) UpdateOrdersStatus(ids []string, status string) (dto.UpdateOrdersStatusResultDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.UpdateOrdersStatusResultDTO{}, domain.Encode(err)
	}
	updated, skipped, err := a.erp.UpdateOrdersStatus(ctx, ids, domain.OrderStatus(status))
	if err != nil {
		return dto.UpdateOrdersStatusResultDTO{}, domain.Encode(err)
	}
	result := dto.UpdateOrdersStatusResultDTO{
		Updated: dto.OrdersFromDomain(updated),
		Skipped: make([]dto.SkippedOrderStatusDTO, 0, len(skipped)),
	}
	for _, item := range skipped {
		result.Skipped = append(result.Skipped, dto.SkippedOrderStatusDTO{
			OrderID: item.OrderID,
			Reason:  item.Reason,
		})
	}
	return result, nil
}

func (a *App) UpdateOrderCustomer(id, customerID string) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.UpdateOrderCustomer(ctx, id, customerID)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderAddress(id string, input dto.OrderAddressInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.UpdateOrderAddress(ctx, id, dto.OrderAddressRequestFromInput(&input))
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) ClearOrderAddress(id string) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.UpdateOrderAddress(ctx, id, nil)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) UpdateOrderDeliveryFee(id string, deliveryFeeCents int64) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.UpdateOrderDeliveryFee(ctx, id, deliveryFeeCents)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

func (a *App) ListOrdersByCustomer(customerID string) ([]dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	orders, err := a.erp.ListOrdersByCustomer(ctx, customerID)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.OrdersFromDomain(orders), nil
}

// ─── Customers ───────────────────────────────────────────────────────────────

func (a *App) ListCustomers(query string) ([]dto.CustomerDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	customers, err := a.customers.List(ctx, query)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.CustomersFromDomain(customers), nil
}

func (a *App) CreateCustomer(input dto.CustomerInput) (dto.CustomerDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.CustomerDTO{}, domain.Encode(err)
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
		return dto.CustomerDTO{}, domain.Encode(err)
	}
	return dto.CustomerFromDomain(*c), nil
}

func (a *App) UpdateCustomer(input dto.UpdateCustomerInput) (dto.CustomerDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.CustomerDTO{}, domain.Encode(err)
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
		return dto.CustomerDTO{}, domain.Encode(err)
	}
	return dto.CustomerFromDomain(*c), nil
}

// ─── Address fields ──────────────────────────────────────────────────────────

func (a *App) ListAddressFields() ([]dto.AddressFieldDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	fields, err := a.customers.ListAddressFields(ctx)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.AddressFieldsFromDomain(fields), nil
}

func (a *App) CreateAddressField(input dto.AddressFieldInput) (dto.AddressFieldDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.AddressFieldDTO{}, domain.Encode(err)
	}
	f, err := a.customers.CreateAddressField(ctx, &domain.AddressFieldDefinition{
		Name:      input.Name,
		FieldType: domain.AddressFieldType(input.FieldType),
		Required:  input.Required,
		Enabled:   input.Enabled,
		Options:   input.Options,
	})
	if err != nil {
		return dto.AddressFieldDTO{}, domain.Encode(err)
	}
	return dto.AddressFieldFromDomain(*f), nil
}

func (a *App) UpdateAddressField(input dto.UpdateAddressFieldInput) (dto.AddressFieldDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.AddressFieldDTO{}, domain.Encode(err)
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
		return dto.AddressFieldDTO{}, domain.Encode(err)
	}
	return dto.AddressFieldFromDomain(*f), nil
}

func (a *App) RemoveAddressField(id string) (bool, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return false, domain.Encode(err)
	}
	removed, err := a.customers.RemoveAddressField(ctx, id)
	return removed, domain.Encode(err)
}

func (a *App) ReorderAddressFields(ids []string) error {
	ctx, err := a.requireCtx()
	if err != nil {
		return domain.Encode(err)
	}
	err = a.customers.ReorderAddressFields(ctx, ids)
	return domain.Encode(err)
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

func (a *App) GetOverview() (dto.OverviewDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OverviewDTO{}, domain.Encode(err)
	}
	settings, err := a.settings.Get(ctx)
	if err != nil {
		return dto.OverviewDTO{}, domain.Encode(err)
	}
	overview, err := a.analytics.Overview(ctx, settings.LowStockThreshold)
	if err != nil {
		return dto.OverviewDTO{}, domain.Encode(err)
	}
	return dto.OverviewFromDomain(*overview), nil
}

func (a *App) GetRevenueSeries(days int) ([]dto.RevenuePointDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	series, err := a.analytics.RevenueSeries(ctx, days)
	if err != nil {
		return nil, domain.Encode(err)
	}
	out := make([]dto.RevenuePointDTO, 0, len(series))
	for _, p := range series {
		out = append(out, dto.RevenuePointDTO{
			Date:            p.Date,
			GrossSalesCents: p.GrossSalesCents,
			OrderCount:      p.OrderCount,
		})
	}
	return out, nil
}

func (a *App) GetLowStock(threshold int) ([]dto.LowStockItemDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	if threshold <= 0 {
		settings, err := a.settings.Get(ctx)
		if err != nil {
			return nil, domain.Encode(err)
		}
		threshold = settings.LowStockThreshold
	}
	items, err := a.analytics.LowStock(ctx, threshold)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.LowStockItemsFromDomain(items), nil
}

// ─── Settings & data ─────────────────────────────────────────────────────────

func (a *App) GetSettings() (dto.SettingsDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.SettingsDTO{}, domain.Encode(err)
	}
	settings, err := a.settings.Get(ctx)
	if err != nil {
		return dto.SettingsDTO{}, domain.Encode(err)
	}
	return dto.SettingsFromDomain(*settings), nil
}

func (a *App) SaveSettings(input dto.SettingsInput) (dto.SettingsDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.SettingsDTO{}, domain.Encode(err)
	}
	settings, err := a.settings.Save(ctx, &domain.Settings{
		BusinessName:            input.BusinessName,
		Currency:                input.Currency,
		LowStockThreshold:       input.LowStockThreshold,
		BusinessPhone:           input.BusinessPhone,
		BusinessEmail:           input.BusinessEmail,
		BusinessAddress:         input.BusinessAddress,
		TaxRegistrationNumber:   input.TaxRegistrationNumber,
		DefaultDeliveryFeeCents: input.DefaultDeliveryFeeCents,
	})
	if err != nil {
		return dto.SettingsDTO{}, domain.Encode(err)
	}
	return dto.SettingsFromDomain(*settings), nil
}

func (a *App) GetDatabaseInfo() (dto.DatabaseInfoDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.DatabaseInfoDTO{}, domain.Encode(err)
	}
	_ = ctx
	size, err := a.store.SizeBytes()
	if err != nil {
		return dto.DatabaseInfoDTO{}, domain.Encode(err)
	}
	return dto.DatabaseInfoDTO{Path: a.store.Path(), SizeBytes: size}, nil
}

func localizedDialogLabels(language string) (backupTitle, backupFilter, exportTitle, exportFilter string) {
	if language == "ar" {
		return "نسخ قاعدة بيانات Meridien Core احتياطياً", "قاعدة بيانات SQLite (*.sqlite)", "تصدير الطلبات إلى CSV", "ملف CSV (*.csv)"
	}
	return "Backup Meridien Core database", "SQLite database (*.sqlite)", "Export orders to CSV", "CSV file (*.csv)"
}

func (a *App) BackupDatabase(language string) (string, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return "", domain.Encode(err)
	}
	backupTitle, backupFilter, _, _ := localizedDialogLabels(language)
	dest, err := wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{
		Title:           backupTitle,
		DefaultFilename: fmt.Sprintf("meridien-core-backup-%s.sqlite", time.Now().Format("20060102-150405")),
		Filters: []wailsruntime.FileFilter{
			{DisplayName: backupFilter, Pattern: "*.sqlite"},
		},
	})
	if err != nil {
		return "", domain.Encode(err)
	}
	if dest == "" {
		return "", nil // user cancelled
	}
	if err := a.store.BackupTo(ctx, dest); err != nil {
		return "", domain.Encode(err)
	}
	return dest, nil
}

func (a *App) ExportOrdersCSV(language string) (string, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return "", domain.Encode(err)
	}
	settings, err := a.settings.Get(ctx)
	if err != nil {
		return "", domain.Encode(err)
	}

	all := make([]domain.Order, 0)
	for offset := 0; ; {
		page, total, err := a.erp.ListOrders(ctx, "", "", 200, offset)
		if err != nil {
			return "", domain.Encode(err)
		}
		all = append(all, page...)
		offset += len(page)
		if len(page) < 200 || len(all) >= total {
			break
		}
	}

	data, err := export.OrdersCSV(all, settings.Currency)
	if err != nil {
		return "", domain.Encode(err)
	}

	_, _, exportTitle, exportFilter := localizedDialogLabels(language)
	dest, err := wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{
		Title:           exportTitle,
		DefaultFilename: fmt.Sprintf("meridien-core-orders-%s.csv", time.Now().Format("20060102-150405")),
		Filters: []wailsruntime.FileFilter{
			{DisplayName: exportFilter, Pattern: "*.csv"},
		},
	})
	if err != nil {
		return "", domain.Encode(err)
	}
	if dest == "" {
		return "", nil // user cancelled
	}
	if err := writeFileAtomic(dest, data, 0o644); err != nil {
		return "", domain.Encode(fmt.Errorf("write CSV export: %w", err))
	}
	return dest, nil
}

func localizedShippingExportLabels(language, format string) (title, defaultName, filterName, pattern string) {
	if language == "ar" {
		if format == "xlsx" {
			return "تصدير الطلبات الجاهزة للشحن إلى Excel",
				fmt.Sprintf("meridien-core-ready-to-ship-%s.xlsx", time.Now().Format("20060102-150405")),
				"مصنف Excel (*.xlsx)", "*.xlsx"
		}
		return "تصدير الطلبات الجاهزة للشحن إلى CSV",
			fmt.Sprintf("meridien-core-ready-to-ship-%s.csv", time.Now().Format("20060102-150405")),
			"ملف CSV (*.csv)", "*.csv"
	}
	if format == "xlsx" {
		return "Export ready-to-ship orders to Excel",
			fmt.Sprintf("meridien-core-ready-to-ship-%s.xlsx", time.Now().Format("20060102-150405")),
			"Excel workbook (*.xlsx)", "*.xlsx"
	}
	return "Export ready-to-ship orders to CSV",
		fmt.Sprintf("meridien-core-ready-to-ship-%s.csv", time.Now().Format("20060102-150405")),
		"CSV file (*.csv)", "*.csv"
}

// shippingOrdersForExport validates that explicit order IDs are resolved
// processing orders, or loads every ready-to-ship order when no IDs are given.
func (a *App) shippingOrdersForExport(ctx context.Context, orderIDs []string) ([]domain.Order, error) {
	if len(orderIDs) == 0 {
		orders, err := a.erp.ListReadyToShip(ctx)
		if err != nil {
			return nil, err
		}
		if len(orders) == 0 {
			return nil, fmt.Errorf("%w: no ready-to-ship orders to export", domain.ErrInvalidOrder)
		}
		return orders, nil
	}
	orders := make([]domain.Order, 0, len(orderIDs))
	seen := make(map[string]bool, len(orderIDs))
	for _, raw := range orderIDs {
		id := strings.TrimSpace(raw)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		order, err := a.erp.GetOrder(ctx, id)
		if err != nil {
			return nil, err
		}
		if order.Status != domain.OrderStatusProcessing || order.Shipment == nil || order.Shipment.ResolvedAt.IsZero() {
			return nil, fmt.Errorf("%w: order %s is not a resolved processing order", domain.ErrInvalidTransition, id)
		}
		orders = append(orders, *order)
	}
	if len(orders) == 0 {
		return nil, fmt.Errorf("%w: no ready-to-ship orders to export", domain.ErrInvalidOrder)
	}
	return orders, nil
}

// ExportShippingOrders writes a CSV or XLSX ready-to-ship manifest for the
// selected resolved orders, or for all ready-to-ship orders when none are
// selected. Exporting never changes order status.
func (a *App) ExportShippingOrders(orderIDs []string, format, language string) (string, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return "", domain.Encode(err)
	}
	format = strings.ToLower(strings.TrimSpace(format))
	if format != "csv" && format != "xlsx" {
		return "", domain.Encode(fmt.Errorf("%w: unsupported shipping export format %q", domain.ErrInvalidOrder, format))
	}
	settings, err := a.settings.Get(ctx)
	if err != nil {
		return "", domain.Encode(err)
	}
	orders, err := a.shippingOrdersForExport(ctx, orderIDs)
	if err != nil {
		return "", domain.Encode(err)
	}
	var data []byte
	if format == "xlsx" {
		data, err = export.ShippingXLSX(orders, settings.Currency)
	} else {
		data, err = export.ShippingCSV(orders, settings.Currency)
	}
	if err != nil {
		return "", domain.Encode(err)
	}

	title, defaultName, filterName, pattern := localizedShippingExportLabels(language, format)
	dest, err := wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{
		Title:           title,
		DefaultFilename: defaultName,
		Filters: []wailsruntime.FileFilter{
			{DisplayName: filterName, Pattern: pattern},
		},
	})
	if err != nil {
		return "", domain.Encode(err)
	}
	if dest == "" {
		return "", nil // user cancelled
	}
	if err := writeFileAtomic(dest, data, 0o644); err != nil {
		return "", domain.Encode(fmt.Errorf("write %s export: %w", format, err))
	}
	return dest, nil
}

func (a *App) GetAppVersion() string {
	return appVersion
}

// ─── Shipping queue ──────────────────────────────────────────────────────────

// ListShippingQueue returns one server-side page of the Shipping workspace and
// authoritative counts for every tab.
func (a *App) ListShippingQueue(input dto.ShippingQueueQueryInput) (dto.ShippingQueueDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingQueueDTO{}, domain.Encode(err)
	}
	page, err := a.erp.ListShippingQueue(ctx, domain.ShippingQueueFilter{
		View:     domain.ShippingQueueView(input.View),
		Query:    input.Query,
		Page:     input.Page,
		PageSize: input.PageSize,
	})
	if err != nil {
		return dto.ShippingQueueDTO{}, domain.Encode(err)
	}
	return dto.ShippingQueueFromDomain(*page), nil
}

// ListSettlementQueue returns one server-side page of COD orders awaiting
// carrier settlement plus the matching total amount.
func (a *App) ListSettlementQueue(input dto.SettlementQueueQueryInput) (dto.SettlementQueueDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.SettlementQueueDTO{}, domain.Encode(err)
	}
	page, err := a.erp.ListSettlementQueue(ctx, domain.SettlementQueueFilter{
		Query:    input.Query,
		Page:     input.Page,
		PageSize: input.PageSize,
	})
	if err != nil {
		return dto.SettlementQueueDTO{}, domain.Encode(err)
	}
	return dto.SettlementQueueFromDomain(*page), nil
}

// ─── Courier reconciliation import ───────────────────────────────────────────

func localizedReconciliationLabels(language string) (title, csvFilter, xlsxFilter string) {
	if language == "ar" {
		return "اختيار تقرير تسوية الشحن", "ملف CSV (*.csv)", "مصنف Excel (*.xlsx)"
	}
	return "Select courier reconciliation report", "CSV file (*.csv)", "Excel workbook (*.xlsx)"
}

// SelectShippingReconciliationFile opens a native picker and returns the
// selected path, or an empty string when the user cancels.
func (a *App) SelectShippingReconciliationFile(language string) (string, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return "", domain.Encode(err)
	}
	title, csvFilter, xlsxFilter := localizedReconciliationLabels(language)
	path, err := wailsruntime.OpenFileDialog(ctx, wailsruntime.OpenDialogOptions{
		Title: title,
		Filters: []wailsruntime.FileFilter{
			{DisplayName: csvFilter, Pattern: "*.csv"},
			{DisplayName: xlsxFilter, Pattern: "*.xlsx"},
		},
	})
	if err != nil {
		return "", domain.Encode(err)
	}
	return path, nil
}

// InspectShippingReconciliation parses headers/sample rows and suggests a
// column mapping without writing any data.
func (a *App) InspectShippingReconciliation(filePath string) (dto.ShippingImportInspectionDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingImportInspectionDTO{}, domain.Encode(err)
	}
	inspection, err := a.reconcile.InspectFile(ctx, filePath)
	if err != nil {
		return dto.ShippingImportInspectionDTO{}, domain.Encode(err)
	}
	return dto.ShippingImportInspectionFromDomain(inspection), nil
}

// PreviewShippingReconciliation validates every row and returns a dry-run
// plan/digest without changing data.
func (a *App) PreviewShippingReconciliation(input dto.ShippingImportPreviewInput) (dto.ShippingImportPreviewDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingImportPreviewDTO{}, domain.Encode(err)
	}
	preview, err := a.reconcile.Preview(ctx, domain.ShippingImportPreviewCommand{
		FilePath: input.FilePath,
		Mapping:  input.Mapping.ToDomain(),
		Options:  input.Options.ToDomain(),
	})
	if err != nil {
		return dto.ShippingImportPreviewDTO{}, domain.Encode(err)
	}
	return dto.ShippingImportPreviewFromDomain(preview), nil
}

// ApplyShippingReconciliation commits the selected ready rows in one
// transaction after revalidating the preview digest.
func (a *App) ApplyShippingReconciliation(input dto.ShippingImportApplyInput) (dto.ShippingImportResultDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingImportResultDTO{}, domain.Encode(err)
	}
	result, err := a.reconcile.Apply(ctx, domain.ShippingImportApplyRequest{
		FilePath:      input.FilePath,
		Mapping:       input.Mapping.ToDomain(),
		Options:       input.Options.ToDomain(),
		PreviewDigest: input.PreviewDigest,
		SelectedRows:  input.SelectedRows,
	})
	if err != nil {
		return dto.ShippingImportResultDTO{}, domain.Encode(err)
	}
	return dto.ShippingImportResultFromDomain(result), nil
}

// ─── Shipping ────────────────────────────────────────────────────────────────

func (a *App) ListShippingProviders() ([]dto.ShippingProviderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	providers, err := a.shipping.ListProviders(ctx)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.ShippingProvidersFromDomain(providers), nil
}

func (a *App) CreateShippingProvider(input dto.ShippingProviderInput) (dto.ShippingProviderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingProviderDTO{}, domain.Encode(err)
	}
	provider, err := a.shipping.CreateProvider(ctx, input.NameEn, input.NameAr)
	if err != nil {
		return dto.ShippingProviderDTO{}, domain.Encode(err)
	}
	return dto.ShippingProviderFromDomain(*provider), nil
}

func (a *App) UpdateShippingProvider(input dto.UpdateShippingProviderInput) (dto.ShippingProviderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingProviderDTO{}, domain.Encode(err)
	}
	provider, err := a.shipping.UpdateProvider(ctx, input.Code, input.NameEn, input.NameAr, input.IsActive, input.DefaultPriceCents)
	if err != nil {
		return dto.ShippingProviderDTO{}, domain.Encode(err)
	}
	return dto.ShippingProviderFromDomain(*provider), nil
}

func (a *App) SetDefaultShippingProvider(code string) error {
	ctx, err := a.requireCtx()
	if err != nil {
		return domain.Encode(err)
	}
	return domain.Encode(a.shipping.SetDefaultProvider(ctx, code))
}

func (a *App) ImportShippingDataset(providerCode, data string) (dto.ShippingDatasetDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingDatasetDTO{}, domain.Encode(err)
	}
	dataset, err := a.shipping.ImportDataset(ctx, providerCode, []byte(data))
	if err != nil {
		return dto.ShippingDatasetDTO{}, domain.Encode(err)
	}
	return *dto.ShippingDatasetFromDomain(dataset), nil
}

func (a *App) ResetShippingDataset(providerCode string) error {
	ctx, err := a.requireCtx()
	if err != nil {
		return domain.Encode(err)
	}
	return domain.Encode(a.shipping.ResetDataset(ctx, providerCode))
}

func (a *App) ListShippingRegions(providerCode string) ([]dto.ShippingRegionDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	regions, err := a.shipping.ListRegions(ctx, providerCode)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.ShippingRegionsFromDomain(regions), nil
}

func (a *App) ListShippingZones(providerCode, regionID string) ([]dto.ShippingZoneDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	zones, err := a.shipping.ListZones(ctx, providerCode, regionID)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.ShippingZonesFromDomain(zones), nil
}

func (a *App) ListShippingAreas(providerCode, zoneID string) ([]dto.ShippingAreaDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	areas, err := a.shipping.ListAreas(ctx, providerCode, zoneID)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.ShippingAreasFromDomain(areas), nil
}

func (a *App) SetShippingZonePrice(input dto.ShippingZonePriceInput) (dto.ShippingZoneDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingZoneDTO{}, domain.Encode(err)
	}
	zone, err := a.shipping.SetZonePrice(ctx, input.ProviderCode, input.RegionID, input.ZoneID, input.PriceCents)
	if err != nil {
		return dto.ShippingZoneDTO{}, domain.Encode(err)
	}
	return dto.ShippingZoneFromDomain(*zone), nil
}

func (a *App) ClearShippingZonePrice(input dto.ShippingZonePriceInput) (dto.ShippingZoneDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingZoneDTO{}, domain.Encode(err)
	}
	zone, err := a.shipping.ClearZonePrice(ctx, input.ProviderCode, input.RegionID, input.ZoneID)
	if err != nil {
		return dto.ShippingZoneDTO{}, domain.Encode(err)
	}
	return dto.ShippingZoneFromDomain(*zone), nil
}

// ResolveShippingAddress previews how an order address maps to a carrier's
// frozen destination hierarchy. It never changes stored data or calls a live
// carrier API.
func (a *App) ResolveShippingAddress(providerCode string, location dto.AddressLocationDTO) (dto.ShippingAddressResolutionDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.ShippingAddressResolutionDTO{}, domain.Encode(err)
	}
	resolution, err := a.shipping.ResolveAddress(ctx, providerCode, dto.AddressLocationFromInput(location))
	if err != nil {
		return dto.ShippingAddressResolutionDTO{}, domain.Encode(err)
	}
	return dto.ShippingAddressResolutionFromDomain(resolution), nil
}

func (a *App) ShipOrder(orderID string, input dto.ShipOrderInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.GetOrder(ctx, orderID)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	dest, err := a.shipping.ResolveDestination(ctx, input.ProviderCode, input.RegionID, input.ZoneID, input.AreaID)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	address := order.DeliveryAddress
	if input.Address != nil {
		chosen := dto.OrderAddressFromDTO(*input.Address)
		chosen.Label = strings.TrimSpace(chosen.Label)
		chosen.Line1 = strings.TrimSpace(chosen.Line1)
		chosen.Line2 = strings.TrimSpace(chosen.Line2)
		chosen.Location.PostalCode = strings.TrimSpace(chosen.Location.PostalCode)
		address = &chosen
	}
	if address == nil || strings.TrimSpace(address.Line1) == "" {
		return dto.OrderDTO{}, domain.Encode(fmt.Errorf("%w: shipping requires a delivery address", domain.ErrInvalidShipping))
	}
	shipment := &domain.OrderShipment{
		OrderID:         order.ID,
		ProviderCode:    dest.ProviderCode,
		ProviderName:    dest.ProviderName,
		RegionID:        dest.RegionID,
		RegionName:      dest.RegionName,
		RegionNameAr:    dest.RegionNameAr,
		ZoneID:          dest.ZoneID,
		ZoneName:        dest.ZoneName,
		ZoneNameAr:      dest.ZoneNameAr,
		AreaID:          dest.AreaID,
		AreaName:        dest.AreaName,
		AreaNameAr:      dest.AreaNameAr,
		CostCents:       dest.PriceCents,
		ActualCostCents: input.ActualCostCents,
		TrackingNumber:  input.TrackingNumber,
		Address:         *address,
	}
	updated, err := a.erp.ShipOrder(ctx, shipment)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*updated), nil
}

// UpdateShipmentDetails stores the tracking/AWB reference and optional final
// carrier cost on a resolved shipment without changing customer totals.
func (a *App) UpdateShipmentDetails(orderID string, input dto.ShipmentDetailsInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.UpdateShipmentDetails(ctx, orderID, input.TrackingNumber, input.ActualCostCents)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

// RecordShipmentEvent appends a manual carrier progress event to an order's
// append-only shipment timeline.
func (a *App) RecordShipmentEvent(orderID string, input dto.ShipmentEventInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.RecordShipmentEvent(ctx, orderID, input.Status, input.Note)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

// UpdateOrderPayment sets the payment method and collection state on an order.
func (a *App) UpdateOrderPayment(orderID string, input dto.OrderPaymentInput) (dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	order, err := a.erp.UpdateOrderPayment(ctx, orderID, input.PaymentMethod, input.PaymentStatus)
	if err != nil {
		return dto.OrderDTO{}, domain.Encode(err)
	}
	return dto.OrderFromDomain(*order), nil
}

// ListAwaitingSettlement returns delivered/completed COD orders awaiting
// carrier settlement.
func (a *App) ListAwaitingSettlement() ([]dto.OrderDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	orders, err := a.erp.ListAwaitingSettlement(ctx)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.OrdersFromDomain(orders), nil
}

// SettleCODOrders marks selected COD orders settled and reports per-order skips.
func (a *App) SettleCODOrders(ids []string) (dto.UpdateOrdersStatusResultDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.UpdateOrdersStatusResultDTO{}, domain.Encode(err)
	}
	updated, skipped, err := a.erp.SettleCODOrders(ctx, ids)
	if err != nil {
		return dto.UpdateOrdersStatusResultDTO{}, domain.Encode(err)
	}
	result := dto.UpdateOrdersStatusResultDTO{
		Updated: dto.OrdersFromDomain(updated),
		Skipped: make([]dto.SkippedOrderStatusDTO, 0, len(skipped)),
	}
	for _, item := range skipped {
		result.Skipped = append(result.Skipped, dto.SkippedOrderStatusDTO{
			OrderID: item.OrderID,
			Reason:  item.Reason,
		})
	}
	return result, nil
}

// ─── Country address data ───────────────────────────────────────────────────

func (a *App) ListCountries() ([]dto.CountrySummaryDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return nil, domain.Encode(err)
	}
	items, err := a.countries.ListCountries(ctx)
	if err != nil {
		return nil, domain.Encode(err)
	}
	return dto.CountrySummariesFromGeo(items), nil
}

func (a *App) GetCountryPack(code string) (dto.CountryPackDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.CountryPackDTO{}, domain.Encode(err)
	}
	pack, _, err := a.countries.GetCountryPack(ctx, code)
	if err != nil {
		return dto.CountryPackDTO{}, domain.Encode(err)
	}
	return dto.CountryPackFromGeo(pack), nil
}

func (a *App) ImportCountryPack(data string) (dto.CountrySummaryDTO, error) {
	ctx, err := a.requireCtx()
	if err != nil {
		return dto.CountrySummaryDTO{}, domain.Encode(err)
	}
	summary, err := a.countries.ImportCountryPack(ctx, []byte(data))
	if err != nil {
		return dto.CountrySummaryDTO{}, domain.Encode(err)
	}
	return dto.CountrySummaryFromGeo(summary), nil
}
