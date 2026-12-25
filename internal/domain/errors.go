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
)
