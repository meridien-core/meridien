// Package reconcile implements local CSV/XLSX courier reconciliation imports:
// inspect, dry-run preview and atomic apply. It is independent of Wails so a
// future CLI can call the same operations with --json/--dry-run.
package reconcile

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
	"github.com/meridien-engine/meridien-desktop/internal/tabular"
)

type Service struct {
	repo   domain.ReconciliationRepository
	limits tabular.Limits
}

func NewService(repo domain.ReconciliationRepository) *Service {
	return &Service{repo: repo, limits: tabular.DefaultLimits()}
}

type parsedFile struct {
	fileName string
	format   string
	sha256   string
	table    *tabular.Table
}

func (s *Service) parseFile(path string) (*parsedFile, error) {
	limits := s.limits
	if limits.MaxFileBytes <= 0 {
		limits = tabular.DefaultLimits()
	}
	path = strings.TrimSpace(path)
	if path == "" {
		return nil, fmt.Errorf("%w: file path is required", domain.ErrInvalidImport)
	}
	cleaned := filepath.Clean(path)
	info, err := os.Stat(cleaned)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("%w: file not found", domain.ErrInvalidImport)
		}
		return nil, fmt.Errorf("%w: cannot read file: %v", domain.ErrInvalidImport, err)
	}
	if info.IsDir() {
		return nil, fmt.Errorf("%w: path is a folder, not a file", domain.ErrInvalidImport)
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("%w: path is not a regular file", domain.ErrInvalidImport)
	}
	format := ""
	switch strings.ToLower(filepath.Ext(cleaned)) {
	case ".csv":
		format = "csv"
	case ".xlsx":
		format = "xlsx"
	default:
		return nil, fmt.Errorf("%w: unsupported file type %q (use .csv or .xlsx)", domain.ErrInvalidImport, filepath.Ext(cleaned))
	}
	if info.Size() > int64(limits.MaxFileBytes) {
		return nil, fmt.Errorf("%w: file is too large (maximum %d MB)", domain.ErrInvalidImport, limits.MaxFileBytes/(1024*1024))
	}
	file, err := os.Open(cleaned)
	if err != nil {
		return nil, fmt.Errorf("%w: cannot open file: %v", domain.ErrInvalidImport, err)
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, int64(limits.MaxFileBytes)+1))
	if err != nil {
		return nil, fmt.Errorf("%w: cannot read file: %v", domain.ErrInvalidImport, err)
	}
	if len(data) > limits.MaxFileBytes {
		return nil, fmt.Errorf("%w: file is too large (maximum %d MB)", domain.ErrInvalidImport, limits.MaxFileBytes/(1024*1024))
	}
	table, err := tabular.Parse(data, format, limits)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", domain.ErrInvalidImport, err)
	}
	sum := sha256.Sum256(data)
	return &parsedFile{
		fileName: filepath.Base(cleaned),
		format:   format,
		sha256:   hex.EncodeToString(sum[:]),
		table:    table,
	}, nil
}

// InspectFile parses headers and sample rows without changing any data.
func (s *Service) InspectFile(ctx context.Context, path string) (*domain.ShippingImportInspection, error) {
	parsed, err := s.parseFile(path)
	if err != nil {
		return nil, err
	}
	sample := make([][]string, 0)
	limit := len(parsed.table.Rows)
	if limit > 20 {
		limit = 20
	}
	for i := 0; i < limit; i++ {
		row := make([]string, len(parsed.table.Rows[i]))
		copy(row, parsed.table.Rows[i])
		sample = append(sample, row)
	}
	previously, err := s.repo.LatestImportByHash(ctx, parsed.sha256)
	if err != nil {
		return nil, err
	}
	columns := make([]string, len(parsed.table.Headers))
	copy(columns, parsed.table.Headers)
	return &domain.ShippingImportInspection{
		FileName:           parsed.fileName,
		Format:             parsed.format,
		SHA256:             parsed.sha256,
		Columns:            columns,
		SampleRows:         sample,
		SuggestedMapping:   suggestImportMapping(parsed.table.Headers),
		RowCount:           len(parsed.table.Rows),
		PreviouslyImported: previously,
	}, nil
}

// Preview validates the file and every row against current data without
// writing anything.
func (s *Service) Preview(ctx context.Context, cmd domain.ShippingImportPreviewCommand) (*domain.ShippingImportPreview, error) {
	parsed, err := s.parseFile(cmd.FilePath)
	if err != nil {
		return nil, err
	}
	return s.previewParsed(ctx, parsed, cmd.Mapping, cmd.Options)
}

func (s *Service) previewParsed(
	ctx context.Context,
	parsed *parsedFile,
	mapping domain.ShippingImportMapping,
	options domain.ShippingImportOptions,
) (*domain.ShippingImportPreview, error) {
	if err := validateImportMapping(mapping, len(parsed.table.Headers)); err != nil {
		return nil, fmt.Errorf("%w: %v", domain.ErrInvalidImport, err)
	}
	options.ProviderCode = strings.TrimSpace(options.ProviderCode)
	rows, err := planImportRows(ctx, s.repo, parsed.table, mapping, options)
	if err != nil {
		return nil, err
	}
	summary := domain.ShippingImportSummary{Total: len(rows)}
	for _, row := range rows {
		switch row.Outcome {
		case domain.ImportOutcomeReady:
			summary.Ready++
		case domain.ImportOutcomeUnchanged:
			summary.Unchanged++
		default:
			summary.Errors++
		}
	}
	digest, err := previewDigest(parsed.sha256, mapping, options, rows)
	if err != nil {
		return nil, err
	}
	previously, err := s.repo.LatestImportByHash(ctx, parsed.sha256)
	if err != nil {
		return nil, err
	}
	return &domain.ShippingImportPreview{
		FileName:           parsed.fileName,
		Format:             parsed.format,
		SHA256:             parsed.sha256,
		RowCount:           len(rows),
		Summary:            summary,
		Rows:               rows,
		PreviewDigest:      digest,
		PreviouslyImported: previously,
	}, nil
}

func previewDigest(
	fileSHA string,
	mapping domain.ShippingImportMapping,
	options domain.ShippingImportOptions,
	rows []domain.ShippingImportRow,
) (string, error) {
	type digestRow struct {
		RowNumber      int                           `json:"rowNumber"`
		Reference      string                        `json:"reference"`
		OrderID        string                        `json:"orderId"`
		OrderUpdatedAt string                        `json:"orderUpdatedAt"`
		Outcome        string                        `json:"outcome"`
		ErrorCode      string                        `json:"errorCode"`
		Actions        []string                      `json:"actions"`
		Before         domain.ShippingImportRowState `json:"before"`
		After          domain.ShippingImportRowState `json:"after"`
		Note           string                        `json:"note"`
		OccurredAt     string                        `json:"occurredAt"`
	}
	payload := struct {
		FileSHA string                       `json:"fileSha256"`
		Mapping domain.ShippingImportMapping `json:"mapping"`
		Options domain.ShippingImportOptions `json:"options"`
		Rows    []digestRow                  `json:"rows"`
	}{
		FileSHA: fileSHA,
		Mapping: mapping,
		Options: options,
		Rows:    make([]digestRow, 0, len(rows)),
	}
	for _, row := range rows {
		actions := row.Actions
		if actions == nil {
			actions = []string{}
		}
		occurred := ""
		if !row.OccurredAt.IsZero() {
			occurred = formatImportTime(row.OccurredAt)
		}
		payload.Rows = append(payload.Rows, digestRow{
			RowNumber:      row.RowNumber,
			Reference:      row.Reference,
			OrderID:        row.OrderID,
			OrderUpdatedAt: row.OrderUpdatedAt,
			Outcome:        row.Outcome,
			ErrorCode:      row.ErrorCode,
			Actions:        actions,
			Before:         row.Before,
			After:          row.After,
			Note:           row.Note,
			OccurredAt:     occurred,
		})
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("build preview digest: %w", err)
	}
	sum := sha256.Sum256(encoded)
	return hex.EncodeToString(sum[:]), nil
}

// Apply revalidates the preview digest and commits all selected ready rows in
// one transaction. Any stale data aborts the whole batch.
func (s *Service) Apply(ctx context.Context, cmd domain.ShippingImportApplyRequest) (*domain.ShippingImportApplyResult, error) {
	if strings.TrimSpace(cmd.PreviewDigest) == "" {
		return nil, fmt.Errorf("%w: preview digest is required", domain.ErrInvalidImport)
	}
	parsed, err := s.parseFile(cmd.FilePath)
	if err != nil {
		return nil, err
	}
	preview, err := s.previewParsed(ctx, parsed, cmd.Mapping, cmd.Options)
	if err != nil {
		return nil, err
	}
	if !strings.EqualFold(strings.TrimSpace(cmd.PreviewDigest), preview.PreviewDigest) {
		return nil, fmt.Errorf("%w: the file or order data changed after preview; refresh the preview", domain.ErrImportPreviewStale)
	}
	selected := make(map[int]bool)
	if len(cmd.SelectedRows) == 0 {
		for _, row := range preview.Rows {
			if row.Outcome == domain.ImportOutcomeReady {
				selected[row.RowNumber] = true
			}
		}
	} else {
		known := make(map[int]bool, len(preview.Rows))
		for _, row := range preview.Rows {
			known[row.RowNumber] = true
		}
		for _, rowNumber := range cmd.SelectedRows {
			if !known[rowNumber] {
				return nil, fmt.Errorf("%w: selected row %d is not in the preview", domain.ErrInvalidImport, rowNumber)
			}
			selected[rowNumber] = true
		}
	}
	readySelected := 0
	applyRows := make([]domain.ShippingImportApplyRow, 0, len(preview.Rows))
	for _, row := range preview.Rows {
		isSelected := selected[row.RowNumber]
		if isSelected && row.Outcome == domain.ImportOutcomeReady {
			readySelected++
		}
		applyRows = append(applyRows, domain.ShippingImportApplyRow{
			ShippingImportRow: row,
			Selected:          isSelected,
		})
	}
	if readySelected == 0 {
		return nil, fmt.Errorf("%w: select at least one ready row to apply", domain.ErrInvalidImport)
	}
	mappingJSON, err := json.Marshal(cmd.Mapping)
	if err != nil {
		return nil, fmt.Errorf("encode import mapping: %w", err)
	}
	options := cmd.Options
	options.ProviderCode = strings.TrimSpace(options.ProviderCode)
	optionsJSON, err := json.Marshal(options)
	if err != nil {
		return nil, fmt.Errorf("encode import options: %w", err)
	}
	result, err := s.repo.ApplyShippingImport(ctx, domain.ShippingImportApplyBatch{
		FileName:    parsed.fileName,
		Format:      parsed.format,
		FileSHA256:  parsed.sha256,
		MappingJSON: string(mappingJSON),
		OptionsJSON: string(optionsJSON),
		Rows:        applyRows,
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}
