// Package export builds portable files from ERP data.
package export

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"strconv"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

// OrdersCSV renders one row per order with its snapshotted totals.
func OrdersCSV(orders []domain.Order, currency string) ([]byte, error) {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)

	if err := w.Write([]string{
		"Order ID", "Created At", "Status", "Customer", "Item Count", "Total", "Currency", "Notes",
	}); err != nil {
		return nil, err
	}

	for _, o := range orders {
		customer := o.CustomerName
		if customer == "" {
			customer = "Walk-in"
		}
		record := []string{
			o.ID,
			o.CreatedAt.UTC().Format(time.RFC3339),
			string(o.Status),
			customer,
			strconv.Itoa(o.ItemCount),
			formatCents(o.TotalCents),
			currency,
			o.Notes,
		}
		if err := w.Write(record); err != nil {
			return nil, fmt.Errorf("write order row: %w", err)
		}
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func formatCents(cents int64) string {
	sign := ""
	if cents < 0 {
		sign = "-"
		cents = -cents
	}
	return fmt.Sprintf("%s%d.%02d", sign, cents/100, cents%100)
}
