package domain

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func decodeWire(t *testing.T, err error) (string, string) {
	t.Helper()
	raw := err.Error()
	if !strings.HasPrefix(raw, "__MERIDIEN_ERROR__") {
		t.Fatalf("expected wire marker, got %q", raw)
	}
	var payload struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal([]byte(strings.TrimPrefix(raw, "__MERIDIEN_ERROR__")), &payload); err != nil {
		t.Fatalf("decode wire payload: %v (%q)", err, raw)
	}
	return payload.Code, payload.Message
}

func TestEncodeNil(t *testing.T) {
	if Encode(nil) != nil {
		t.Fatal("expected nil")
	}
}

func TestEncodeStableCodesAndSentinelPreservation(t *testing.T) {
	cases := []struct {
		name string
		err  error
		code string
	}{
		{"not found", ErrNotFound, "NOT_FOUND"},
		{"stock", ErrInsufficientStock, "INSUFFICIENT_STOCK"},
		{"sku", ErrInvalidSKU, "INVALID_SKU"},
		{"order", ErrInvalidOrder, "INVALID_ORDER"},
		{"product", ErrInvalidProduct, "INVALID_PRODUCT"},
		{"duplicate sku", ErrDuplicateSKU, "DUPLICATE_SKU"},
		{"customer", ErrInvalidCustomer, "INVALID_CUSTOMER"},
		{"address", ErrInvalidAddress, "INVALID_ADDRESS"},
		{"address field", ErrInvalidAddressField, "INVALID_ADDRESS_FIELD"},
		{"customer not found", ErrCustomerNotFound, "CUSTOMER_NOT_FOUND"},
		{"transition", ErrInvalidTransition, "INVALID_TRANSITION"},
		{"locked", ErrOrderLocked, "ORDER_LOCKED"},
		{"settings", ErrInvalidSettings, "INVALID_SETTINGS"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			encoded := Encode(tc.err)
			code, message := decodeWire(t, encoded)
			if code != tc.code {
				t.Fatalf("code = %q, want %q", code, tc.code)
			}
			if message != tc.err.Error() {
				t.Fatalf("message = %q, want %q", message, tc.err.Error())
			}
			if !errors.Is(encoded, tc.err) {
				t.Fatalf("errors.Is lost sentinel for %s", tc.err)
			}
			var userErr *UserError
			if !errors.As(encoded, &userErr) || userErr.Code != tc.code {
				t.Fatalf("expected UserError with code %q, got %#v", tc.code, encoded)
			}
		})
	}
}

func TestEncodeWrappedDetail(t *testing.T) {
	err := fmt.Errorf("%w: option 2 needs a name", ErrInvalidProduct)
	code, message := decodeWire(t, Encode(err))
	if code != "INVALID_PRODUCT" {
		t.Fatalf("code = %q", code)
	}
	if message != "invalid product: option 2 needs a name" {
		t.Fatalf("message = %q", message)
	}
	if !errors.Is(Encode(err), ErrInvalidProduct) {
		t.Fatal("expected errors.Is to preserve wrapped sentinel")
	}
}

func TestEncodeIsIdempotent(t *testing.T) {
	first := Encode(ErrOrderLocked)
	second := Encode(first)
	if first != second {
		t.Fatal("expected already encoded error to be returned unchanged")
	}
}

func TestEncodeInternalAndJSONEscaping(t *testing.T) {
	code, message := decodeWire(t, Encode(errors.New("boom \"quoted\"\nline")))
	if code != "INTERNAL" {
		t.Fatalf("code = %q", code)
	}
	if message != "boom \"quoted\"\nline" {
		t.Fatalf("message = %q", message)
	}
}
