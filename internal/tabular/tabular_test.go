package tabular

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
)

func TestParseCSVHandlesBOMDelimitersQuotesAndBlankRows(t *testing.T) {
	// UTF-8 BOM, semicolon delimiter, quoted newline and comma, and a blank row
	// that must be skipped while preserving physical row numbers.
	data := []byte("\xef\xbb\xbfOrder ID;Tracking;Status;Note\r\n" +
		"order-1;AWB-1;delivered;\"line one\nline two; ok\"\r\n" +
		";;;\r\n" +
		"order-2;AWB-2;in_transit;\"quoted, note\"\r\n")
	table, err := Parse(data, "csv", DefaultLimits())
	if err != nil {
		t.Fatalf("parse csv: %v", err)
	}
	if table.Format != "csv" {
		t.Fatalf("format = %q, want csv", table.Format)
	}
	if got := len(table.Headers); got != 4 {
		t.Fatalf("headers = %v", table.Headers)
	}
	if table.Headers[0] != "Order ID" || table.Headers[3] != "Note" {
		t.Fatalf("unexpected headers: %v", table.Headers)
	}
	if len(table.Rows) != 2 {
		t.Fatalf("rows = %d, want 2: %v", len(table.Rows), table.Rows)
	}
	if table.Rows[0][3] != "line one\nline two; ok" {
		t.Fatalf("quoted multiline cell = %q", table.Rows[0][3])
	}
	if table.Rows[1][3] != "quoted, note" || table.Rows[1][2] != "in_transit" {
		t.Fatalf("unexpected second row: %v", table.Rows[1])
	}
	if len(table.RowNumbers) != 2 || table.RowNumbers[0] != 2 || table.RowNumbers[1] != 4 {
		t.Fatalf("row numbers = %v, want [2 4]", table.RowNumbers)
	}
}

func TestParseCSVPadsShortRowsAndTrimsHeader(t *testing.T) {
	table, err := Parse([]byte("Order ID,Status,Note\norder-1,delivered\n"), "csv", DefaultLimits())
	if err != nil {
		t.Fatalf("parse csv: %v", err)
	}
	if len(table.Rows) != 1 || len(table.Rows[0]) != 3 || table.Rows[0][2] != "" {
		t.Fatalf("expected padded row, got %v", table.Rows)
	}
}

func TestParseCSVRejectsBadAndOversizedInput(t *testing.T) {
	cases := []struct {
		name   string
		data   string
		limits Limits
		want   string
	}{
		{name: "empty", data: " \n ", want: "empty"},
		{name: "malformed", data: "a,b\n\"unterminated,1\n", want: "malformed CSV"},
		{name: "too many rows", data: "a,b\n1,2\n3,4\n5,6\n", limits: Limits{MaxRows: 2}, want: "more than 2 data rows"},
		{name: "too many columns", data: "a,b,c\n1,2,3\n", limits: Limits{MaxColumns: 2}, want: "more than 2 columns"},
		{name: "long cell", data: "a,b\n" + strings.Repeat("x", 11) + ",1\n", limits: Limits{MaxCellChars: 10}, want: "exceeds 10 characters"},
		{name: "too large", data: "a,b\n" + strings.Repeat("x", 100), limits: Limits{MaxFileBytes: 10}, want: "limit"},
		{name: "unknown format", data: "a,b\n1,2\n", want: "unsupported"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			format := "csv"
			if tc.name == "unknown format" {
				format = "pdf"
			}
			_, err := Parse([]byte(tc.data), format, tc.limits)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want containing %q", err, tc.want)
			}
		})
	}
}

func TestParseCSVRejectsHeaderOnly(t *testing.T) {
	if _, err := Parse([]byte("Order ID,Tracking\n"), "csv", DefaultLimits()); err == nil || !strings.Contains(err.Error(), "no data rows") {
		t.Fatalf("expected no data rows error, got %v", err)
	}
}

func buildTestXLSX(t *testing.T, replace map[string]string) []byte {
	t.Helper()
	files := map[string]string{
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
 <sheets><sheet name="Report" sheetId="1" r:id="rId9"/></sheets>
</workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/report.xml"/>
</Relationships>`,
		"xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
 <si><t>Order ID</t></si>
 <si><t>Tracking</t></si>
 <si><t>Status</t></si>
 <si><t>Note</t></si>
 <si><t>delivered</t></si>
 <si><r><t>shared </t></r><r><t>note</t></r></si>
</sst>`,
		"xl/worksheets/report.xml": `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
 <sheetData>
  <row r="1">
   <c r="A1" t="s"><v>0</v></c>
   <c r="B1" t="s"><v>1</v></c>
   <c r="C1" t="s"><v>2</v></c>
   <c r="D1" t="s"><v>3</v></c>
  </row>
  <row r="2">
   <c r="A2" t="inlineStr"><is><t>order-1</t></is></c>
   <c r="B2"><v>AWB-123</v></c>
   <c r="C2" t="s"><v>4</v></c>
   <c r="D2" t="s"><v>5</v></c>
  </row>
  <row r="4">
   <c r="A4" t="inlineStr"><is><r><t>order-</t></r><r><t>2</t></r></is></c>
   <c r="C4" t="inlineStr"><is><t>in_transit</t></is></c>
   <c r="D4" t="b"><v>1</v></c>
  </row>
 </sheetData>
</worksheet>`,
	}
	for name, content := range replace {
		files[name] = content
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write zip entry %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close xlsx: %v", err)
	}
	return buf.Bytes()
}

func TestParseXLSXSharedInlineNumericAndSparseRows(t *testing.T) {
	data := buildTestXLSX(t, nil)
	table, err := Parse(data, "xlsx", DefaultLimits())
	if err != nil {
		t.Fatalf("parse xlsx: %v", err)
	}
	if table.Format != "xlsx" || len(table.Headers) != 4 {
		t.Fatalf("unexpected table: %+v", table)
	}
	if table.Headers[0] != "Order ID" || table.Headers[3] != "Note" {
		t.Fatalf("headers = %v", table.Headers)
	}
	if len(table.Rows) != 2 {
		t.Fatalf("rows = %d, want 2", len(table.Rows))
	}
	if table.Rows[0][0] != "order-1" || table.Rows[0][1] != "AWB-123" || table.Rows[0][2] != "delivered" || table.Rows[0][3] != "shared note" {
		t.Fatalf("row 2 = %v", table.Rows[0])
	}
	if table.Rows[1][0] != "order-2" || table.Rows[1][1] != "" || table.Rows[1][2] != "in_transit" || table.Rows[1][3] != "1" {
		t.Fatalf("row 4 = %v", table.Rows[1])
	}
	if len(table.RowNumbers) != 2 || table.RowNumbers[0] != 2 || table.RowNumbers[1] != 4 {
		t.Fatalf("row numbers = %v", table.RowNumbers)
	}
}

func TestParseXLSXRejectsMalformedAndEmptyWorkbooks(t *testing.T) {
	if _, err := Parse([]byte("not a zip"), "xlsx", DefaultLimits()); err == nil || !strings.Contains(err.Error(), "malformed XLSX") {
		t.Fatalf("expected malformed XLSX error, got %v", err)
	}
	empty := buildTestXLSX(t, map[string]string{
		"xl/worksheets/report.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData></sheetData></worksheet>`,
	})
	if _, err := Parse(empty, "xlsx", DefaultLimits()); err == nil || !strings.Contains(err.Error(), "no rows") {
		t.Fatalf("expected no rows error, got %v", err)
	}
	noHeaders := buildTestXLSX(t, map[string]string{
		"xl/worksheets/report.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Order ID</t></is></c></row></sheetData></worksheet>`,
	})
	if _, err := Parse(noHeaders, "xlsx", DefaultLimits()); err == nil || !strings.Contains(err.Error(), "no data rows") {
		t.Fatalf("expected no data rows error, got %v", err)
	}
	tooWide := buildTestXLSX(t, map[string]string{
		"xl/worksheets/report.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1" t="inlineStr"><is><t>b</t></is></c><c r="C1" t="inlineStr"><is><t>c</t></is></c></row></sheetData></worksheet>`,
	})
	if _, err := Parse(tooWide, "xlsx", Limits{MaxColumns: 2}); err == nil || !strings.Contains(err.Error(), "more than 2 columns") {
		t.Fatalf("expected column limit error, got %v", err)
	}
	badShared := buildTestXLSX(t, map[string]string{
		"xl/worksheets/report.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>99</v></c></row></sheetData></worksheet>`,
	})
	if _, err := Parse(badShared, "xlsx", DefaultLimits()); err == nil || !strings.Contains(err.Error(), "invalid shared string") {
		t.Fatalf("expected shared string error, got %v", err)
	}
}
