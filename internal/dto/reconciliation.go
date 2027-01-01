package dto

import "github.com/meridien-engine/meridien-desktop/internal/domain"

type ShippingImportMappingDTO struct {
	OrderIDColumn      *int `json:"orderIdColumn"`
	TrackingColumn     *int `json:"trackingColumn"`
	StatusColumn       *int `json:"statusColumn"`
	OccurredAtColumn   *int `json:"occurredAtColumn"`
	ActualCostColumn   *int `json:"actualCostColumn"`
	CODCollectedColumn *int `json:"codCollectedColumn"`
	CODSettledColumn   *int `json:"codSettledColumn"`
	NoteColumn         *int `json:"noteColumn"`
}

func copyColumnPtr(value *int) *int {
	if value == nil {
		return nil
	}
	copied := *value
	return &copied
}

func MappingDTOFromDomain(m domain.ShippingImportMapping) ShippingImportMappingDTO {
	return ShippingImportMappingDTO{
		OrderIDColumn:      copyColumnPtr(m.OrderIDColumn),
		TrackingColumn:     copyColumnPtr(m.TrackingColumn),
		StatusColumn:       copyColumnPtr(m.StatusColumn),
		OccurredAtColumn:   copyColumnPtr(m.OccurredAtColumn),
		ActualCostColumn:   copyColumnPtr(m.ActualCostColumn),
		CODCollectedColumn: copyColumnPtr(m.CODCollectedColumn),
		CODSettledColumn:   copyColumnPtr(m.CODSettledColumn),
		NoteColumn:         copyColumnPtr(m.NoteColumn),
	}
}

func (m ShippingImportMappingDTO) ToDomain() domain.ShippingImportMapping {
	return domain.ShippingImportMapping{
		OrderIDColumn:      copyColumnPtr(m.OrderIDColumn),
		TrackingColumn:     copyColumnPtr(m.TrackingColumn),
		StatusColumn:       copyColumnPtr(m.StatusColumn),
		OccurredAtColumn:   copyColumnPtr(m.OccurredAtColumn),
		ActualCostColumn:   copyColumnPtr(m.ActualCostColumn),
		CODCollectedColumn: copyColumnPtr(m.CODCollectedColumn),
		CODSettledColumn:   copyColumnPtr(m.CODSettledColumn),
		NoteColumn:         copyColumnPtr(m.NoteColumn),
	}
}

type ShippingImportOptionsInput struct {
	ProviderCode string `json:"providerCode"`
}

func (o ShippingImportOptionsInput) ToDomain() domain.ShippingImportOptions {
	return domain.ShippingImportOptions{ProviderCode: o.ProviderCode}
}

type ShippingImportPreviewInput struct {
	FilePath string                     `json:"filePath"`
	Mapping  ShippingImportMappingDTO   `json:"mapping"`
	Options  ShippingImportOptionsInput `json:"options"`
}

type ShippingImportApplyInput struct {
	FilePath      string                     `json:"filePath"`
	Mapping       ShippingImportMappingDTO   `json:"mapping"`
	Options       ShippingImportOptionsInput `json:"options"`
	PreviewDigest string                     `json:"previewDigest"`
	SelectedRows  []int                      `json:"selectedRows"`
}

type ShippingImportBatchSummaryDTO struct {
	ID             string `json:"id"`
	FileName       string `json:"fileName"`
	Format         string `json:"format"`
	RowCount       int    `json:"rowCount"`
	AppliedCount   int    `json:"appliedCount"`
	UnchangedCount int    `json:"unchangedCount"`
	ErrorCount     int    `json:"errorCount"`
	SkippedCount   int    `json:"skippedCount"`
	AppliedAt      string `json:"appliedAt"`
}

func importBatchSummaryFromDomain(summary *domain.ShippingImportBatchSummary) *ShippingImportBatchSummaryDTO {
	if summary == nil {
		return nil
	}
	return &ShippingImportBatchSummaryDTO{
		ID:             summary.ID,
		FileName:       summary.FileName,
		Format:         summary.Format,
		RowCount:       summary.RowCount,
		AppliedCount:   summary.AppliedCount,
		UnchangedCount: summary.UnchangedCount,
		ErrorCount:     summary.ErrorCount,
		SkippedCount:   summary.SkippedCount,
		AppliedAt:      formatTime(summary.AppliedAt),
	}
}

type ShippingImportInspectionDTO struct {
	FileName           string                         `json:"fileName"`
	Format             string                         `json:"format"`
	SHA256             string                         `json:"sha256"`
	Columns            []string                       `json:"columns"`
	SampleRows         [][]string                     `json:"sampleRows"`
	SuggestedMapping   ShippingImportMappingDTO       `json:"suggestedMapping"`
	RowCount           int                            `json:"rowCount"`
	PreviouslyImported *ShippingImportBatchSummaryDTO `json:"previouslyImported,omitempty"`
}

func ShippingImportInspectionFromDomain(inspection *domain.ShippingImportInspection) ShippingImportInspectionDTO {
	if inspection == nil {
		return ShippingImportInspectionDTO{}
	}
	columns := make([]string, len(inspection.Columns))
	copy(columns, inspection.Columns)
	sample := make([][]string, 0, len(inspection.SampleRows))
	for _, row := range inspection.SampleRows {
		copied := make([]string, len(row))
		copy(copied, row)
		sample = append(sample, copied)
	}
	return ShippingImportInspectionDTO{
		FileName:           inspection.FileName,
		Format:             inspection.Format,
		SHA256:             inspection.SHA256,
		Columns:            columns,
		SampleRows:         sample,
		SuggestedMapping:   MappingDTOFromDomain(inspection.SuggestedMapping),
		RowCount:           inspection.RowCount,
		PreviouslyImported: importBatchSummaryFromDomain(inspection.PreviouslyImported),
	}
}

type ShippingImportRowStateDTO struct {
	Status          string `json:"status"`
	PaymentStatus   string `json:"paymentStatus"`
	TrackingNumber  string `json:"trackingNumber"`
	ActualCostCents *int64 `json:"actualCostCents"`
	EventStatus     string `json:"eventStatus,omitempty"`
	OccurredAt      string `json:"occurredAt,omitempty"`
}

func importRowStateFromDomain(state domain.ShippingImportRowState) ShippingImportRowStateDTO {
	var actual *int64
	if state.ActualCostCents != nil {
		value := *state.ActualCostCents
		actual = &value
	}
	return ShippingImportRowStateDTO{
		Status:          state.Status,
		PaymentStatus:   state.PaymentStatus,
		TrackingNumber:  state.TrackingNumber,
		ActualCostCents: actual,
		EventStatus:     state.EventStatus,
		OccurredAt:      state.OccurredAt,
	}
}

type ShippingImportRowDTO struct {
	RowNumber    int                       `json:"rowNumber"`
	Reference    string                    `json:"reference"`
	OrderID      string                    `json:"orderId"`
	CustomerName string                    `json:"customerName"`
	Outcome      string                    `json:"outcome"`
	ErrorCode    string                    `json:"errorCode,omitempty"`
	Detail       string                    `json:"detail,omitempty"`
	Actions      []string                  `json:"actions"`
	Before       ShippingImportRowStateDTO `json:"before"`
	After        ShippingImportRowStateDTO `json:"after"`
	Note         string                    `json:"note,omitempty"`
	OccurredAt   string                    `json:"occurredAt,omitempty"`
}

type ShippingImportSummaryDTO struct {
	Total     int `json:"total"`
	Ready     int `json:"ready"`
	Unchanged int `json:"unchanged"`
	Errors    int `json:"errors"`
}

type ShippingImportPreviewDTO struct {
	FileName           string                         `json:"fileName"`
	Format             string                         `json:"format"`
	SHA256             string                         `json:"sha256"`
	RowCount           int                            `json:"rowCount"`
	Summary            ShippingImportSummaryDTO       `json:"summary"`
	Rows               []ShippingImportRowDTO         `json:"rows"`
	PreviewDigest      string                         `json:"previewDigest"`
	PreviouslyImported *ShippingImportBatchSummaryDTO `json:"previouslyImported,omitempty"`
}

func ShippingImportPreviewFromDomain(preview *domain.ShippingImportPreview) ShippingImportPreviewDTO {
	if preview == nil {
		return ShippingImportPreviewDTO{}
	}
	rows := make([]ShippingImportRowDTO, 0, len(preview.Rows))
	for _, row := range preview.Rows {
		actions := make([]string, len(row.Actions))
		copy(actions, row.Actions)
		rows = append(rows, ShippingImportRowDTO{
			RowNumber:    row.RowNumber,
			Reference:    row.Reference,
			OrderID:      row.OrderID,
			CustomerName: row.CustomerName,
			Outcome:      row.Outcome,
			ErrorCode:    row.ErrorCode,
			Detail:       row.Detail,
			Actions:      actions,
			Before:       importRowStateFromDomain(row.Before),
			After:        importRowStateFromDomain(row.After),
			Note:         row.Note,
			OccurredAt:   formatTime(row.OccurredAt),
		})
	}
	return ShippingImportPreviewDTO{
		FileName: preview.FileName,
		Format:   preview.Format,
		SHA256:   preview.SHA256,
		RowCount: preview.RowCount,
		Summary: ShippingImportSummaryDTO{
			Total:     preview.Summary.Total,
			Ready:     preview.Summary.Ready,
			Unchanged: preview.Summary.Unchanged,
			Errors:    preview.Summary.Errors,
		},
		Rows:               rows,
		PreviewDigest:      preview.PreviewDigest,
		PreviouslyImported: importBatchSummaryFromDomain(preview.PreviouslyImported),
	}
}

type ShippingImportResultRowDTO struct {
	RowNumber int      `json:"rowNumber"`
	OrderID   string   `json:"orderId"`
	Outcome   string   `json:"outcome"`
	ErrorCode string   `json:"errorCode,omitempty"`
	Detail    string   `json:"detail,omitempty"`
	Actions   []string `json:"actions"`
}

type ShippingImportResultDTO struct {
	BatchID   string                       `json:"batchId"`
	Applied   int                          `json:"applied"`
	Unchanged int                          `json:"unchanged"`
	Skipped   int                          `json:"skipped"`
	Errors    int                          `json:"errors"`
	Rows      []ShippingImportResultRowDTO `json:"rows"`
}

func ShippingImportResultFromDomain(result *domain.ShippingImportApplyResult) ShippingImportResultDTO {
	if result == nil {
		return ShippingImportResultDTO{}
	}
	rows := make([]ShippingImportResultRowDTO, 0, len(result.Rows))
	for _, row := range result.Rows {
		actions := make([]string, len(row.Actions))
		copy(actions, row.Actions)
		rows = append(rows, ShippingImportResultRowDTO{
			RowNumber: row.RowNumber,
			OrderID:   row.OrderID,
			Outcome:   row.Outcome,
			ErrorCode: row.ErrorCode,
			Detail:    row.Detail,
			Actions:   actions,
		})
	}
	return ShippingImportResultDTO{
		BatchID:   result.BatchID,
		Applied:   result.Applied,
		Unchanged: result.Unchanged,
		Skipped:   result.Skipped,
		Errors:    result.Errors,
		Rows:      rows,
	}
}
