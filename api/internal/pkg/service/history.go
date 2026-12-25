package service

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"recipes/internal/pkg/common"
)

// LogShoppingListEvent logs shopping list changes for meal planning
// intelligence - one row per Recipe, written in one statement.
//
// It was one INSERT per Recipe, which is the second of the two loops that made
// POST /shopping-list cost more the more Recipes you put on the list. One
// multi-row INSERT is the shape AddIngredientListItems already uses, so the
// route's cost stops growing with the Recipe count on this path too.
//
// Still all-or-nothing on failure, as it was: a single statement either writes
// every row or none, where the loop could leave a partial history behind. The
// caller treats the whole thing as best-effort either way.
func LogShoppingListEvent(ctx context.Context, caller *common.Caller, eventType string, recipeIDs []int, db *sql.DB) error {
	if len(recipeIDs) == 0 {
		return nil
	}

	accountID, err := caller.AccountID()
	if err != nil {
		return fmt.Errorf("could not get account ID: %w", err)
	}

	placeholders := make([]string, 0, len(recipeIDs))
	args := make([]interface{}, 0, len(recipeIDs)*3)
	for _, recipeID := range recipeIDs {
		placeholders = append(placeholders, "(?, ?, ?)")
		args = append(args, accountID, eventType, recipeID)
	}

	query := fmt.Sprintf(`
		INSERT INTO shopping_list_event
		(account_id, event_type, recipe_id)
		VALUES %s
	`, strings.Join(placeholders, ","))

	if _, err := db.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("could not log shopping list event: %w", err)
	}
	return nil
}

// LogShoppingListClearEvent logs when user clears the shopping list
func LogShoppingListClearEvent(ctx context.Context, caller *common.Caller, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return fmt.Errorf("could not get account ID: %w", err)
	}

	query := `
		INSERT INTO shopping_list_event
		(account_id, event_type)
		VALUES (?, 'clear_list')
	`
	if _, err := db.ExecContext(ctx, query, accountID); err != nil {
		return fmt.Errorf("could not log clear event: %w", err)
	}
	return nil
}

// sameUseDays is how soon after an event another for the same Recipe is still the
// same use of it.
//
// A Recipe added, taken off and added again is being used once. It also makes
// sense of the events written before 25 December 2026, when every Recipe on the
// list was logged again each time the list changed.
const sameUseDays = 3

// recipeUse is how often a Recipe has been put on the Shopping List.
type recipeUse struct {
	timesAdded int
	daysSince  int
}

// getRecipeUses returns the history of every Recipe the Account has ever put on
// its Shopping List, by Recipe id.
func getRecipeUses(ctx context.Context, accountID int, db *sql.DB) (map[int]recipeUse, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT recipe_id, COUNT(*), DATEDIFF(NOW(), MAX(created_at))
		FROM (
			SELECT recipe_id, created_at,
			       LAG(created_at) OVER (PARTITION BY recipe_id ORDER BY created_at, id) AS previous
			FROM shopping_list_event
			WHERE account_id = ? AND event_type = 'add_recipe' AND recipe_id IS NOT NULL
		) event
		WHERE previous IS NULL OR DATEDIFF(created_at, previous) > ?
		GROUP BY recipe_id
	`, accountID, sameUseDays)
	if err != nil {
		return nil, fmt.Errorf("querying recipe uses: %w", err)
	}
	defer rows.Close()

	uses := map[int]recipeUse{}
	for rows.Next() {
		var id int
		var use recipeUse
		if err := rows.Scan(&id, &use.timesAdded, &use.daysSince); err != nil {
			return nil, fmt.Errorf("scanning recipe use: %w", err)
		}
		uses[id] = use
	}
	return uses, rows.Err()
}
