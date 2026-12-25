// Package customer implements lightweight local customer management.
package customer

import (
	"context"
	"fmt"
	"strings"

	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type Service struct {
	customers domain.CustomerRepository
}

func NewService(customers domain.CustomerRepository) *Service {
	return &Service{customers: customers}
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
	clean.Name = strings.TrimSpace(clean.Name)
	clean.Phone = strings.TrimSpace(clean.Phone)
	clean.Email = strings.TrimSpace(clean.Email)
	clean.Notes = strings.TrimSpace(clean.Notes)
	if err := validate(&clean); err != nil {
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
	clean.Name = strings.TrimSpace(clean.Name)
	clean.Phone = strings.TrimSpace(clean.Phone)
	clean.Email = strings.TrimSpace(clean.Email)
	clean.Notes = strings.TrimSpace(clean.Notes)
	if err := validate(&clean); err != nil {
		return nil, err
	}
	return s.customers.Update(ctx, &clean)
}

func validate(c *domain.Customer) error {
	if c.Name == "" {
		return fmt.Errorf("%w: name is required", domain.ErrInvalidCustomer)
	}
	if len(c.Name) > 255 {
		return fmt.Errorf("%w: name must be at most 255 characters", domain.ErrInvalidCustomer)
	}
	if c.Email != "" && (!strings.Contains(c.Email, "@") || len(c.Email) > 255) {
		return fmt.Errorf("%w: email is not valid", domain.ErrInvalidCustomer)
	}
	if len(c.Phone) > 50 {
		return fmt.Errorf("%w: phone must be at most 50 characters", domain.ErrInvalidCustomer)
	}
	return nil
}
