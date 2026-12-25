package export_test

import (
	"bytes"
	"encoding/csv"
	"testing"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/export"
)

func TestOrdersCSVHeaderAndEscaping(t *testing.T) {
	created := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)
	orders := []domain.Order{
		{
			ID:               "order-1",
			CustomerID:       "",
			ItemCount:        3,
			TotalCents:       123456,
			DeliveryFeeCents: 250,
			Status:           domain.OrderStatusPending,
			Notes:            "deliver, \"upstairs\"\nring bell",
			CreatedAt:        created,
		},
	}

	data, err := export.OrdersCSV(orders, "USD")
	if err != nil {
		t.Fatalf("export csv: %v", err)
	}

	rows, err := csv.NewReader(bytes.NewReader(data)).ReadAll()
	if err != nil {
		t.Fatalf("parse csv: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("expected header + 1 row, got %d rows", len(rows))
	}
	wantHeader := []string{"Order ID", "Created At", "Status", "Customer", "Item Count", "Total", "Currency", "Notes"}
	for i, col := range wantHeader {
		if rows[0][i] != col {
			t.Fatalf("header column %d = %q, want %q", i, rows[0][i], col)
		}
	}
	row := rows[1]
	if row[0] != "order-1" || row[1] != "2026-03-04T05:06:07Z" || row[2] != "pending" {
		t.Fatalf("unexpected identifying columns: %v", row[:3])
	}
	if row[3] != "Walk-in" || row[4] != "3" || row[5] != "1234.56" || row[6] != "USD" {
		t.Fatalf("unexpected data columns: %v", row[3:7])
	}
	if row[7] != "deliver, \"upstairs\"\nring bell" {
		t.Fatalf("notes not preserved: %q", row[7])
	}
	if rows[0][len(rows[0])-1] != "Delivery Fee" || row[len(row)-1] != "2.50" {
		t.Fatalf("delivery fee column missing: header=%v row=%v", rows[0], row)
	}
}
