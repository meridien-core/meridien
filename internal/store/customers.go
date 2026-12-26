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

const customerColumns = `c.id, c.type, c.name, c.phone, c.phone2, c.email, c.notes, c.created_at, c.updated_at,
	(SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS order_count`

func scanCustomer(row rowScanner) (*domain.Customer, error) {
	var (
		c          domain.Customer
		customerTy string
		createdRaw string
		updatedRaw string
	)
	if err := row.Scan(
		&c.ID, &customerTy, &c.Name, &c.Phone, &c.Phone2, &c.Email, &c.Notes,
		&createdRaw, &updatedRaw, &c.OrderCount,
	); err != nil {
		return nil, err
	}
	c.Type = domain.CustomerType(customerTy)
	c.CreatedAt = parseTime(createdRaw)
	c.UpdatedAt = parseTime(updatedRaw)
	c.Addresses = []domain.CustomerAddress{}
	return &c, nil
}

func loadAddresses(ctx context.Context, q DBTX, customerID string) ([]domain.CustomerAddress, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT id, customer_id, label, line1, line2,
			country_code, country_name, country_name_ar,
			governorate_id, governorate_name, governorate_name_ar,
			city_id, city_name, city_name_ar,
			area_id, area_name, area_name_ar, postal_code,
			is_default, sort_order, created_at, updated_at
		FROM customer_addresses
		WHERE customer_id = ?
		ORDER BY sort_order ASC, created_at ASC`, customerID)
	if err != nil {
		return nil, fmt.Errorf("list customer addresses: %w", err)
	}
	addresses := make([]domain.CustomerAddress, 0)
	for rows.Next() {
		var (
			a          domain.CustomerAddress
			isDefault  int
			createdRaw string
			updatedRaw string
		)
		if err := rows.Scan(
			&a.ID, &a.CustomerID, &a.Label, &a.Line1, &a.Line2,
			&a.Location.CountryCode, &a.Location.CountryName, &a.Location.CountryNameAr,
			&a.Location.GovernorateID, &a.Location.GovernorateName, &a.Location.GovernorateNameAr,
			&a.Location.CityID, &a.Location.CityName, &a.Location.CityNameAr,
			&a.Location.AreaID, &a.Location.AreaName, &a.Location.AreaNameAr, &a.Location.PostalCode,
			&isDefault, &a.SortOrder, &createdRaw, &updatedRaw,
		); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan customer address: %w", err)
		}
		a.IsDefault = isDefault != 0
		a.CreatedAt = parseTime(createdRaw)
		a.UpdatedAt = parseTime(updatedRaw)
		a.Attributes = map[string]string{}
		addresses = append(addresses, a)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("iterate customer addresses: %w", err)
	}
	// Close before issuing attribute queries: the pool uses a single connection.
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("close customer addresses: %w", err)
	}

	for i := range addresses {
		attrRows, err := q.QueryContext(ctx,
			`SELECT field_id, value FROM address_attribute_values WHERE address_id = ?`, addresses[i].ID)
		if err != nil {
			return nil, fmt.Errorf("list address attributes: %w", err)
		}
		for attrRows.Next() {
			var fieldID, value string
			if err := attrRows.Scan(&fieldID, &value); err != nil {
				attrRows.Close()
				return nil, fmt.Errorf("scan address attribute: %w", err)
			}
			if strings.TrimSpace(value) != "" {
				addresses[i].Attributes[fieldID] = value
			}
		}
		if err := attrRows.Err(); err != nil {
			attrRows.Close()
			return nil, fmt.Errorf("iterate address attributes: %w", err)
		}
		if err := attrRows.Close(); err != nil {
			return nil, fmt.Errorf("close address attributes: %w", err)
		}
	}
	return addresses, nil
}

func getCustomerQuery(ctx context.Context, q DBTX, id string) (*domain.Customer, error) {
	row := q.QueryRowContext(ctx, `SELECT `+customerColumns+` FROM customers c WHERE c.id = ?`, id)
	c, err := scanCustomer(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, fmt.Errorf("get customer: %w", err)
	}
	c.Addresses, err = loadAddresses(ctx, q, id)
	if err != nil {
		return nil, err
	}
	return c, nil
}

func (r *CustomerRepository) List(ctx context.Context, query string) ([]domain.Customer, error) {
	sqlQuery := `SELECT ` + customerColumns + ` FROM customers c`
	args := make([]any, 0, 17)
	if query != "" {
		sqlQuery += ` WHERE lower(c.name) LIKE ? OR lower(c.email) LIKE ? OR lower(c.phone) LIKE ? OR lower(c.phone2) LIKE ?
			OR EXISTS (
				SELECT 1 FROM customer_addresses a
				WHERE a.customer_id = c.id AND (
					lower(a.label) LIKE ? OR lower(a.line1) LIKE ? OR lower(a.line2) LIKE ?
					OR lower(a.country_name) LIKE ? OR lower(a.country_name_ar) LIKE ?
					OR lower(a.governorate_name) LIKE ? OR lower(a.governorate_name_ar) LIKE ?
					OR lower(a.city_name) LIKE ? OR lower(a.city_name_ar) LIKE ?
					OR lower(a.area_name) LIKE ? OR lower(a.area_name_ar) LIKE ?
					OR lower(a.postal_code) LIKE ?
					OR EXISTS (SELECT 1 FROM address_attribute_values v WHERE v.address_id = a.id AND lower(v.value) LIKE ?)
				)
			)`
		like := "%" + strings.ToLower(query) + "%"
		for i := 0; i < 17; i++ {
			args = append(args, like)
		}
	}
	sqlQuery += ` ORDER BY c.name COLLATE NOCASE ASC`

	rows, err := r.store.db.QueryContext(ctx, sqlQuery, args...)
	if err != nil {
		return nil, fmt.Errorf("list customers: %w", err)
	}
	customers := make([]domain.Customer, 0)
	for rows.Next() {
		c, err := scanCustomer(rows)
		if err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan customer: %w", err)
		}
		customers = append(customers, *c)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("iterate customers: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("close customers: %w", err)
	}

	for i := range customers {
		addresses, err := loadAddresses(ctx, r.store.db, customers[i].ID)
		if err != nil {
			return nil, err
		}
		customers[i].Addresses = addresses
	}
	return customers, nil
}

func (r *CustomerRepository) GetByID(ctx context.Context, id string) (*domain.Customer, error) {
	return getCustomerQuery(ctx, r.store.db, id)
}

// saveAddressesTx reconciles a customer's addresses within an existing tx.
// Existing addresses are updated in place so values for hidden custom fields
// (which the UI does not submit) are preserved. Supplying an empty value for a
// field clears that value; omitting a key leaves it untouched.
func saveAddressesTx(ctx context.Context, tx *sql.Tx, customerID string, addresses []domain.CustomerAddress) error {
	for i := range addresses {
		location, err := resolveAddressLocationTx(ctx, tx, addresses[i].Location)
		if err != nil {
			return err
		}
		addresses[i].Location = location
	}
	existingRows, err := tx.QueryContext(ctx, `SELECT id FROM customer_addresses WHERE customer_id = ?`, customerID)
	if err != nil {
		return fmt.Errorf("list existing addresses: %w", err)
	}
	existing := make(map[string]bool)
	for existingRows.Next() {
		var id string
		if err := existingRows.Scan(&id); err != nil {
			existingRows.Close()
			return fmt.Errorf("scan existing address: %w", err)
		}
		existing[id] = true
	}
	if err := existingRows.Err(); err != nil {
		existingRows.Close()
		return fmt.Errorf("iterate existing addresses: %w", err)
	}
	if err := existingRows.Close(); err != nil {
		return fmt.Errorf("close existing addresses: %w", err)
	}

	// Clear defaults first so the unique default index never sees two rows.
	if _, err := tx.ExecContext(ctx, `UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ?`, customerID); err != nil {
		return fmt.Errorf("clear default address: %w", err)
	}

	now := time.Now().UTC()
	nowRaw := formatTime(now)
	kept := make(map[string]bool, len(addresses))
	for i, addr := range addresses {
		attrs := addr.Attributes
		if attrs == nil {
			attrs = map[string]string{}
		}
		if addr.ID != "" && existing[addr.ID] {
			updateArgs := []any{
				addr.Label, addr.Line1, addr.Line2,
				addr.Location.CountryCode, addr.Location.CountryName, addr.Location.CountryNameAr,
				addr.Location.GovernorateID, addr.Location.GovernorateName, addr.Location.GovernorateNameAr,
				addr.Location.CityID, addr.Location.CityName, addr.Location.CityNameAr,
				addr.Location.AreaID, addr.Location.AreaName, addr.Location.AreaNameAr, addr.Location.PostalCode,
				boolToInt(addr.IsDefault), i, nowRaw, addr.ID, customerID,
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE customer_addresses
				SET label = ?, line1 = ?, line2 = ?,
					country_code = ?, country_name = ?, country_name_ar = ?,
					governorate_id = ?, governorate_name = ?, governorate_name_ar = ?,
					city_id = ?, city_name = ?, city_name_ar = ?,
					area_id = ?, area_name = ?, area_name_ar = ?, postal_code = ?,
					is_default = ?, sort_order = ?, updated_at = ?
				WHERE id = ? AND customer_id = ?`,
				updateArgs...,
			); err != nil {
				return fmt.Errorf("update address: %w", err)
			}
			kept[addr.ID] = true
			for fieldID, value := range attrs {
				value = strings.TrimSpace(value)
				if value == "" {
					if _, err := tx.ExecContext(ctx,
						`DELETE FROM address_attribute_values WHERE address_id = ? AND field_id = ?`,
						addr.ID, fieldID,
					); err != nil {
						return fmt.Errorf("clear address attribute: %w", err)
					}
					continue
				}
				if _, err := tx.ExecContext(ctx, `
					INSERT INTO address_attribute_values (address_id, field_id, value)
					VALUES (?, ?, ?)
					ON CONFLICT(address_id, field_id) DO UPDATE SET value = excluded.value`,
					addr.ID, fieldID, value,
				); err != nil {
					return fmt.Errorf("upsert address attribute: %w", err)
				}
			}
			continue
		}

		id := uuid.NewString()
		insertArgs := []any{id, customerID, addr.Label, addr.Line1, addr.Line2}
		insertArgs = append(insertArgs, locationColumns(addr.Location)...)
		insertArgs = append(insertArgs, boolToInt(addr.IsDefault), i, nowRaw, nowRaw)
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO customer_addresses
				(id, customer_id, label, line1, line2,
					country_code, country_name, country_name_ar,
					governorate_id, governorate_name, governorate_name_ar,
					city_id, city_name, city_name_ar,
					area_id, area_name, area_name_ar, postal_code,
					is_default, sort_order, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?,
				?, ?, ?,
				?, ?, ?,
				?, ?, ?,
				?, ?, ?, ?,
				?, ?, ?, ?)`,
			insertArgs...,
		); err != nil {
			return fmt.Errorf("insert address: %w", err)
		}
		kept[id] = true
		for fieldID, value := range attrs {
			value = strings.TrimSpace(value)
			if value == "" {
				continue
			}
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO address_attribute_values (address_id, field_id, value) VALUES (?, ?, ?)`,
				id, fieldID, value,
			); err != nil {
				return fmt.Errorf("insert address attribute: %w", err)
			}
		}
	}

	for id := range existing {
		if kept[id] {
			continue
		}
		if _, err := tx.ExecContext(ctx,
			`DELETE FROM customer_addresses WHERE id = ? AND customer_id = ?`, id, customerID,
		); err != nil {
			return fmt.Errorf("delete address: %w", err)
		}
	}
	return nil
}

func (r *CustomerRepository) Create(ctx context.Context, c *domain.Customer) (*domain.Customer, error) {
	now := time.Now().UTC()
	c.ID = uuid.NewString()
	c.CreatedAt = now
	c.UpdatedAt = now

	var created *domain.Customer
	err := r.store.WithTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO customers (id, type, name, phone, phone2, email, notes, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			c.ID, string(c.Type), c.Name, c.Phone, c.Phone2, c.Email, c.Notes,
			formatTime(now), formatTime(now),
		); err != nil {
			return fmt.Errorf("create customer: %w", err)
		}
		if err := saveAddressesTx(ctx, tx, c.ID, c.Addresses); err != nil {
			return err
		}
		var err error
		created, err = getCustomerQuery(ctx, tx, c.ID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return created, nil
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
			UPDATE customers SET type = ?, name = ?, phone = ?, phone2 = ?, email = ?, notes = ?, updated_at = ?
			WHERE id = ?`,
			string(c.Type), c.Name, c.Phone, c.Phone2, c.Email, c.Notes, formatTime(now), c.ID,
		); err != nil {
			return fmt.Errorf("update customer: %w", err)
		}
		if err := saveAddressesTx(ctx, tx, c.ID, c.Addresses); err != nil {
			return err
		}
		updated, err = getCustomerQuery(ctx, tx, c.ID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}
