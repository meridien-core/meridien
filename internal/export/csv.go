// Package export builds portable files from ERP data.
package export

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

// OrdersCSV renders one row per order with its snapshotted totals.
func OrdersCSV(orders []domain.Order, currency string) ([]byte, error) {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)

	if err := w.Write([]string{
		"Order ID", "Created At", "Status", "Customer", "Item Count", "Total", "Currency", "Notes",
		"Delivery Label", "Delivery Address", "Delivery Line 2", "Delivery Details", "Delivery Fee",
		"Payment Method", "Payment Status", "Tracking Number", "Actual Carrier Cost",
	}); err != nil {
		return nil, err
	}

	for _, o := range orders {
		customer := o.CustomerName
		if customer == "" {
			customer = "Walk-in"
		}
		addressLabel, addressLine1, addressLine2, addressDetails := "", "", "", ""
		if o.DeliveryAddress != nil {
			addressLabel = o.DeliveryAddress.Label
			addressLine1 = o.DeliveryAddress.Line1
			addressLine2 = o.DeliveryAddress.Line2
			parts := make([]string, 0, len(o.DeliveryAddress.Attributes))
			for _, attr := range o.DeliveryAddress.Attributes {
				parts = append(parts, fmt.Sprintf("%s: %s", attr.Name, attr.Value))
			}
			addressDetails = strings.Join(parts, "; ")
		}
		tracking, actualCost := "", ""
		if o.Shipment != nil {
			tracking = o.Shipment.TrackingNumber
			if o.Shipment.ActualCostCents != nil {
				actualCost = formatCents(*o.Shipment.ActualCostCents)
			}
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
			addressLabel,
			addressLine1,
			addressLine2,
			addressDetails,
			formatCents(o.DeliveryFeeCents),
			o.PaymentMethod,
			o.PaymentStatus,
			tracking,
			actualCost,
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
