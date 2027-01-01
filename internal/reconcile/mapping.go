package reconcile

import (
	"fmt"
	"strings"
	"unicode"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

func normalizeHeader(value string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(value)) {
		if r == '\ufeff' || r == '\u0640' {
			continue
		}
		if unicode.IsSpace(r) || unicode.IsPunct(r) || r == '#' {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

type mappingField struct {
	key     string
	label   string
	aliases []string
	update  bool
	ptr     func(*domain.ShippingImportMapping) **int
}

var mappingFields = []mappingField{
	{
		key:   "order_id",
		label: "Order ID",
		aliases: []string{
			"orderid", "order", "orderref", "ordernumber", "merchantref",
			"merchantreference", "reference", "رقمالطلب",
		},
		ptr: func(m *domain.ShippingImportMapping) **int { return &m.OrderIDColumn },
	},
	{
		key:   "tracking",
		label: "Tracking number",
		aliases: []string{
			"tracking", "trackingnumber", "trackingno", "trackingawb", "awb",
			"awbnumber", "waybill", "waybillnumber", "shipmenttracking", "رقمالتتبع",
		},
		ptr: func(m *domain.ShippingImportMapping) **int { return &m.TrackingColumn },
	},
	{
		key:   "status",
		label: "Status",
		aliases: []string{
			"status", "carrierstatus", "deliverystatus", "shipmentstatus",
			"trackingstatus", "الحالة", "حالةالشحنة",
		},
		update: true,
		ptr:    func(m *domain.ShippingImportMapping) **int { return &m.StatusColumn },
	},
	{
		key:   "occurred_at",
		label: "Occurred at",
		aliases: []string{
			"occurredat", "eventdate", "eventtime", "deliverydate", "deliveredat",
			"statusdate", "date", "التاريخ",
		},
		ptr: func(m *domain.ShippingImportMapping) **int { return &m.OccurredAtColumn },
	},
	{
		key:   "actual_cost",
		label: "Actual carrier cost",
		aliases: []string{
			"actualcarriercost", "actualcost", "shippingcost", "couriercost",
			"carrierfee", "التكلفةالفعلية",
		},
		update: true,
		ptr:    func(m *domain.ShippingImportMapping) **int { return &m.ActualCostColumn },
	},
	{
		key:   "cod_collected",
		label: "COD collected",
		aliases: []string{
			"codcollected", "codcollectedamount", "codamount", "collected",
			"cashcollected", "المبلغالمحصل",
		},
		update: true,
		ptr:    func(m *domain.ShippingImportMapping) **int { return &m.CODCollectedColumn },
	},
	{
		key:   "cod_settled",
		label: "COD settled",
		aliases: []string{
			"codsettled", "codpayout", "payout", "settled", "settlement", "تمتالتسوية",
		},
		update: true,
		ptr:    func(m *domain.ShippingImportMapping) **int { return &m.CODSettledColumn },
	},
	{
		key:   "note",
		label: "Note",
		aliases: []string{
			"note", "notes", "remark", "remarks", "memo", "reference",
			"ملاحظات", "ملاحظة",
		},
		update: true,
		ptr:    func(m *domain.ShippingImportMapping) **int { return &m.NoteColumn },
	},
}

func intColumnPtr(value int) *int {
	copied := value
	return &copied
}

// suggestImportMapping proposes mappings from common courier report headers.
// Unrecognized headers stay unmapped and can be chosen manually in the UI.
func suggestImportMapping(headers []string) domain.ShippingImportMapping {
	var mapping domain.ShippingImportMapping
	used := make(map[int]bool, len(headers))
	normalized := make([]string, len(headers))
	for i, header := range headers {
		normalized[i] = normalizeHeader(header)
	}
	for _, field := range mappingFields {
		target := field.ptr(&mapping)
		if *target != nil {
			continue
		}
		for i, candidate := range normalized {
			if candidate == "" || used[i] {
				continue
			}
			matched := false
			for _, alias := range field.aliases {
				if candidate == normalizeHeader(alias) {
					matched = true
					break
				}
			}
			if matched {
				*target = intColumnPtr(i)
				used[i] = true
				break
			}
		}
	}
	return mapping
}

func validateImportMapping(mapping domain.ShippingImportMapping, columns int) error {
	seen := make(map[int]string)
	hasUpdate := false
	for _, field := range mappingFields {
		col := *field.ptr(&mapping)
		if col == nil {
			continue
		}
		index := *col
		if index < 0 || index >= columns {
			return fmt.Errorf("%s is mapped to an invalid column", field.label)
		}
		if previous, exists := seen[index]; exists {
			return fmt.Errorf("column %d is mapped to both %s and %s", index+1, previous, field.label)
		}
		seen[index] = field.label
		if field.update {
			hasUpdate = true
		}
	}
	if mapping.OrderIDColumn == nil && mapping.TrackingColumn == nil {
		return fmt.Errorf("map an order id or tracking column")
	}
	if !hasUpdate {
		return fmt.Errorf("map at least one update column")
	}
	return nil
}
