package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/meridien-engine/meridien-desktop/internal/domain"
)

type CustomerRepository struct {
	store *Store
}

func NewCustomerRepository(s *Store) *CustomerRepository {
	return &CustomerRepository{store: s}
}

const customerColumns = `c.id, c.name, c.phone, c.email, c.notes, c.created_at, c.updated_at,
	(SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS order_count`

func scanCustomer(row rowScanner) (*domain.Customer, error) {
	var (
		c          domain.Customer
		createdRaw string
		updatedRaw string
	)
	if err := row.Scan(&c.ID, &c.Name, &c.Phone, &c.Email, &c.Notes, &createdRaw, &updatedRaw, &c.OrderCount); err != nil {
		return nil, err
	}
	c.CreatedAt = parseTime(createdRaw)
	c.UpdatedAt = parseTime(updatedRaw)
	return &c, nil
}

func (r *CustomerRepository) List(ctx context.Context, query string) ([]domain.Customer, error) {
	sqlQuery := `SELECT ` + customerColumns + ` FROM customers c`
	args := make([]any, 0, 3)
	if query != "" {
		sqlQuery += ` WHERE lower(c.name) LIKE ? OR lower(c.email) LIKE ? OR lower(c.phone) LIKE ?`
		like := "%" + strings.ToLower(query) + "%"
		args = append(args, like, like, like)
	}
	sqlQuery += ` ORDER BY c.name COLLATE NOCASE ASC`

	rows, err := r.store.db.QueryContext(ctx, sqlQuery, args...)
	if err != nil {
		return nil, fmt.Errorf("list customers: %w", err)
	}
	defer rows.Close()

	customers := make([]domain.Customer, 0)
	for rows.Next() {
		c, err := scanCustomer(rows)
		if err != nil {
			return nil, fmt.Errorf("scan customer: %w", err)
		}
		customers = append(customers, *c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate customers: %w", err)
	}
	return customers, nil
}

func (r *CustomerRepository) GetByID(ctx context.Context, id string) (*domain.Customer, error) {
	row := r.store.db.QueryRowContext(ctx, `SELECT `+customerColumns+` FROM customers c WHERE c.id = ?`, id)
	c, err := scanCustomer(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, fmt.Errorf("get customer: %w", err)
	}
	return c, nil
}

func (r *CustomerRepository) Create(ctx context.Context, c *domain.Customer) (*domain.Customer, error) {
	now := time.Now().UTC()
	c.ID = uuid.NewString()
	c.CreatedAt = now
	c.UpdatedAt = now
	if _, err := r.store.db.ExecContext(ctx, `
		INSERT INTO customers (id, name, phone, email, notes, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		c.ID, c.Name, c.Phone, c.Email, c.Notes, formatTime(now), formatTime(now),
	); err != nil {
		return nil, fmt.Errorf("create customer: %w", err)
	}
	return c, nil
}

func (r *CustomerRepository) Update(ctx context.Context, c *domain.Customer) (*domain.Customer, error) {
	var updated *domain.Customer
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		var exists int
		err := tx.QueryRowContext(ctx, `SELECT 1 FROM customers WHERE id = ?`, c.ID).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			return domain.ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("check customer: %w", err)
		}

		now := time.Now().UTC()
		if _, err := tx.ExecContext(ctx, `
			UPDATE customers SET name = ?, phone = ?, email = ?, notes = ?, updated_at = ?
			WHERE id = ?`,
			c.Name, c.Phone, c.Email, c.Notes, formatTime(now), c.ID,
		); err != nil {
			return fmt.Errorf("update customer: %w", err)
		}

		row := tx.QueryRowContext(ctx, `SELECT `+customerColumns+` FROM customers c WHERE c.id = ?`, c.ID)
		updated, err = scanCustomer(row)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}
