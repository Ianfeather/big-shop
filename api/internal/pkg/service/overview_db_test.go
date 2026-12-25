//go:build dbtest

package service

import (
	"context"
	"slices"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

func TestRecipeOverviews(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	person := dbtest.AddPerson(t, db, "planner")
	caller := callerFor(db, person.UserID)
	dbtest.Exec(t, db, "UPDATE ingredient SET pantry_staple = TRUE WHERE name = 'Olive Oil'")

	weekly := mustAddRecipe(t, db, caller, common.Recipe{
		Name: "Weekly", Serves: 4, Tags: []string{"Batch Cook", "Vegetarian"},
		Ingredients: []common.Ingredient{ingredient("Celery", "1", ""), ingredient("Olive Oil", "1", "tablespoon")},
	})
	kept := mustAddRecipe(t, db, caller, common.Recipe{Name: "Kept On The List"})
	never := mustAddRecipe(t, db, caller, common.Recipe{Name: "Never"})
	mustAddRecipe(t, db, seedCaller(db), common.Recipe{Name: "Another Account's"})

	add := func(recipe int, daysAgo ...int) {
		for _, days := range daysAgo {
			dbtest.Exec(t, db, `INSERT INTO shopping_list_event (account_id, event_type, recipe_id, created_at)
				VALUES (?, 'add_recipe', ?, DATE_SUB(NOW(), INTERVAL ? DAY))`, person.AccountID, recipe, days)
		}
	}
	add(weekly, 21, 14, 7)
	// What one shop looked like while the whole list was logged on every change.
	add(kept, 43, 42, 42, 40)

	overviews, err := GetRecipeOverviews(ctx, caller, db)
	if err != nil {
		t.Fatalf("GetRecipeOverviews() error = %v", err)
	}
	byID := map[int]RecipeOverview{}
	for _, overview := range overviews {
		byID[overview.ID] = overview
	}
	if len(byID) != 3 {
		t.Fatalf("overviews = %+v, want this Account's three", overviews)
	}

	got := byID[weekly]
	slices.Sort(got.Tags)
	if got.Name != "Weekly" || got.Serves != 4 || !slices.Equal(got.Tags, []string{"Batch Cook", "Vegetarian"}) {
		t.Errorf("weekly = %+v", got)
	}
	if !slices.Equal(got.Ingredients, []string{"Celery"}) {
		t.Errorf("ingredients = %v, want Celery without the Pantry Staple", got.Ingredients)
	}
	if got.TimesAdded != 3 || got.DaysSinceAdded == nil || *got.DaysSinceAdded != 7 {
		t.Errorf("weekly was added %d times, last %v days ago, want 3 and 7", got.TimesAdded, got.DaysSinceAdded)
	}
	if got := byID[kept]; got.TimesAdded != 1 || got.DaysSinceAdded == nil || *got.DaysSinceAdded != 43 {
		t.Errorf("kept = %+v, want one use, 43 days ago", got)
	}
	if got := byID[never]; got.TimesAdded != 0 || got.DaysSinceAdded != nil || got.Ingredients == nil {
		t.Errorf("never = %+v, want no history and an empty list of ingredients", got)
	}
}
