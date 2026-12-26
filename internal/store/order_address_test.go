package store_test

import (
	"context"
	"errors"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

func TestOrderAddressAutoSaveEdgeCases(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	f.createProduct(t, "ADDR-1", "Address Edge Widget", 500, 100)
	line := []domain.OrderLine{{SKU: "ADDR-1", Quantity: 1}}

	customer1 := f.createCustomer(t, "Edge One")
	customer2 := f.createCustomer(t, "Edge Two")

	// A failing order rolls back any customer-address side effect.
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer1.ID,
		Lines:      []domain.OrderLine{{SKU: "ADDR-1", Quantity: 1000}},
		DeliveryAddress: &domain.OrderAddressRequest{
			Label: "Failed", Line1: "1 Fail St",
		},
	}); !errors.Is(err, domain.ErrInsufficientStock) {
		t.Fatalf("expected ErrInsufficientStock, got %v", err)
	}
	reloaded, err := f.customerSvc.Get(ctx, customer1.ID)
	if err != nil {
		t.Fatalf("reload customer1 after failed order: %v", err)
	}
	if len(reloaded.Addresses) != 0 {
		t.Fatalf("failed order leaked customer address: %+v", reloaded.Addresses)
	}

	// Manual address saves under the customer, trimmed, as default, and dedupes.
	placed, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer1.ID,
		Lines:      line,
		DeliveryAddress: &domain.OrderAddressRequest{
			Label: " Home ", Line1: " 10 Main St ", Line2: " Apt 2 ",
		},
	})
	if err != nil {
		t.Fatalf("place order with manual address: %v", err)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer1.ID)
	if len(reloaded.Addresses) != 1 || !reloaded.Addresses[0].IsDefault ||
		reloaded.Addresses[0].Label != "Home" || reloaded.Addresses[0].Line1 != "10 Main St" ||
		reloaded.Addresses[0].Line2 != "Apt 2" {
		t.Fatalf("unexpected auto-saved customer address: %+v", reloaded.Addresses)
	}
	if placed.DeliveryAddress == nil || placed.DeliveryAddress.Label != "Home" ||
		placed.DeliveryAddress.Line1 != "10 Main St" {
		t.Fatalf("unexpected order snapshot: %+v", placed.DeliveryAddress)
	}
	if _, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		CustomerID: customer1.ID,
		Lines:      line,
		DeliveryAddress: &domain.OrderAddressRequest{
			Label: "Home", Line1: "10 Main St", Line2: "Apt 2",
		},
	}); err != nil {
		t.Fatalf("place duplicate-address order: %v", err)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer1.ID)
	if len(reloaded.Addresses) != 1 {
		t.Fatalf("duplicate manual address created extra customer rows: %+v", reloaded.Addresses)
	}

	// An invalid pending-order address edit changes neither snapshot nor customer.
	if _, err := f.erp.UpdateOrderAddress(ctx, placed.ID, &domain.OrderAddressRequest{Line1: "   "}); !errors.Is(err, domain.ErrInvalidAddress) {
		t.Fatalf("expected ErrInvalidAddress for blank line1, got %v", err)
	}
	fresh, _ := f.erp.GetOrder(ctx, placed.ID)
	if fresh.DeliveryAddress == nil || fresh.DeliveryAddress.Line1 != "10 Main St" {
		t.Fatalf("invalid address edit rewrote snapshot: %+v", fresh.DeliveryAddress)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer1.ID)
	if len(reloaded.Addresses) != 1 || reloaded.Addresses[0].Line1 != "10 Main St" {
		t.Fatalf("invalid address edit changed customer addresses: %+v", reloaded.Addresses)
	}

	// A valid pending-order manual address edit is saved non-default.
	if _, err := f.erp.UpdateOrderAddress(ctx, placed.ID, &domain.OrderAddressRequest{
		Label: "Work", Line1: "20 Office Rd",
	}); err != nil {
		t.Fatalf("update pending order address: %v", err)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer1.ID)
	if len(reloaded.Addresses) != 2 || !reloaded.Addresses[0].IsDefault ||
		reloaded.Addresses[1].IsDefault || reloaded.Addresses[1].Label != "Work" ||
		reloaded.Addresses[1].Line1 != "20 Office Rd" {
		t.Fatalf("edited manual address not saved correctly: %+v", reloaded.Addresses)
	}

	// A walk-in order's manual address is snapshot-only until it is linked.
	walkIn, err := f.erp.PlaceOrder(ctx, domain.PlaceOrderCommand{
		Lines: line,
		DeliveryAddress: &domain.OrderAddressRequest{
			Label: "Site", Line1: "30 Site Rd",
		},
	})
	if err != nil {
		t.Fatalf("place walk-in order: %v", err)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer2.ID)
	if len(reloaded.Addresses) != 0 {
		t.Fatalf("walk-in address leaked to customer2: %+v", reloaded.Addresses)
	}
	linked, err := f.erp.UpdateOrderCustomer(ctx, walkIn.ID, customer2.ID)
	if err != nil {
		t.Fatalf("assign walk-in order to customer2: %v", err)
	}
	if linked.DeliveryAddress == nil || linked.DeliveryAddress.Line1 != "30 Site Rd" {
		t.Fatalf("linking rewrote order snapshot: %+v", linked.DeliveryAddress)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer2.ID)
	if len(reloaded.Addresses) != 1 || !reloaded.Addresses[0].IsDefault ||
		reloaded.Addresses[0].Label != "Site" || reloaded.Addresses[0].Line1 != "30 Site Rd" {
		t.Fatalf("linking order did not save snapshot to customer2: %+v", reloaded.Addresses)
	}
	if _, err := f.erp.UpdateOrderCustomer(ctx, walkIn.ID, customer2.ID); err != nil {
		t.Fatalf("reassign same customer: %v", err)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer2.ID)
	if len(reloaded.Addresses) != 1 {
		t.Fatalf("reassigning customer duplicated address: %+v", reloaded.Addresses)
	}

	// Reassigning a pending order copies its current snapshot to the new customer.
	customer3 := f.createCustomer(t, "Edge Three")
	moved, err := f.erp.UpdateOrderCustomer(ctx, placed.ID, customer3.ID)
	if err != nil {
		t.Fatalf("reassign pending order to customer3: %v", err)
	}
	if moved.DeliveryAddress == nil || moved.DeliveryAddress.Line1 != "20 Office Rd" {
		t.Fatalf("reassignment rewrote snapshot: %+v", moved.DeliveryAddress)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer3.ID)
	if len(reloaded.Addresses) != 1 || !reloaded.Addresses[0].IsDefault ||
		reloaded.Addresses[0].Line1 != "20 Office Rd" {
		t.Fatalf("reassignment did not save snapshot to customer3: %+v", reloaded.Addresses)
	}
	// Moving back to customer1 must dedupe the already-saved Work address.
	if _, err := f.erp.UpdateOrderCustomer(ctx, placed.ID, customer1.ID); err != nil {
		t.Fatalf("reassign back to customer1: %v", err)
	}
	reloaded, _ = f.customerSvc.Get(ctx, customer1.ID)
	if len(reloaded.Addresses) != 2 {
		t.Fatalf("moving order back duplicated customer1 address: %+v", reloaded.Addresses)
	}
}
