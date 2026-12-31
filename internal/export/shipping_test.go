package export_test

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/xml"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/export"
)

func shippingFixtureOrder() domain.Order {
	created := time.Date(2026, 4, 5, 6, 7, 8, 0, time.UTC)
	resolved := time.Date(2026, 4, 6, 9, 10, 11, 0, time.UTC)
	return domain.Order{
		ID:               "order-ready-1",
		CustomerName:     "Dana & Co",
		CustomerPhone:    "+20 100 555 0100",
		TotalCents:       11500,
		DeliveryFeeCents: 1500,
		Status:           domain.OrderStatusProcessing,
		PaymentMethod:    domain.PaymentMethodCOD,
		PaymentStatus:    domain.PaymentStatusCODCollected,
		Notes:            "Call, \"upstairs\"\nring bell",
		CreatedAt:        created,
		DeliveryAddress: &domain.OrderAddress{
			Line1: "Original Order Street",
			Location: domain.AddressLocation{
				CountryName:     "Egypt",
				GovernorateName: "Cairo",
				CityName:        "Old City",
			},
		},
		Shipment: &domain.OrderShipment{
			OrderID:         "order-ready-1",
			ProviderCode:    "bosta",
			ProviderName:    "Bosta",
			RegionID:        "r1",
			RegionName:      "Cairo",
			ZoneID:          "z1",
			ZoneName:        "Nasr City",
			AreaID:          "a1",
			AreaName:        "Zone 1",
			CostCents:       4200,
			ActualCostCents: func() *int64 { v := int64(4500); return &v }(),
			TrackingNumber:  "AWB-12345",
			ResolvedAt:      resolved,
			Address: domain.OrderAddress{
				Line1: "5 Confirmed Street",
				Line2: "Apt 3",
				Location: domain.AddressLocation{
					CountryName:     "Egypt",
					GovernorateName: "Cairo",
					CityName:        "Nasr City",
					AreaName:        "Zone 1",
					PostalCode:      "11765",
				},
			},
		},
		Items: []domain.OrderItem{
			{
				SKU:            "SHIP-1",
				Name:           "Widget",
				VariantLabel:   "Large",
				VariantOptions: []domain.OrderItemOption{{Name: "Color", Value: "Red"}},
				Quantity:       2,
			},
		},
	}
}

func TestShippingCSVUsesSnapshotAndSharedColumns(t *testing.T) {
	orders := []domain.Order{shippingFixtureOrder()}
	data, err := export.ShippingCSV(orders, "EGP")
	if err != nil {
		t.Fatalf("export shipping csv: %v", err)
	}
	rows, err := csv.NewReader(bytes.NewReader(data)).ReadAll()
	if err != nil {
		t.Fatalf("parse shipping csv: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("expected header + 1 row, got %d", len(rows))
	}
	header := rows[0]
	if len(header) != 27 || header[0] != "Order ID" || header[5] != "Address Line 1" ||
		header[12] != "Customer Delivery Fee" || header[14] != "Carrier Provider" ||
		header[18] != "Carrier Cost" || header[22] != "Items" ||
		header[23] != "Tracking Number" || header[24] != "Actual Carrier Cost" ||
		header[25] != "Payment Method" || header[26] != "Payment Status" {
		t.Fatalf("unexpected shipping header: %v", header)
	}
	row := rows[1]
	if row[0] != "order-ready-1" || row[1] != "2026-04-05T06:07:08Z" || row[2] != "processing" ||
		row[3] != "Dana & Co" || row[4] != "+20 100 555 0100" {
		t.Fatalf("unexpected identifying columns: %v", row[:5])
	}
	if row[5] != "5 Confirmed Street" || row[6] != "Apt 3" || row[7] != "Egypt" ||
		row[8] != "Cairo" || row[9] != "Nasr City" || row[10] != "Zone 1" || row[11] != "11765" {
		t.Fatalf("snapshot address columns not used: %v", row[5:12])
	}
	if row[12] != "15.00" || row[13] != "EGP" {
		t.Fatalf("customer fee columns: %v", row[12:14])
	}
	if row[14] != "Bosta" || row[15] != "Cairo" || row[16] != "Nasr City" ||
		row[17] != "Zone 1" || row[18] != "42.00" || row[19] != "2026-04-06T09:10:11Z" {
		t.Fatalf("carrier snapshot columns: %v", row[14:20])
	}
	if row[20] != "Call, \"upstairs\"\nring bell" || row[21] != "1" ||
		row[22] != "2 x Widget (Large; Color: Red) [SHIP-1]" ||
		row[23] != "AWB-12345" || row[24] != "45.00" ||
		row[25] != "cod" || row[26] != "cod_collected" {
		t.Fatalf("notes/items/tracking columns: %v", row[20:])
	}
}

func TestShippingXLSXProducesValidWorkbookWithSameRows(t *testing.T) {
	orders := []domain.Order{shippingFixtureOrder()}
	data, err := export.ShippingXLSX(orders, "EGP")
	if err != nil {
		t.Fatalf("export shipping xlsx: %v", err)
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("open xlsx zip: %v", err)
	}
	files := make(map[string]string, len(zr.File))
	for _, file := range zr.File {
		rc, err := file.Open()
		if err != nil {
			t.Fatalf("open xlsx part %s: %v", file.Name, err)
		}
		content, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			t.Fatalf("read xlsx part %s: %v", file.Name, err)
		}
		files[file.Name] = string(content)
	}
	for _, name := range []string{
		"[Content_Types].xml", "_rels/.rels", "xl/workbook.xml",
		"xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml",
	} {
		if _, ok := files[name]; !ok {
			t.Fatalf("missing xlsx part %s", name)
		}
	}
	for name, content := range files {
		if !strings.HasSuffix(name, ".xml") && !strings.HasSuffix(name, ".rels") {
			continue
		}
		decoder := xml.NewDecoder(strings.NewReader(content))
		for {
			if _, err := decoder.Token(); err == io.EOF {
				break
			} else if err != nil {
				t.Fatalf("invalid XML in %s: %v", name, err)
			}
		}
	}
	sheet := files["xl/worksheets/sheet1.xml"]
	for _, want := range []string{
		`r="A1" s="1"`, "Order ID", "Carrier Cost",
		`r="E2"`, "Dana &amp; Co", "+20 100 555 0100",
		"5 Confirmed Street", "42.00", "2 x Widget (Large; Color: Red) [SHIP-1]", "AWB-12345", "45.00",
		"Call, &#34;upstairs&#34;&#xA;ring bell",
	} {
		if !strings.Contains(sheet, want) {
			t.Fatalf("sheet missing %q: %s", want, sheet)
		}
	}
}
