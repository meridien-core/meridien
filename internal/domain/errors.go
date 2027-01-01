package domain

import "errors"

var (
	// ErrNotFound is returned when a requested entity does not exist.
	ErrNotFound = errors.New("not found")

	// ErrInsufficientStock is returned when an order line or stock adjustment
	// would take stock below zero.
	ErrInsufficientStock = errors.New("insufficient stock")

	// ErrInvalidSKU is returned when a SKU is missing, unknown or inactive.
	ErrInvalidSKU = errors.New("invalid SKU")

	// ErrInvalidOrder is returned for structurally invalid order input.
	ErrInvalidOrder = errors.New("invalid order")

	// ErrInvalidProduct is returned for invalid product input.
	ErrInvalidProduct = errors.New("invalid product")

	// ErrDuplicateSKU is returned when a product SKU is already in use.
	ErrDuplicateSKU = errors.New("duplicate SKU")

	// ErrInvalidCustomer is returned for invalid customer input.
	ErrInvalidCustomer = errors.New("invalid customer")

	// ErrInvalidAddress is returned for invalid customer address input.
	ErrInvalidAddress = errors.New("invalid address")

	// ErrInvalidAddressField is returned for invalid custom address field input.
	ErrInvalidAddressField = errors.New("invalid address field")

	// ErrCustomerNotFound is returned when an order references a missing customer.
	ErrCustomerNotFound = errors.New("customer not found")

	// ErrInvalidTransition is returned for an unsupported order status change.
	ErrInvalidTransition = errors.New("invalid order status transition")

	// ErrOrderLocked is returned when editing an order that is no longer pending.
	ErrOrderLocked = errors.New("order is locked")

	// ErrInvalidSettings is returned for invalid business settings.
	ErrInvalidSettings = errors.New("invalid settings")

	// ErrInvalidCountryPack is returned for malformed or unsupported imported
	// country address-data packs.
	ErrInvalidCountryPack = errors.New("invalid country pack")

	// ErrInvalidShipping is returned for invalid shipping provider or
	// destination input.
	ErrInvalidShipping = errors.New("invalid shipping")

	// ErrInvalidShippingDataset is returned for malformed carrier zoning data.
	ErrInvalidShippingDataset = errors.New("invalid shipping dataset")

	// ErrInvalidImport is returned for malformed or unsupported reconciliation
	// import files or mappings.
	ErrInvalidImport = errors.New("invalid import")

	// ErrImportPreviewStale is returned when the database or source file changed
	// after the dry-run preview that the user approved.
	ErrImportPreviewStale = errors.New("import preview is stale")
)

// UserError is a wire-encoded error carrying a stable code and English message.
// Unwrap preserves errors.Is / errors.As checks against the original error.
type UserError struct {
	Code    string
	Message string
	Wire    string
	Err     error
}

func (e *UserError) Error() string { return e.Wire }
func (e *UserError) Unwrap() error { return e.Err }

var errorCodes = []struct {
	err  error
	code string
}{
	{ErrNotFound, "NOT_FOUND"},
	{ErrInsufficientStock, "INSUFFICIENT_STOCK"},
	{ErrInvalidSKU, "INVALID_SKU"},
	{ErrInvalidOrder, "INVALID_ORDER"},
	{ErrInvalidProduct, "INVALID_PRODUCT"},
	{ErrDuplicateSKU, "DUPLICATE_SKU"},
	{ErrInvalidCustomer, "INVALID_CUSTOMER"},
	{ErrInvalidAddress, "INVALID_ADDRESS"},
	{ErrInvalidAddressField, "INVALID_ADDRESS_FIELD"},
	{ErrCustomerNotFound, "CUSTOMER_NOT_FOUND"},
	{ErrInvalidTransition, "INVALID_TRANSITION"},
	{ErrOrderLocked, "ORDER_LOCKED"},
	{ErrInvalidSettings, "INVALID_SETTINGS"},
	{ErrInvalidCountryPack, "INVALID_COUNTRY_PACK"},
	{ErrInvalidShipping, "INVALID_SHIPPING"},
	{ErrInvalidShippingDataset, "INVALID_SHIPPING_DATASET"},
	{ErrInvalidImport, "INVALID_IMPORT"},
	{ErrImportPreviewStale, "IMPORT_PREVIEW_STALE"},
}

func codeForError(err error) string {
	for _, entry := range errorCodes {
		if errors.Is(err, entry.err) {
			return entry.code
		}
	}
	return "INTERNAL"
}

// Encode converts an error into a wire-friendly UserError with a stable code.
func Encode(err error) error {
	if err == nil {
		return nil
	}
	var existing *UserError
	if errors.As(err, &existing) {
		return err
	}
	message := err.Error()
	code := codeForError(err)
	wire := "__MERIDIEN_ERROR__" + `{"code":"` + code + `","message":` + quoteJSON(message) + `}`
	return &UserError{Code: code, Message: message, Wire: wire, Err: err}
}

func quoteJSON(value string) string {
	var out []byte
	out = append(out, '"')
	for _, r := range value {
		switch r {
		case '\\':
			out = append(out, '\\', '\\')
		case '"':
			out = append(out, '\\', '"')
		case '\n':
			out = append(out, '\\', 'n')
		case '\r':
			out = append(out, '\\', 'r')
		case '\t':
			out = append(out, '\\', 't')
		default:
			out = append(out, []byte(string(r))...)
		}
	}
	out = append(out, '"')
	return string(out)
}
