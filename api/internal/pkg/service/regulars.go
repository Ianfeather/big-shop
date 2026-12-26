package service

import (
	"context"
	"database/sql"
	"fmt"

	"recipes/internal/pkg/common"
)

// GetRegularItems returns the caller's Account's Regular Items, by name.
func GetRegularItems(ctx context.Context, caller *common.Caller, db *sql.DB) ([]common.RegularItem, error) {
	accountID, err := caller.AccountID()
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx,
		"SELECT id, name FROM regular_item WHERE account_id = ? ORDER BY LOWER(name), id;", accountID)
	if err != nil {
		return nil, fmt.Errorf("reading regular items: %w", err)
	}
	defer rows.Close()

	items := []common.RegularItem{}
	for rows.Next() {
		var item common.RegularItem
		if err := rows.Scan(&item.ID, &item.Name); err != nil {
			return nil, fmt.Errorf("reading a regular item: %w", err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("reading regular items: %w", err)
	}
	return items, nil
}

// AddRegularItem saves a Regular Item. One the Account already has, in any case,
// is left as it is: the column tells "Milk" from "milk" and a shopper doesn't.
func AddRegularItem(ctx context.Context, caller *common.Caller, name string, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	// The no-op update is for two people saving the same name at once.
	if _, err := db.ExecContext(ctx, `
		INSERT INTO regular_item (account_id, name)
			SELECT ?, ? FROM DUAL WHERE NOT EXISTS (
				SELECT 1 FROM regular_item WHERE account_id = ? AND LOWER(name) = LOWER(?)
			)
		ON DUPLICATE KEY UPDATE regular_item.name = regular_item.name;`, accountID, name, accountID, name); err != nil {
		return fmt.Errorf("adding a regular item: %w", err)
	}
	return nil
}

// RemoveRegularItem forgets a Regular Item. It stays on the Shopping List if it is
// there now. Removing one that is already gone is not an error.
func RemoveRegularItem(ctx context.Context, caller *common.Caller, id int, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	if _, err := db.ExecContext(ctx, "DELETE FROM regular_item WHERE id = ? AND account_id = ?;", id, accountID); err != nil {
		return fmt.Errorf("removing a regular item: %w", err)
	}
	return nil
}

// AddRegularItemsToList puts every Regular Item on the Shopping List as an Extra
// Item, except those already there, whether or not they have been bought.
func AddRegularItemsToList(ctx context.Context, caller *common.Caller, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	// The placeholders AddExtraListItem writes.
	if _, err := db.ExecContext(ctx, `
		INSERT INTO list (account_id, name, type, quantity, department, is_bought, unit_id)
			SELECT account_id, name, 'extra', 0, '', false, 1 FROM regular_item
			WHERE account_id = ? AND NOT EXISTS (
				SELECT 1 FROM list AS existing
				WHERE existing.account_id = regular_item.account_id AND existing.type = 'extra'
					AND LOWER(existing.name) = LOWER(regular_item.name)
			)
			ORDER BY LOWER(name), id;`, accountID); err != nil {
		return fmt.Errorf("adding regular items to the shopping list: %w", err)
	}
	return nil
}
