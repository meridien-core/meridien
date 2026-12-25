// Package customer implements local customer management, including multiple
// addresses and user-defined address fields.
package customer

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type Service struct {
	customers domain.CustomerRepository
	fields    domain.AddressFieldRepository
}

func NewService(customers domain.CustomerRepository, fields domain.AddressFieldRepository) *Service {
	return &Service{customers: customers, fields: fields}
}

func (s *Service) List(ctx context.Context, query string) ([]domain.Customer, error) {
	return s.customers.List(ctx, strings.TrimSpace(query))
}

func (s *Service) Get(ctx context.Context, id string) (*domain.Customer, error) {
	if strings.TrimSpace(id) == "" {
		return nil, domain.ErrNotFound
	}
	return s.customers.GetByID(ctx, strings.TrimSpace(id))
}

func (s *Service) Create(ctx context.Context, c *domain.Customer) (*domain.Customer, error) {
	if c == nil {
		return nil, fmt.Errorf("%w: customer is required", domain.ErrInvalidCustomer)
	}
	clean := *c
	clean.ID = ""
	clean.Addresses = cloneAddresses(c.Addresses)
	if err := s.normalizeAndValidate(ctx, &clean); err != nil {
		return nil, err
	}
	return s.customers.Create(ctx, &clean)
}

func (s *Service) Update(ctx context.Context, c *domain.Customer) (*domain.Customer, error) {
	if c == nil || strings.TrimSpace(c.ID) == "" {
		return nil, fmt.Errorf("%w: customer id is required", domain.ErrInvalidCustomer)
	}
	clean := *c
	clean.ID = strings.TrimSpace(clean.ID)
	clean.Addresses = cloneAddresses(c.Addresses)
	if err := s.normalizeAndValidate(ctx, &clean); err != nil {
		return nil, err
	}
	return s.customers.Update(ctx, &clean)
}

func cloneAddresses(addresses []domain.CustomerAddress) []domain.CustomerAddress {
	if addresses == nil {
		return []domain.CustomerAddress{}
	}
	out := make([]domain.CustomerAddress, len(addresses))
	for i, a := range addresses {
		out[i] = a
		out[i].Attributes = make(map[string]string, len(a.Attributes))
		for k, v := range a.Attributes {
			out[i].Attributes[k] = v
		}
	}
	return out
}

func (s *Service) normalizeAndValidate(ctx context.Context, c *domain.Customer) error {
	c.Name = strings.TrimSpace(c.Name)
	c.Phone = strings.TrimSpace(c.Phone)
	c.Phone2 = strings.TrimSpace(c.Phone2)
	c.Email = strings.TrimSpace(c.Email)
	c.Notes = strings.TrimSpace(c.Notes)
	c.Type = domain.CustomerType(strings.ToLower(strings.TrimSpace(string(c.Type))))
	if c.Type == "" {
		c.Type = domain.CustomerTypeIndividual
	}

	if c.Name == "" {
		return fmt.Errorf("%w: name is required", domain.ErrInvalidCustomer)
	}
	if len(c.Name) > 255 {
		return fmt.Errorf("%w: name must be at most 255 characters", domain.ErrInvalidCustomer)
	}
	if c.Type != domain.CustomerTypeIndividual && c.Type != domain.CustomerTypeBusiness {
		return fmt.Errorf("%w: type must be individual or business", domain.ErrInvalidCustomer)
	}
	if c.Email != "" && (!strings.Contains(c.Email, "@") || len(c.Email) > 255) {
		return fmt.Errorf("%w: email is not valid", domain.ErrInvalidCustomer)
	}
	if len(c.Phone) > 50 {
		return fmt.Errorf("%w: phone must be at most 50 characters", domain.ErrInvalidCustomer)
	}
	if len(c.Phone2) > 50 {
		return fmt.Errorf("%w: second phone must be at most 50 characters", domain.ErrInvalidCustomer)
	}

	var defs []domain.AddressFieldDefinition
	if len(c.Addresses) > 0 {
		var err error
		defs, err = s.fields.List(ctx)
		if err != nil {
			return fmt.Errorf("load address fields: %w", err)
		}
	}

	seenDefault := false
	for i := range c.Addresses {
		addr := &c.Addresses[i]
		addr.Label = strings.TrimSpace(addr.Label)
		addr.Line1 = strings.TrimSpace(addr.Line1)
		addr.Line2 = strings.TrimSpace(addr.Line2)
		if len(addr.Label) > 100 {
			return fmt.Errorf("%w: address label must be at most 100 characters", domain.ErrInvalidAddress)
		}
		if addr.Line1 == "" {
			return fmt.Errorf("%w: address line 1 is required", domain.ErrInvalidAddress)
		}
		if len(addr.Line1) > 255 {
			return fmt.Errorf("%w: address line 1 must be at most 255 characters", domain.ErrInvalidAddress)
		}
		if len(addr.Line2) > 255 {
			return fmt.Errorf("%w: address line 2 must be at most 255 characters", domain.ErrInvalidAddress)
		}
		if addr.IsDefault {
			if seenDefault {
				addr.IsDefault = false
			} else {
				seenDefault = true
			}
		}
		if err := validateAttributes(addr, defs); err != nil {
			return err
		}
	}
	if len(c.Addresses) > 0 && !seenDefault {
		c.Addresses[0].IsDefault = true
	}
	return nil
}

func validateAttributes(addr *domain.CustomerAddress, defs []domain.AddressFieldDefinition) error {
	byID := make(map[string]domain.AddressFieldDefinition, len(defs))
	for _, def := range defs {
		byID[def.ID] = def
	}
	if addr.Attributes == nil {
		addr.Attributes = map[string]string{}
	}
	for fieldID, raw := range addr.Attributes {
		def, ok := byID[fieldID]
		if !ok {
			return fmt.Errorf("%w: unknown address field", domain.ErrInvalidAddress)
		}
		value := strings.TrimSpace(raw)
		if def.FieldType == domain.AddressFieldCheckbox {
			if isTruthy(value) {
				value = "true"
			} else {
				value = ""
			}
		}
		if value == "" {
			// Keep the empty value as an explicit clear signal for the store:
			// existing values are deleted, while inserts ignore empty ones.
			addr.Attributes[fieldID] = ""
			continue
		}
		if err := validateFieldValue(def, value); err != nil {
			return err
		}
		addr.Attributes[fieldID] = value
	}
	for _, def := range defs {
		if !def.Enabled || !def.Required {
			continue
		}
		value := addr.Attributes[def.ID]
		if def.FieldType == domain.AddressFieldCheckbox {
			if value != "true" {
				return fmt.Errorf("%w: %s is required", domain.ErrInvalidAddress, def.Name)
			}
			continue
		}
		if value == "" {
			return fmt.Errorf("%w: %s is required", domain.ErrInvalidAddress, def.Name)
		}
	}
	return nil
}

func isTruthy(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "true", "1", "yes", "on":
		return true
	}
	return false
}

func validateFieldValue(def domain.AddressFieldDefinition, value string) error {
	switch def.FieldType {
	case domain.AddressFieldText:
		if len(value) > 255 {
			return fmt.Errorf("%w: %s must be at most 255 characters", domain.ErrInvalidAddress, def.Name)
		}
	case domain.AddressFieldTextarea:
		if len(value) > 2000 {
			return fmt.Errorf("%w: %s must be at most 2000 characters", domain.ErrInvalidAddress, def.Name)
		}
	case domain.AddressFieldNumber:
		if _, err := strconv.ParseFloat(value, 64); err != nil {
			return fmt.Errorf("%w: %s must be a number", domain.ErrInvalidAddress, def.Name)
		}
	case domain.AddressFieldDropdown:
		valid := false
		for _, option := range def.Options {
			if option == value {
				valid = true
				break
			}
		}
		if !valid {
			return fmt.Errorf("%w: %s has an invalid option", domain.ErrInvalidAddress, def.Name)
		}
	case domain.AddressFieldCheckbox:
		if value != "true" {
			return fmt.Errorf("%w: %s must be true or false", domain.ErrInvalidAddress, def.Name)
		}
	default:
		return fmt.Errorf("%w: unsupported field type", domain.ErrInvalidAddressField)
	}
	return nil
}

// ─── Address field definitions ───────────────────────────────────────────────

func (s *Service) ListAddressFields(ctx context.Context) ([]domain.AddressFieldDefinition, error) {
	return s.fields.List(ctx)
}

func (s *Service) CreateAddressField(ctx context.Context, f *domain.AddressFieldDefinition) (*domain.AddressFieldDefinition, error) {
	if f == nil {
		return nil, fmt.Errorf("%w: field is required", domain.ErrInvalidAddressField)
	}
	clean := *f
	clean.ID = ""
	if err := normalizeField(&clean); err != nil {
		return nil, err
	}
	return s.fields.Create(ctx, &clean)
}

func (s *Service) UpdateAddressField(ctx context.Context, f *domain.AddressFieldDefinition) (*domain.AddressFieldDefinition, error) {
	if f == nil || strings.TrimSpace(f.ID) == "" {
		return nil, fmt.Errorf("%w: field id is required", domain.ErrInvalidAddressField)
	}
	clean := *f
	clean.ID = strings.TrimSpace(clean.ID)
	if err := normalizeField(&clean); err != nil {
		return nil, err
	}
	existing, err := s.fields.GetByID(ctx, clean.ID)
	if err != nil {
		return nil, err
	}
	if existing.FieldType != clean.FieldType {
		hasValues, err := s.fields.HasValues(ctx, clean.ID)
		if err != nil {
			return nil, err
		}
		if hasValues {
			return nil, fmt.Errorf("%w: cannot change the type of a field that already has values", domain.ErrInvalidAddressField)
		}
	}
	return s.fields.Update(ctx, &clean)
}

func (s *Service) RemoveAddressField(ctx context.Context, id string) (deleted bool, err error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return false, fmt.Errorf("%w: field id is required", domain.ErrInvalidAddressField)
	}
	return s.fields.Remove(ctx, id)
}

func (s *Service) ReorderAddressFields(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return fmt.Errorf("%w: field order is required", domain.ErrInvalidAddressField)
	}
	seen := make(map[string]bool, len(ids))
	clean := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			return fmt.Errorf("%w: invalid field order", domain.ErrInvalidAddressField)
		}
		seen[id] = true
		clean = append(clean, id)
	}
	return s.fields.Reorder(ctx, clean)
}

func normalizeField(f *domain.AddressFieldDefinition) error {
	f.Name = strings.TrimSpace(f.Name)
	if f.Name == "" {
		return fmt.Errorf("%w: name is required", domain.ErrInvalidAddressField)
	}
	if len(f.Name) > 100 {
		return fmt.Errorf("%w: name must be at most 100 characters", domain.ErrInvalidAddressField)
	}
	f.FieldType = domain.AddressFieldType(strings.ToLower(strings.TrimSpace(string(f.FieldType))))
	switch f.FieldType {
	case domain.AddressFieldText, domain.AddressFieldTextarea, domain.AddressFieldNumber,
		domain.AddressFieldDropdown, domain.AddressFieldCheckbox:
	default:
		return fmt.Errorf("%w: unsupported field type", domain.ErrInvalidAddressField)
	}

	if f.FieldType == domain.AddressFieldDropdown {
		options := make([]string, 0, len(f.Options))
		seen := make(map[string]bool, len(f.Options))
		for _, raw := range f.Options {
			option := strings.TrimSpace(raw)
			if option == "" || seen[option] {
				continue
			}
			if len(option) > 100 {
				return fmt.Errorf("%w: options must be at most 100 characters", domain.ErrInvalidAddressField)
			}
			seen[option] = true
			options = append(options, option)
		}
		if len(options) == 0 {
			return fmt.Errorf("%w: dropdown fields need at least one option", domain.ErrInvalidAddressField)
		}
		f.Options = options
	} else {
		f.Options = []string{}
	}
	return nil
}
