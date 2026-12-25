package service

import (
	"context"
	"database/sql"
	"fmt"

	"golang.org/x/sync/errgroup"

	"recipes/internal/pkg/common"
)

// RecipeOverview is what choosing between Recipes needs to know about one.
type RecipeOverview struct {
	ID     int      `json:"id"`
	Name   string   `json:"name"`
	Tags   []string `json:"tags"`
	Serves int      `json:"serves"`
	// Names only, without the Pantry Staples, which tell no two Recipes apart.
	Ingredients []string `json:"ingredients"`
	TimesAdded  int      `json:"timesAdded" doc:"How many times it has been put on the Shopping List. Adds within three days of each other count once."`
	// Nil when it never has been.
	DaysSinceAdded *int `json:"daysSinceAdded,omitempty" doc:"Days since it was last put on the Shopping List. Absent if it never was."`
}

// GetRecipeOverviews returns every Recipe in the Account with its Ingredients
// and its history, in a fixed number of queries however many there are.
func GetRecipeOverviews(ctx context.Context, caller *common.Caller, db *sql.DB) ([]RecipeOverview, error) {
	accountID, err := caller.AccountID()
	if err != nil {
		return nil, fmt.Errorf("getting account ID: %w", err)
	}

	var (
		recipes []Recipe
		details map[int]recipeDetails
		uses    map[int]recipeUse
	)
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() (err error) {
		recipes, err = GetAllRecipes(gctx, db, caller)
		return err
	})
	g.Go(func() (err error) {
		details, err = getRecipeDetails(gctx, accountID, db)
		return err
	})
	g.Go(func() (err error) {
		uses, err = getRecipeUses(gctx, accountID, db)
		return err
	})
	if err := g.Wait(); err != nil {
		return nil, err
	}

	overviews := make([]RecipeOverview, 0, len(recipes))
	for _, recipe := range recipes {
		detail, ok := details[recipe.ID]
		if !ok {
			// Saved or deleted between the two reads.
			continue
		}
		overview := RecipeOverview{
			ID: recipe.ID, Name: recipe.Name, Tags: recipe.Tags,
			Serves: detail.serves, Ingredients: detail.ingredients,
		}
		if use, ok := uses[recipe.ID]; ok {
			overview.TimesAdded = use.timesAdded
			overview.DaysSinceAdded = &use.daysSince
		}
		overviews = append(overviews, overview)
	}
	return overviews, nil
}

type recipeDetails struct {
	serves      int
	ingredients []string
}

func getRecipeDetails(ctx context.Context, accountID int, db *sql.DB) (map[int]recipeDetails, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT recipe.id, recipe.serves, ingredient.name
		FROM recipe
			LEFT JOIN part ON part.recipe_id = recipe.id
			LEFT JOIN ingredient ON ingredient.id = part.ingredient_id AND NOT ingredient.pantry_staple
		WHERE recipe.account_id = ?
		ORDER BY part.id
	`, accountID)
	if err != nil {
		return nil, fmt.Errorf("querying recipe ingredients: %w", err)
	}
	defer rows.Close()

	details := map[int]recipeDetails{}
	for rows.Next() {
		var id, serves int
		var ingredient sql.NullString
		if err := rows.Scan(&id, &serves, &ingredient); err != nil {
			return nil, fmt.Errorf("scanning recipe ingredient: %w", err)
		}
		detail, ok := details[id]
		if !ok {
			detail = recipeDetails{serves: serves, ingredients: []string{}}
		}
		if ingredient.Valid {
			detail.ingredients = append(detail.ingredients, ingredient.String)
		}
		details[id] = detail
	}
	return details, rows.Err()
}
