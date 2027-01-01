package domain

import "time"

// Shipping import row outcomes.
const (
	ImportOutcomeReady     = "ready"
	ImportOutcomeUnchanged = "unchanged"
	ImportOutcomeError     = "error"

	ImportResultApplied   = "applied"
	ImportResultUnchanged = "unchanged"
	ImportResultSkipped   = "skipped"
	ImportResultError     = "error"
)

// ShippingImportMapping maps logical update fields to zero-based column
// indexes in the imported sheet. Nil means "not mapped".
type ShippingImportMapping struct {
	OrderIDColumn      *int `json:"orderIdColumn"`
	TrackingColumn     *int `json:"trackingColumn"`
	StatusColumn       *int `json:"statusColumn"`
	OccurredAtColumn   *int `json:"occurredAtColumn"`
	ActualCostColumn   *int `json:"actualCostColumn"`
	CODCollectedColumn *int `json:"codCollectedColumn"`
	CODSettledColumn   *int `json:"codSettledColumn"`
	NoteColumn         *int `json:"noteColumn"`
}

// ShippingImportOptions tunes matching/apply behavior.
type ShippingImportOptions struct {
	ProviderCode string `json:"providerCode"`
}

// ShippingImportBatchSummary describes a previously applied import file.
type ShippingImportBatchSummary struct {
	ID             string    `json:"id"`
	FileName       string    `json:"fileName"`
	Format         string    `json:"format"`
	RowCount       int       `json:"rowCount"`
	AppliedCount   int       `json:"appliedCount"`
	UnchangedCount int       `json:"unchangedCount"`
	ErrorCount     int       `json:"errorCount"`
	SkippedCount   int       `json:"skippedCount"`
	AppliedAt      time.Time `json:"appliedAt"`
}

// ShippingImportInspection is the metadata returned before column mapping.
type ShippingImportInspection struct {
	FileName           string                      `json:"fileName"`
	Format             string                      `json:"format"`
	SHA256             string                      `json:"sha256"`
	Columns            []string                    `json:"columns"`
	SampleRows         [][]string                  `json:"sampleRows"`
	SuggestedMapping   ShippingImportMapping       `json:"suggestedMapping"`
	RowCount           int                         `json:"rowCount"`
	PreviouslyImported *ShippingImportBatchSummary `json:"previouslyImported,omitempty"`
}

// ShippingImportRowState is the compact before/after snapshot shown in the
// preview and stored in the import audit rows.
type ShippingImportRowState struct {
	Status          string `json:"status"`
	PaymentStatus   string `json:"paymentStatus"`
	TrackingNumber  string `json:"trackingNumber"`
	ActualCostCents *int64 `json:"actualCostCents"`
	EventStatus     string `json:"eventStatus,omitempty"`
	OccurredAt      string `json:"occurredAt,omitempty"`
}

// ShippingImportRow is one planned row in a dry-run preview.
type ShippingImportRow struct {
	RowNumber      int                    `json:"rowNumber"`
	Reference      string                 `json:"reference"`
	OrderID        string                 `json:"orderId"`
	CustomerName   string                 `json:"customerName"`
	Outcome        string                 `json:"outcome"`
	ErrorCode      string                 `json:"errorCode,omitempty"`
	Detail         string                 `json:"detail,omitempty"`
	Actions        []string               `json:"actions"`
	Before         ShippingImportRowState `json:"before"`
	After          ShippingImportRowState `json:"after"`
	Note           string                 `json:"note,omitempty"`
	OccurredAt     time.Time              `json:"occurredAt,omitempty"`
	OrderUpdatedAt string                 `json:"orderUpdatedAt,omitempty"`
}

// ShippingImportSummary counts preview outcomes.
type ShippingImportSummary struct {
	Total     int `json:"total"`
	Ready     int `json:"ready"`
	Unchanged int `json:"unchanged"`
	Errors    int `json:"errors"`
}

// ShippingImportPreviewCommand is the dry-run request.
type ShippingImportPreviewCommand struct {
	FilePath string
	Mapping  ShippingImportMapping
	Options  ShippingImportOptions
}

// ShippingImportPreview is the dry-run result. Previewing never writes data.
type ShippingImportPreview struct {
	FileName           string                      `json:"fileName"`
	Format             string                      `json:"format"`
	SHA256             string                      `json:"sha256"`
	RowCount           int                         `json:"rowCount"`
	Summary            ShippingImportSummary       `json:"summary"`
	Rows               []ShippingImportRow         `json:"rows"`
	PreviewDigest      string                      `json:"previewDigest"`
	PreviouslyImported *ShippingImportBatchSummary `json:"previouslyImported,omitempty"`
}

// ShippingImportApplyRequest is the explicit apply request. An empty
// SelectedRows slice means "all ready rows".
type ShippingImportApplyRequest struct {
	FilePath      string
	Mapping       ShippingImportMapping
	Options       ShippingImportOptions
	PreviewDigest string
	SelectedRows  []int
}

// ShippingImportResultRow reports the committed outcome of one file row.
type ShippingImportResultRow struct {
	RowNumber int      `json:"rowNumber"`
	OrderID   string   `json:"orderId"`
	Outcome   string   `json:"outcome"`
	ErrorCode string   `json:"errorCode,omitempty"`
	Detail    string   `json:"detail,omitempty"`
	Actions   []string `json:"actions"`
}

// ShippingImportApplyResult summarizes one applied import batch.
type ShippingImportApplyResult struct {
	BatchID   string                    `json:"batchId"`
	Applied   int                       `json:"applied"`
	Unchanged int                       `json:"unchanged"`
	Skipped   int                       `json:"skipped"`
	Errors    int                       `json:"errors"`
	Rows      []ShippingImportResultRow `json:"rows"`
}

// ShippingImportApplyRow carries one planned row into the atomic apply.
type ShippingImportApplyRow struct {
	ShippingImportRow
	Selected bool `json:"selected"`
}

// ShippingImportApplyBatch is the store-level atomic import command.
type ShippingImportApplyBatch struct {
	FileName    string
	Format      string
	FileSHA256  string
	MappingJSON string
	OptionsJSON string
	Rows        []ShippingImportApplyRow
}
