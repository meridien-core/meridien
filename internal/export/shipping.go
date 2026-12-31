package export

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/xml"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

var shippingHeaders = []string{
	"Order ID",
	"Created At",
	"Status",
	"Customer",
	"Phone",
	"Address Line 1",
	"Address Line 2",
	"Country",
	"Governorate",
	"City",
	"Area",
	"Postal Code",
	"Customer Delivery Fee",
	"Currency",
	"Carrier Provider",
	"Carrier Region",
	"Carrier Zone",
	"Carrier Area",
	"Carrier Cost",
	"Shipment Resolved At",
	"Notes",
	"Item Count",
	"Items",
	"Tracking Number",
	"Actual Carrier Cost",
	"Payment Method",
	"Payment Status",
}

// ShippingCSV renders one ready-to-ship manifest row per order using the
// frozen shipment snapshot for destination, address and carrier cost.
func ShippingCSV(orders []domain.Order, currency string) ([]byte, error) {
	rows := shippingRows(orders, currency)
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	if err := w.Write(shippingHeaders); err != nil {
		return nil, err
	}
	for _, row := range rows {
		if err := w.Write(row); err != nil {
			return nil, fmt.Errorf("write shipping row: %w", err)
		}
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ShippingXLSX renders the same ready-to-ship manifest as a minimal offline
// OOXML workbook (one worksheet, inline strings) without external packages.
func ShippingXLSX(orders []domain.Order, currency string) ([]byte, error) {
	rows := make([][]string, 0, len(orders)+1)
	rows = append(rows, shippingHeaders)
	rows = append(rows, shippingRows(orders, currency)...)
	return writeXLSX("Shipping", rows)
}

func shippingRows(orders []domain.Order, currency string) [][]string {
	rows := make([][]string, 0, len(orders))
	for _, o := range orders {
		shipment := o.Shipment
		address := o.DeliveryAddress
		if shipment != nil {
			address = &shipment.Address
		}
		line1, line2 := "", ""
		location := domain.AddressLocation{}
		if address != nil {
			line1 = address.Line1
			line2 = address.Line2
			location = address.Location
		}
		provider, region, zone, area := "", "", "", ""
		cost := ""
		actualCost, tracking := "", ""
		resolvedAt := ""
		if shipment != nil {
			provider = shipment.ProviderName
			if provider == "" {
				provider = shipment.ProviderCode
			}
			region = shipment.RegionName
			zone = shipment.ZoneName
			area = shipment.AreaName
			cost = formatCents(shipment.CostCents)
			tracking = shipment.TrackingNumber
			if shipment.ActualCostCents != nil {
				actualCost = formatCents(*shipment.ActualCostCents)
			}
			if !shipment.ResolvedAt.IsZero() {
				resolvedAt = shipment.ResolvedAt.UTC().Format(time.RFC3339)
			}
		}
		customer := o.CustomerName
		if customer == "" {
			customer = "Walk-in"
		}
		rows = append(rows, []string{
			o.ID,
			o.CreatedAt.UTC().Format(time.RFC3339),
			string(o.Status),
			customer,
			o.CustomerPhone,
			line1,
			line2,
			location.CountryName,
			location.GovernorateName,
			location.CityName,
			location.AreaName,
			location.PostalCode,
			formatCents(o.DeliveryFeeCents),
			currency,
			provider,
			region,
			zone,
			area,
			cost,
			resolvedAt,
			o.Notes,
			strconv.Itoa(len(o.Items)),
			formatItems(o.Items),
			tracking,
			actualCost,
			o.PaymentMethod,
			o.PaymentStatus,
		})
	}
	return rows
}

func formatItems(items []domain.OrderItem) string {
	parts := make([]string, 0, len(items))
	for _, item := range items {
		label := item.Name
		details := make([]string, 0, 4)
		if item.VariantLabel != "" {
			details = append(details, item.VariantLabel)
		}
		for _, opt := range item.VariantOptions {
			if opt.Value == "" {
				continue
			}
			if opt.Name != "" {
				details = append(details, opt.Name+": "+opt.Value)
			} else {
				details = append(details, opt.Value)
			}
		}
		if len(details) > 0 {
			label += " (" + strings.Join(details, "; ") + ")"
		}
		if item.SKU != "" {
			label += " [" + item.SKU + "]"
		}
		parts = append(parts, fmt.Sprintf("%d x %s", item.Quantity, label))
	}
	return strings.Join(parts, "; ")
}

func writeXLSX(sheetName string, rows [][]string) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	fixedTime := time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)
	writeFile := func(name, content string) error {
		header := &zip.FileHeader{Name: name, Method: zip.Deflate, Modified: fixedTime}
		w, err := zw.CreateHeader(header)
		if err != nil {
			return err
		}
		_, err = w.Write([]byte(content))
		return err
	}

	files := map[string]string{
		"[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
			`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
			`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
			`<Default Extension="xml" ContentType="application/xml"/>` +
			`<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
			`<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
			`<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
			`</Types>`,
		"_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
			`</Relationships>`,
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
			`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
			`<sheets><sheet name="` + xmlEscape(sheetName) + `" sheetId="1" r:id="rId1"/></sheets>` +
			`</workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
			`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
			`</Relationships>`,
		"xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
			`<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
			`<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
			`<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
			`<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
			`<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
			`<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
			`<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
			`</styleSheet>`,
	}

	var sheet strings.Builder
	sheet.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`)
	sheet.WriteString(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
	for r, row := range rows {
		rowNum := r + 1
		sheet.WriteString(fmt.Sprintf(`<row r="%d">`, rowNum))
		for c, value := range row {
			ref := columnName(c) + strconv.Itoa(rowNum)
			style := ""
			if r == 0 {
				style = ` s="1"`
			}
			sheet.WriteString(fmt.Sprintf(`<c r="%s"%s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`, ref, style, xmlEscape(value)))
		}
		sheet.WriteString(`</row>`)
	}
	sheet.WriteString(`</sheetData></worksheet>`)
	files["xl/worksheets/sheet1.xml"] = sheet.String()

	// Write parts in a stable order so generated workbooks are deterministic.
	order := []string{
		"[Content_Types].xml",
		"_rels/.rels",
		"xl/workbook.xml",
		"xl/_rels/workbook.xml.rels",
		"xl/styles.xml",
		"xl/worksheets/sheet1.xml",
	}
	for _, name := range order {
		if err := writeFile(name, files[name]); err != nil {
			_ = zw.Close()
			return nil, fmt.Errorf("write xlsx part %s: %w", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		return nil, fmt.Errorf("close xlsx: %w", err)
	}
	return buf.Bytes(), nil
}

func columnName(index int) string {
	name := ""
	for index >= 0 {
		name = string(rune('A'+index%26)) + name
		index = index/26 - 1
	}
	return name
}

func xmlEscape(value string) string {
	var out bytes.Buffer
	_ = xml.EscapeText(&out, []byte(stripInvalidXML(value)))
	return out.String()
}

func stripInvalidXML(value string) string {
	return strings.Map(func(r rune) rune {
		if r == '\t' || r == '\n' || r == '\r' || r >= 0x20 {
			return r
		}
		return -1
	}, value)
}
