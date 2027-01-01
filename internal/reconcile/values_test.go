package reconcile

import (
	"testing"
	"time"
)

func TestParseImportMoney(t *testing.T) {
	valid := map[string]int64{
		"0":           0,
		"45":          4500,
		"45.5":        4550,
		"45.50":       4550,
		"1,234.56":    123456,
		" 1,234 ":     123400,
		"10000000.00": 1_000_000_000,
	}
	for raw, want := range valid {
		got, err := parseImportMoney(raw)
		if err != nil {
			t.Errorf("parse %q: %v", raw, err)
			continue
		}
		if got == nil || *got != want {
			t.Errorf("parse %q = %v, want %d", raw, got, want)
		}
	}
	if got, err := parseImportMoney("   "); err != nil || got != nil {
		t.Errorf("blank money = %v, %v; want nil, nil", got, err)
	}
	for _, raw := range []string{"-1", "+1", "1.234", "1.", ".5", "12,34", "1,2345", "abc", "10000000.01", "1,,000"} {
		if _, err := parseImportMoney(raw); err == nil {
			t.Errorf("expected error for %q", raw)
		}
	}
}

func TestParseImportBool(t *testing.T) {
	truthy := []string{"yes", "YES", "true", "1", "y", "settled", "نعم"}
	for _, raw := range truthy {
		value, provided, err := parseImportBool(raw)
		if err != nil || !provided || !value {
			t.Errorf("parse %q = %v, %v, %v; want true", raw, value, provided, err)
		}
	}
	falsey := []string{"no", "false", "0", "n", "not settled", "unsettled", "لا"}
	for _, raw := range falsey {
		value, provided, err := parseImportBool(raw)
		if err != nil || !provided || value {
			t.Errorf("parse %q = %v, %v, %v; want false", raw, value, provided, err)
		}
	}
	if _, provided, err := parseImportBool("  "); err != nil || provided {
		t.Errorf("blank bool = %v, %v", provided, err)
	}
	if _, _, err := parseImportBool("maybe"); err == nil {
		t.Error("expected error for maybe")
	}
}

func TestParseCarrierStatusAliases(t *testing.T) {
	valid := map[string]string{
		"in transit":         "in_transit",
		"Picked Up":          "in_transit",
		"out-for-delivery":   "out_for_delivery",
		"failed delivery":    "failed_attempt",
		"DELIVERED":          "delivered",
		"returned to sender": "returned",
		"مرتجع":               "returned",
	}
	for raw, want := range valid {
		got, err := parseCarrierStatus(raw)
		if err != nil || got != want {
			t.Errorf("parse %q = %q, %v; want %q", raw, got, err, want)
		}
	}
	if got, err := parseCarrierStatus(" "); err != nil || got != "" {
		t.Errorf("blank status = %q, %v", got, err)
	}
	for _, raw := range []string{"prepared", "shipped", "unknown", "picked_up_pending"} {
		if _, err := parseCarrierStatus(raw); err == nil {
			t.Errorf("expected error for %q", raw)
		}
	}
}

func TestParseImportDateAndExcelSerial(t *testing.T) {
	iso, err := parseImportDate("2026-02-01")
	if err != nil || !iso.Equal(time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("iso date = %v, %v", iso, err)
	}
	withZone, err := parseImportDate("2026-02-01T12:30:00+02:00")
	if err != nil || !withZone.Equal(time.Date(2026, 2, 1, 10, 30, 0, 0, time.UTC)) {
		t.Fatalf("rfc3339 = %v, %v", withZone, err)
	}
	dmy, err := parseImportDate("31/01/2026")
	if err != nil || !dmy.Equal(time.Date(2026, 1, 31, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("dd/mm/yyyy = %v, %v", dmy, err)
	}
	serial, err := parseImportDate("46054")
	if err != nil || !serial.Equal(time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("excel serial = %v, %v", serial, err)
	}
	serialFraction, err := parseImportDate("46054.5")
	if err != nil || !serialFraction.Equal(time.Date(2026, 2, 1, 12, 0, 0, 0, time.UTC)) {
		t.Fatalf("excel serial fraction = %v, %v", serialFraction, err)
	}
	if got, err := parseImportDate(""); err != nil || !got.IsZero() {
		t.Fatalf("blank date = %v, %v", got, err)
	}
	for _, raw := range []string{"not-a-date", "2026-13-01", "0.5", "99999999"} {
		if _, err := parseImportDate(raw); err == nil {
			t.Errorf("expected error for %q", raw)
		}
	}
}
