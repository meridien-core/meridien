package customer_test

import (
	"context"
	"errors"
	"testing"

	"github.com/meridien-engine/meridien-desktop/internal/customer"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type stubRepo struct {
	created *domain.Customer
	updated *domain.Customer
}

func (s *stubRepo) List(_ context.Context, _ string) ([]domain.Customer, error) { return nil, nil }
func (s *stubRepo) GetByID(_ context.Context, id string) (*domain.Customer, error) {
	return &domain.Customer{ID: id}, nil
}
func (s *stubRepo) Create(_ context.Context, c *domain.Customer) (*domain.Customer, error) {
	s.created = c
	return c, nil
}
func (s *stubRepo) Update(_ context.Context, c *domain.Customer) (*domain.Customer, error) {
	s.updated = c
	return c, nil
}

type stubFields struct {
	defs     []domain.AddressFieldDefinition
	removed  bool
	reorder  []string
	hasValue bool
}

func (s *stubFields) List(_ context.Context) ([]domain.AddressFieldDefinition, error) {
	return s.defs, nil
}
func (s *stubFields) GetByID(_ context.Context, id string) (*domain.AddressFieldDefinition, error) {
	for i := range s.defs {
		if s.defs[i].ID == id {
			return &s.defs[i], nil
		}
	}
	return nil, domain.ErrNotFound
}
func (s *stubFields) Create(_ context.Context, f *domain.AddressFieldDefinition) (*domain.AddressFieldDefinition, error) {
	s.defs = append(s.defs, *f)
	return f, nil
}
func (s *stubFields) Update(_ context.Context, f *domain.AddressFieldDefinition) (*domain.AddressFieldDefinition, error) {
	return f, nil
}
func (s *stubFields) Remove(_ context.Context, _ string) (bool, error) { return s.removed, nil }
func (s *stubFields) HasValues(_ context.Context, _ string) (bool, error) {
	return s.hasValue, nil
}
func (s *stubFields) Reorder(_ context.Context, ids []string) error {
	s.reorder = ids
	return nil
}

func TestCustomerValidationAndTrimming(t *testing.T) {
	ctx := context.Background()
	repo := &stubRepo{}
	svc := customer.NewService(repo, &stubFields{})

	if _, err := svc.Create(ctx, nil); !errors.Is(err, domain.ErrInvalidCustomer) {
		t.Fatalf("nil customer: expected ErrInvalidCustomer, got %v", err)
	}
	if _, err := svc.Create(ctx, &domain.Customer{Name: "  "}); !errors.Is(err, domain.ErrInvalidCustomer) {
		t.Fatalf("blank name: expected ErrInvalidCustomer, got %v", err)
	}
	if _, err := svc.Create(ctx, &domain.Customer{Name: "A", Email: "bad"}); !errors.Is(err, domain.ErrInvalidCustomer) {
		t.Fatalf("bad email: expected ErrInvalidCustomer, got %v", err)
	}
	created, err := svc.Create(ctx, &domain.Customer{
		Name: "  Ada  ", Phone: " 555 ", Email: " ada@example.com ", Notes: " vip ",
	})
	if err != nil {
		t.Fatalf("create customer: %v", err)
	}
	if created.Name != "Ada" || created.Phone != "555" || created.Email != "ada@example.com" || created.Notes != "vip" {
		t.Fatalf("fields not trimmed: %+v", created)
	}
	if repo.created != created {
		t.Fatal("repository not called")
	}

	if _, err := svc.Update(ctx, &domain.Customer{Name: "No ID"}); !errors.Is(err, domain.ErrInvalidCustomer) {
		t.Fatalf("missing id: expected ErrInvalidCustomer, got %v", err)
	}
	updated, err := svc.Update(ctx, &domain.Customer{ID: " c1 ", Name: " Grace "})
	if err != nil || updated.ID != "c1" || updated.Name != "Grace" || repo.updated == nil {
		t.Fatalf("update customer: %+v, %v", updated, err)
	}
	if _, err := svc.Get(ctx, " "); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("blank id: expected ErrNotFound, got %v", err)
	}
}
