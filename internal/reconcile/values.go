package reconcile

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
)

const maxImportMoneyCents int64 = 1_000_000_000

func allDigits(value string) bool {
	if value == "" {
		return false
	}
	for _, r := range value {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// parseImportMoney parses a non-negative amount into integer cents. Blank
// means "not provided". Thousands separators and one or two decimal digits are
// accepted; anything else is rejected rather than guessed.
func parseImportMoney(raw string) (*int64, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		return nil, nil
	}
	if strings.HasPrefix(value, "-") {
		return nil, fmt.Errorf("amount cannot be negative")
	}
	if strings.HasPrefix(value, "+") {
		return nil, fmt.Errorf("invalid amount %q", raw)
	}
	intPart := value
	fracPart := ""
	if idx := strings.IndexByte(value, '.'); idx >= 0 {
		if strings.Count(value, ".") > 1 {
			return nil, fmt.Errorf("invalid amount %q", raw)
		}
		intPart = value[:idx]
		fracPart = value[idx+1:]
		if fracPart == "" || len(fracPart) > 2 || !allDigits(fracPart) {
			return nil, fmt.Errorf("amount must have at most two decimal digits")
		}
	}
	if intPart == "" {
		return nil, fmt.Errorf("invalid amount %q", raw)
	}
	var digits string
	if strings.Contains(intPart, ",") {
		groups := strings.Split(intPart, ",")
		if len(groups[0]) == 0 || len(groups[0]) > 3 || !allDigits(groups[0]) {
			return nil, fmt.Errorf("invalid thousands separator in %q", raw)
		}
		for _, group := range groups[1:] {
			if len(group) != 3 || !allDigits(group) {
				return nil, fmt.Errorf("invalid thousands separator in %q", raw)
			}
		}
		digits = strings.ReplaceAll(intPart, ",", "")
	} else {
		if !allDigits(intPart) {
			return nil, fmt.Errorf("invalid amount %q", raw)
		}
		digits = intPart
	}
	units, err := strconv.ParseInt(digits, 10, 64)
	if err != nil {
		return nil, fmt.Errorf("invalid amount %q", raw)
	}
	if units > maxImportMoneyCents/100 {
		return nil, fmt.Errorf("amount is too large")
	}
	cents := units * 100
	if fracPart != "" {
		if len(fracPart) == 1 {
			fracPart += "0"
		}
		frac, err := strconv.ParseInt(fracPart, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("invalid amount %q", raw)
		}
		cents += frac
	}
	if cents > maxImportMoneyCents {
		return nil, fmt.Errorf("amount is too large")
	}
	return &cents, nil
}

func normalizeValueToken(raw string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(raw)) {
		switch r {
		case ' ', '\t', '\r', '\n', '_', '-', '/', '.', '\u00a0':
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

func parseImportBool(raw string) (value bool, provided bool, err error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false, false, nil
	}
	switch normalizeValueToken(trimmed) {
	case "yes", "true", "1", "y", "settled", "نعم":
		return true, true, nil
	case "no", "false", "0", "n", "notsettled", "unsettled", "لا":
		return false, true, nil
	default:
		return false, false, fmt.Errorf("invalid yes/no value %q", raw)
	}
}

func parseCarrierStatus(raw string) (string, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		return "", nil
	}
	switch normalizeValueToken(value) {
	case "intransit", "pickedup", "فيالطريق":
		return "in_transit", nil
	case "outfordelivery", "قيدالتوصيل":
		return "out_for_delivery", nil
	case "failedattempt", "faileddelivery", "محاولةفاشلة":
		return "failed_attempt", nil
	case "delivered", "تمالتسليم":
		return "delivered", nil
	case "returned", "return", "returnedtosender", "مرتجع", "تمالاسترجاع":
		return "returned", nil
	default:
		return "", fmt.Errorf("unsupported carrier status %q", raw)
	}
}

var importDateLayouts = []string{
	time.RFC3339Nano,
	time.RFC3339,
	"2006-01-02",
	"2006/1/2",
	"2/1/2006",
	"02-01-2006",
	"2006-01-02 15:04:05",
	"2006-01-02T15:04:05",
}

func isDecimalDateToken(value string) bool {
	if value == "" {
		return false
	}
	seenDot := false
	seenDigit := false
	for _, r := range value {
		switch {
		case r >= '0' && r <= '9':
			seenDigit = true
		case r == '.' && !seenDot:
			seenDot = true
		default:
			return false
		}
	}
	return seenDigit
}

// parseImportDate accepts ISO/RFC3339 timestamps, common calendar formats and
// Excel serial dates (range 1..2958465, covering 1900-01-01..9999-12-31).
func parseImportDate(raw string) (time.Time, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		return time.Time{}, nil
	}
	for _, layout := range importDateLayouts {
		if parsed, err := time.Parse(layout, value); err == nil {
			return parsed.UTC(), nil
		}
	}
	if isDecimalDateToken(value) {
		serial, err := strconv.ParseFloat(value, 64)
		if err == nil && serial >= 1 && serial < 2958466 {
			days := int(math.Floor(serial))
			frac := serial - float64(days)
			seconds := int64(math.Round(frac * 86400))
			if seconds >= 86400 {
				days++
				seconds -= 86400
			}
			base := time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)
			if days < 60 {
				base = time.Date(1899, 12, 31, 0, 0, 0, 0, time.UTC)
			}
			return base.AddDate(0, 0, days).Add(time.Duration(seconds) * time.Second), nil
		}
	}
	return time.Time{}, fmt.Errorf("unsupported date %q", raw)
}
