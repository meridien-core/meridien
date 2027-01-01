package tabular

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"path"
	"strconv"
	"strings"
)

type xlsxWorkbook struct {
	Sheets []xlsxSheet `xml:"sheets>sheet"`
}

type xlsxSheet struct {
	Name string `xml:"name,attr"`
	RID  string `xml:"id,attr"`
}

type xlsxRelationships struct {
	Relationships []xlsxRelationship `xml:"Relationship"`
}

type xlsxRelationship struct {
	ID     string `xml:"Id,attr"`
	Type   string `xml:"Type,attr"`
	Target string `xml:"Target,attr"`
}

type xlsxWorksheet struct {
	Rows []xlsxRow `xml:"sheetData>row"`
}

type xlsxRow struct {
	R     int        `xml:"r,attr"`
	Cells []xlsxCell `xml:"c"`
}

type xlsxCell struct {
	Ref    string     `xml:"r,attr"`
	Type   string     `xml:"t,attr"`
	Value  string     `xml:"v"`
	Inline xlsxInline `xml:"is"`
}

type xlsxInline struct {
	Text string    `xml:"t"`
	Runs []xlsxRun `xml:"r"`
}

type xlsxRun struct {
	Text string `xml:"t"`
}

func parseXLSX(data []byte, limits Limits) (*Table, error) {
	reader, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("malformed XLSX workbook: %w", err)
	}
	files := make(map[string]*zip.File, len(reader.File))
	for _, file := range reader.File {
		files[strings.TrimPrefix(strings.ReplaceAll(file.Name, "\\", "/"), "/")] = file
	}

	workbookData, err := readZipPart(files, "xl/workbook.xml")
	if err != nil {
		return nil, fmt.Errorf("malformed XLSX workbook: %w", err)
	}
	var workbook xlsxWorkbook
	if err := xml.Unmarshal(workbookData, &workbook); err != nil {
		return nil, fmt.Errorf("malformed XLSX workbook: %w", err)
	}
	sheetPath := "xl/worksheets/sheet1.xml"
	if len(workbook.Sheets) > 0 {
		rid := strings.TrimSpace(workbook.Sheets[0].RID)
		if rid != "" {
			if relData, err := readZipPart(files, "xl/_rels/workbook.xml.rels"); err == nil {
				var rels xlsxRelationships
				if xml.Unmarshal(relData, &rels) == nil {
					for _, rel := range rels.Relationships {
						if rel.ID == rid && strings.TrimSpace(rel.Target) != "" {
							sheetPath = resolveWorkbookTarget(rel.Target)
							break
						}
					}
				}
			}
		}
	}
	sheetData, err := readZipPart(files, sheetPath)
	if err != nil {
		// Some minimal writers omit relationship details; try the first sheet.
		sheetData, err = readZipPart(files, "xl/worksheets/sheet1.xml")
		if err != nil {
			return nil, fmt.Errorf("workbook has no readable first worksheet")
		}
	}

	var shared []string
	if sharedData, err := readZipPart(files, "xl/sharedStrings.xml"); err == nil {
		shared, err = parseSharedStrings(sharedData)
		if err != nil {
			return nil, fmt.Errorf("malformed shared strings: %w", err)
		}
	}

	var sheet xlsxWorksheet
	if err := xml.Unmarshal(sheetData, &sheet); err != nil {
		return nil, fmt.Errorf("malformed worksheet: %w", err)
	}
	if len(sheet.Rows) == 0 {
		return nil, fmt.Errorf("worksheet has no rows")
	}

	type rawRow struct {
		number int
		cells  []string
	}
	rows := make([]rawRow, 0, len(sheet.Rows))
	lastRowNumber := 0
	for _, xmlRow := range sheet.Rows {
		rowNumber := xmlRow.R
		if rowNumber <= 0 {
			rowNumber = lastRowNumber + 1
		}
		if rowNumber <= lastRowNumber {
			rowNumber = lastRowNumber + 1
		}
		lastRowNumber = rowNumber
		maxWidth := 0
		for _, cell := range xmlRow.Cells {
			if idx, ok := cellColumnIndex(cell.Ref); ok && idx+1 > maxWidth {
				maxWidth = idx + 1
			}
		}
		if maxWidth > limits.MaxColumns {
			return nil, fmt.Errorf("worksheet has more than %d columns", limits.MaxColumns)
		}
		if len(xmlRow.Cells) > limits.MaxColumns {
			return nil, fmt.Errorf("worksheet has more than %d columns", limits.MaxColumns)
		}
		width := 0
		for _, cell := range xmlRow.Cells {
			if idx, ok := cellColumnIndex(cell.Ref); ok {
				width = maxInt(width, idx+1)
			}
		}
		width = maxInt(width, len(xmlRow.Cells))
		if width == 0 {
			continue
		}
		values := make([]string, width)
		nextCol := 0
		for _, cell := range xmlRow.Cells {
			col := nextCol
			if idx, ok := cellColumnIndex(cell.Ref); ok {
				col = idx
			}
			nextCol = col + 1
			if col >= limits.MaxColumns {
				return nil, fmt.Errorf("worksheet has more than %d columns", limits.MaxColumns)
			}
			value, err := xlsxCellValue(cell, shared)
			if err != nil {
				return nil, fmt.Errorf("row %d: %w", rowNumber, err)
			}
			values[col] = value
		}
		if allBlank(values) {
			continue
		}
		rows = append(rows, rawRow{number: rowNumber, cells: values})
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("worksheet is empty")
	}

	header := trimTrailingEmpty(trimCells(rows[0].cells))
	if len(header) == 0 {
		return nil, fmt.Errorf("worksheet has no header row")
	}
	if err := validateCellLengths(header, rows[0].number, limits.MaxCellChars); err != nil {
		return nil, err
	}
	table := &Table{Format: "xlsx", Headers: header}
	for _, row := range rows[1:] {
		if len(table.Rows) >= limits.MaxRows {
			return nil, fmt.Errorf("file has more than %d data rows", limits.MaxRows)
		}
		fitted := fitRow(row.cells, len(header))
		if err := validateCellLengths(fitted, row.number, limits.MaxCellChars); err != nil {
			return nil, err
		}
		table.Rows = append(table.Rows, fitted)
		table.RowNumbers = append(table.RowNumbers, row.number)
	}
	if len(table.Rows) == 0 {
		return nil, fmt.Errorf("worksheet has no data rows")
	}
	return table, nil
}

func readZipPart(files map[string]*zip.File, name string) ([]byte, error) {
	file, ok := files[name]
	if !ok {
		return nil, fmt.Errorf("missing %s", name)
	}
	reader, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	data, err := io.ReadAll(io.LimitReader(reader, maxXLSXPartBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxXLSXPartBytes {
		return nil, fmt.Errorf("%s is too large", name)
	}
	return data, nil
}

func resolveWorkbookTarget(target string) string {
	target = strings.TrimSpace(strings.ReplaceAll(target, "\\", "/"))
	if strings.HasPrefix(target, "/") {
		return strings.TrimPrefix(target, "/")
	}
	return path.Clean(path.Join("xl", target))
}

func parseSharedStrings(data []byte) ([]string, error) {
	decoder := xml.NewDecoder(bytes.NewReader(data))
	out := make([]string, 0)
	var builder strings.Builder
	inSI := false
	inText := false
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		switch value := token.(type) {
		case xml.StartElement:
			if value.Name.Local == "si" {
				inSI = true
				builder.Reset()
			} else if inSI && value.Name.Local == "t" {
				inText = true
			}
		case xml.CharData:
			if inSI && inText {
				builder.Write([]byte(value))
			}
		case xml.EndElement:
			if value.Name.Local == "t" {
				inText = false
			} else if value.Name.Local == "si" && inSI {
				out = append(out, builder.String())
				inSI = false
			}
		}
	}
	return out, nil
}

func xlsxCellValue(cell xlsxCell, shared []string) (string, error) {
	switch cell.Type {
	case "s":
		raw := strings.TrimSpace(cell.Value)
		if raw == "" {
			return "", nil
		}
		index, err := strconv.Atoi(raw)
		if err != nil || index < 0 || index >= len(shared) {
			return "", fmt.Errorf("invalid shared string reference %q", raw)
		}
		return shared[index], nil
	case "inlineStr":
		var builder strings.Builder
		builder.WriteString(cell.Inline.Text)
		for _, run := range cell.Inline.Runs {
			builder.WriteString(run.Text)
		}
		if builder.Len() == 0 {
			return cell.Value, nil
		}
		return builder.String(), nil
	case "str", "b", "e":
		return cell.Value, nil
	default:
		return cell.Value, nil
	}
}

// cellColumnIndex converts an A1-style cell reference ("AB12") to a zero-based
// column index.
func cellColumnIndex(ref string) (int, bool) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return 0, false
	}
	index := 0
	letters := 0
	for _, r := range ref {
		if r >= 'A' && r <= 'Z' {
			index = index*26 + int(r-'A'+1)
			letters++
			continue
		}
		if r >= 'a' && r <= 'z' {
			index = index*26 + int(r-'a'+1)
			letters++
			continue
		}
		break
	}
	if letters == 0 || index <= 0 {
		return 0, false
	}
	return index - 1, true
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
