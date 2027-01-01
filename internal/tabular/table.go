// Package tabular provides a small, dependency-free reader for CSV and simple
// first-worksheet XLSX files used by local reconciliation imports.
package tabular

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"strings"
	"unicode/utf8"
)

const (
	DefaultMaxFileBytes = 10 * 1024 * 1024
	DefaultMaxRows      = 5000
	DefaultMaxColumns   = 100
	DefaultMaxCellChars = 4096
	maxXLSXPartBytes    = 32 * 1024 * 1024
)

// Limits bounds import file parsing to protect the single-user desktop app.
type Limits struct {
	MaxFileBytes int
	MaxRows      int
	MaxColumns   int
	MaxCellChars int
}

func DefaultLimits() Limits {
	return Limits{
		MaxFileBytes: DefaultMaxFileBytes,
		MaxRows:      DefaultMaxRows,
		MaxColumns:   DefaultMaxColumns,
		MaxCellChars: DefaultMaxCellChars,
	}
}

func (l Limits) normalized() Limits {
	d := DefaultLimits()
	if l.MaxFileBytes <= 0 {
		l.MaxFileBytes = d.MaxFileBytes
	}
	if l.MaxRows <= 0 {
		l.MaxRows = d.MaxRows
	}
	if l.MaxColumns <= 0 {
		l.MaxColumns = d.MaxColumns
	}
	if l.MaxCellChars <= 0 {
		l.MaxCellChars = d.MaxCellChars
	}
	return l
}

// Table is the parsed sheet with the header row separated from data rows.
// Rows keep the original spreadsheet row number for error reporting.
type Table struct {
	Format     string
	Headers    []string
	Rows       [][]string
	RowNumbers []int
}

// Parse parses CSV or XLSX bytes using the supplied limits. Data row slices are
// padded/truncated to the header width.
func Parse(data []byte, format string, limits Limits) (*Table, error) {
	limits = limits.normalized()
	if len(data) > limits.MaxFileBytes {
		return nil, fmt.Errorf("file exceeds the %s limit", formatBytes(limits.MaxFileBytes))
	}
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "csv":
		return parseCSV(data, limits)
	case "xlsx":
		return parseXLSX(data, limits)
	default:
		return nil, fmt.Errorf("unsupported file format %q", format)
	}
}

func formatBytes(bytes int) string {
	if bytes >= 1024*1024 {
		return fmt.Sprintf("%d MB", bytes/(1024*1024))
	}
	return fmt.Sprintf("%d KB", bytes/1024)
}

func parseCSV(data []byte, limits Limits) (*Table, error) {
	data = bytes.TrimPrefix(data, []byte{0xEF, 0xBB, 0xBF})
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, fmt.Errorf("file is empty")
	}
	delimiter := detectDelimiter(data)
	reader := csv.NewReader(bytes.NewReader(data))
	reader.Comma = delimiter
	reader.FieldsPerRecord = -1
	records, err := reader.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("malformed CSV: %w", err)
	}
	if len(records) == 0 {
		return nil, fmt.Errorf("file has no header row")
	}
	headerRecord := records[0]
	if len(headerRecord) > limits.MaxColumns {
		return nil, fmt.Errorf("file has more than %d columns", limits.MaxColumns)
	}
	headers := trimTrailingEmpty(trimCells(headerRecord))
	if len(headers) == 0 {
		return nil, fmt.Errorf("file has no header row")
	}
	if err := validateCellLengths(headers, 1, limits.MaxCellChars); err != nil {
		return nil, err
	}
	table := &Table{Format: "csv", Headers: headers}
	for index, record := range records[1:] {
		rowNumber := index + 2
		if len(record) > limits.MaxColumns {
			return nil, fmt.Errorf("file has more than %d columns", limits.MaxColumns)
		}
		if allBlank(record) {
			continue
		}
		if len(table.Rows) >= limits.MaxRows {
			return nil, fmt.Errorf("file has more than %d data rows", limits.MaxRows)
		}
		row := fitRow(record, len(headers))
		if err := validateCellLengths(row, rowNumber, limits.MaxCellChars); err != nil {
			return nil, err
		}
		table.Rows = append(table.Rows, row)
		table.RowNumbers = append(table.RowNumbers, rowNumber)
	}
	if len(table.Rows) == 0 {
		return nil, fmt.Errorf("file has no data rows")
	}
	return table, nil
}

func detectDelimiter(data []byte) rune {
	inQuotes := false
	var comma, semicolon, tab int
	for _, b := range data {
		if b == '"' {
			inQuotes = !inQuotes
			continue
		}
		if inQuotes {
			continue
		}
		if b == '\n' || b == '\r' {
			if comma+semicolon+tab > 0 {
				break
			}
			continue
		}
		switch b {
		case ',':
			comma++
		case ';':
			semicolon++
		case '\t':
			tab++
		}
	}
	switch {
	case semicolon > comma && semicolon >= tab:
		return ';'
	case tab > comma && tab > semicolon:
		return '\t'
	default:
		return ','
	}
}

func trimCells(record []string) []string {
	out := make([]string, len(record))
	for i, cell := range record {
		out[i] = strings.TrimSpace(strings.TrimPrefix(cell, "\ufeff"))
	}
	return out
}

func trimTrailingEmpty(cells []string) []string {
	end := len(cells)
	for end > 0 && strings.TrimSpace(cells[end-1]) == "" {
		end--
	}
	return cells[:end]
}

func allBlank(cells []string) bool {
	for _, cell := range cells {
		if strings.TrimSpace(cell) != "" {
			return false
		}
	}
	return true
}

func fitRow(record []string, width int) []string {
	row := make([]string, width)
	copy(row, record)
	return row
}

func validateCellLengths(cells []string, rowNumber, maxChars int) error {
	for _, cell := range cells {
		if utf8.RuneCountInString(cell) > maxChars {
			return fmt.Errorf("cell at row %d exceeds %d characters", rowNumber, maxChars)
		}
	}
	return nil
}
