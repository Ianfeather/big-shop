package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"recipes/internal/pkg/common"

	"github.com/go-sql-driver/mysql"
)

var (
	// ErrInventoryItemNotFound covers another Account's item as well as a missing one.
	ErrInventoryItemNotFound = errors.New("no such inventory item")
	// ErrInventoryItemExists is a move to a place that already holds that Ingredient.
	ErrInventoryItemExists = errors.New("that ingredient is already kept there")
	// ErrInvalidInventoryItem is an item with no name, or an amount that is not one.
	ErrInvalidInventoryItem = errors.New("invalid inventory item")
)

// maxInventoryQuantity is what the column holds.
const maxInventoryQuantity = 9_999_999

// GetInventory returns everything the caller's Account has at home, by name.
func GetInventory(ctx context.Context, caller *common.Caller, db *sql.DB) ([]common.InventoryItem, error) {
	accountID, err := caller.AccountID()
	if err != nil {
		return nil, err
	}

	rows, err := db.QueryContext(ctx, `
		SELECT inventory_item.id, ingredient.name, inventory_item.location, inventory_item.quantity, unit.name
			FROM inventory_item
			JOIN ingredient ON ingredient.id = inventory_item.ingredient_id
			LEFT JOIN unit ON unit.id = inventory_item.unit_id
			WHERE inventory_item.account_id = ?
			ORDER BY LOWER(ingredient.name), inventory_item.id;`, accountID)
	if err != nil {
		return nil, fmt.Errorf("reading the inventory: %w", err)
	}
	defer rows.Close()

	items := []common.InventoryItem{}
	for rows.Next() {
		var item common.InventoryItem
		var quantity sql.NullFloat64
		var unit sql.NullString
		if err := rows.Scan(&item.ID, &item.Name, &item.Location, &quantity, &unit); err != nil {
			return nil, fmt.Errorf("reading an inventory item: %w", err)
		}
		if quantity.Valid {
			item.Quantity, item.Unit = formatQuantity(quantity.Float64), unit.String
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("reading the inventory: %w", err)
	}
	return items, nil
}

// AddInventoryItems records what the Account has. An Ingredient already in that
// place takes the new amount, because what somebody just counted replaces what
// was there, and keeps its old one if no amount is given.
//
// Like saving a Recipe, it creates any Ingredient or Unit the Global Catalog
// lacks, so the caller has to clear the catalog caches.
func AddInventoryItems(ctx context.Context, caller *common.Caller, items []common.InventoryItem, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	if items, err = resolveInventoryItems(ctx, items, db); err != nil || len(items) == 0 {
		return err
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if err := addToCatalog(ctx, items, tx); err != nil {
		return err
	}

	rows := make([]string, 0, len(items))
	args := make([]any, 0, 5*len(items))
	for _, item := range items {
		// Neither can fail: resolveInventoryItems has read this amount already.
		quantity, unit, _ := inventoryAmount(item.Ingredient)
		rows = append(rows, "(?, (SELECT id FROM ingredient WHERE name = ?), ?, ?, (SELECT id FROM unit WHERE name = ?))")
		args = append(args, accountID, item.Name, item.Location, quantity, unit)
	}
	// unit_id first: MySQL assigns in order, and it has to see the old quantity.
	if _, err := tx.ExecContext(ctx, fmt.Sprintf(`
		INSERT INTO inventory_item (account_id, ingredient_id, location, quantity, unit_id) VALUES %s
		ON DUPLICATE KEY UPDATE
			unit_id = IF(VALUES(quantity) IS NULL, inventory_item.unit_id, VALUES(unit_id)),
			quantity = COALESCE(VALUES(quantity), inventory_item.quantity),
			updated_at = CURRENT_TIMESTAMP;`, strings.Join(rows, ",")), args...); err != nil {
		return fmt.Errorf("adding to the inventory: %w", err)
	}
	return tx.Commit()
}

// UpdateInventoryItem changes how much of an item there is and where it is kept.
// Which Ingredient it is does not change.
func UpdateInventoryItem(ctx context.Context, caller *common.Caller, item common.InventoryItem, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	quantity, unit, err := inventoryAmount(item.Ingredient)
	if err != nil {
		return err
	}

	var unitID *int
	if unit != nil {
		err := db.QueryRowContext(ctx, "SELECT id FROM unit WHERE name = ?;", *unit).Scan(&unitID)
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("%w: unknown unit", ErrInvalidInventoryItem)
		}
		if err != nil {
			return fmt.Errorf("finding the unit: %w", err)
		}
	}

	// Asked separately, because an update that changes nothing affects no rows
	// either.
	var id int
	err = db.QueryRowContext(ctx, "SELECT id FROM inventory_item WHERE id = ? AND account_id = ?;", item.ID, accountID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrInventoryItemNotFound
	}
	if err != nil {
		return fmt.Errorf("finding the inventory item: %w", err)
	}

	_, err = db.ExecContext(ctx, `
		UPDATE inventory_item SET location = ?, quantity = ?, unit_id = ?, updated_at = CURRENT_TIMESTAMP
			WHERE id = ? AND account_id = ?;`, item.Location, quantity, unitID, item.ID, accountID)
	var refused *mysql.MySQLError
	if errors.As(err, &refused) && refused.Number == 1062 {
		return ErrInventoryItemExists
	}
	if err != nil {
		return fmt.Errorf("updating the inventory item: %w", err)
	}
	return nil
}

// RemoveInventoryItem takes an item out of the inventory. One that is already
// gone is not an error, because two people can use up the same thing.
func RemoveInventoryItem(ctx context.Context, caller *common.Caller, id int, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	if _, err := db.ExecContext(ctx, "DELETE FROM inventory_item WHERE id = ? AND account_id = ?;", id, accountID); err != nil {
		return fmt.Errorf("removing the inventory item: %w", err)
	}
	return nil
}

// inventoryAmount reads an item's amount. Both are nil when none was given.
func inventoryAmount(ingredient common.Ingredient) (quantity *float64, unit *string, err error) {
	if strings.TrimSpace(ingredient.Quantity) == "" {
		return nil, nil, nil
	}
	parsed, ok := ParseQuantity(ingredient.Quantity)
	if !ok || parsed > maxInventoryQuantity {
		return nil, nil, fmt.Errorf("%w: unreadable amount", ErrInvalidInventoryItem)
	}
	name := canonicalUnit(ingredient.Unit)
	return &parsed, &name, nil
}

// resolveInventoryItems checks each item, gives it the catalog's spelling of its
// Ingredient, and leaves one item per Ingredient and place.
//
// Names are matched without regard to case, which the column is not: somebody
// typing "Milk" on a phone means the catalog's "milk", and a second Ingredient
// would never match a Recipe that uses the first.
func resolveInventoryItems(ctx context.Context, items []common.InventoryItem, db *sql.DB) ([]common.InventoryItem, error) {
	if len(items) == 0 {
		return nil, nil
	}

	placeholders := make([]string, 0, len(items))
	args := make([]any, 0, len(items))
	for _, item := range items {
		name := strings.ToLower(strings.TrimSpace(item.Name))
		if name == "" {
			return nil, fmt.Errorf("%w: no name", ErrInvalidInventoryItem)
		}
		if _, _, err := inventoryAmount(item.Ingredient); err != nil {
			return nil, err
		}
		placeholders = append(placeholders, "?")
		args = append(args, name)
	}

	rows, err := db.QueryContext(ctx, fmt.Sprintf(
		"SELECT name FROM ingredient WHERE LOWER(name) IN (%s) ORDER BY id DESC;", strings.Join(placeholders, ",")), args...)
	if err != nil {
		return nil, fmt.Errorf("finding ingredients: %w", err)
	}
	defer rows.Close()
	// The oldest spelling wins where the catalog has two.
	known := map[string]string{}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, fmt.Errorf("reading an ingredient: %w", err)
		}
		known[strings.ToLower(name)] = name
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("finding ingredients: %w", err)
	}

	type place struct{ name, location string }
	at := map[place]int{}
	resolved := make([]common.InventoryItem, 0, len(items))
	for i, item := range items {
		item.Name = args[i].(string)
		if name, ok := known[item.Name]; ok {
			item.Name = name
		}
		key := place{item.Name, item.Location}
		if first, seen := at[key]; !seen {
			at[key] = len(resolved)
			resolved = append(resolved, item)
		} else if strings.TrimSpace(item.Quantity) != "" {
			resolved[first] = item
		}
	}
	return resolved, nil
}

// addToCatalog creates the Ingredients and Units these items use, with a Recipe's
// own steps.
//
// Each name goes in once, because two new rows with the same name in one
// statement are refused as duplicates.
func addToCatalog(ctx context.Context, items []common.InventoryItem, tx execer) error {
	var ingredients, units common.Recipe
	seenIngredients, seenUnits := map[string]bool{}, map[string]bool{}
	for _, item := range items {
		if !seenIngredients[item.Name] {
			seenIngredients[item.Name] = true
			ingredients.Ingredients = append(ingredients.Ingredients, item.Ingredient)
		}
		if _, unit, _ := inventoryAmount(item.Ingredient); unit != nil && !seenUnits[*unit] {
			seenUnits[*unit] = true
			units.Ingredients = append(units.Ingredients, common.Ingredient{Unit: *unit})
		}
	}

	if err := insertIngredients(ctx, ingredients, tx); err != nil {
		return err
	}
	if err := insertUnits(ctx, units, tx); err != nil {
		return err
	}
	classifyNewIngredients(ctx, ingredients, tx)
	return nil
}
