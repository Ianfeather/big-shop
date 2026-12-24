package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"

	"recipes/internal/pkg/common"
)

// fakeExecer records every query it's asked to run, and can be configured to fail once a
// query contains a given substring - enough to test that insertIngredients/insertUnits/
// insertParts/insertTags build the right statements and correctly propagate a failure,
// without needing a real database.
type fakeExecer struct {
	queries []string
	failOn  string
}

func (f *fakeExecer) ExecContext(_ context.Context, query string, _ ...interface{}) (sql.Result, error) {
	f.queries = append(f.queries, query)
	if f.failOn != "" && strings.Contains(query, f.failOn) {
		return nil, errors.New("fake exec failure")
	}
	return fakeResult{}, nil
}

type fakeResult struct{}

func (fakeResult) LastInsertId() (int64, error) { return 1, nil }
func (fakeResult) RowsAffected() (int64, error) { return 1, nil }

func TestInsertIngredients(t *testing.T) {
	recipe := common.Recipe{Ingredients: []common.Ingredient{
		{Name: "flour", Quantity: "200", Unit: "gram"},
		{Name: "egg", Quantity: "2", Unit: ""},
	}}

	t.Run("propagates a failing Exec", func(t *testing.T) {
		fake := &fakeExecer{failOn: "INSERT INTO ingredient"}
		if err := insertIngredients(context.Background(), recipe, fake); err == nil {
			t.Fatal("expected an error, got nil")
		}
	})
}

func TestInsertUnits(t *testing.T) {
	recipe := common.Recipe{Ingredients: []common.Ingredient{
		{Name: "flour", Quantity: "200", Unit: "gram"},
		{Name: "egg", Quantity: "2", Unit: ""},
	}}

	t.Run("propagates a failing Exec", func(t *testing.T) {
		fake := &fakeExecer{failOn: "INSERT INTO unit"}
		if err := insertUnits(context.Background(), recipe, fake); err == nil {
			t.Fatal("expected an error, got nil")
		}
	})
}

func TestInsertParts(t *testing.T) {
	recipe := common.Recipe{
		ID: 42,
		Ingredients: []common.Ingredient{
			{Name: "flour", Quantity: "200", Unit: "gram"},
		},
	}

	t.Run("propagates a failing Exec", func(t *testing.T) {
		fake := &fakeExecer{failOn: "INSERT INTO part"}
		if err := insertParts(context.Background(), recipe, fake); err == nil {
			t.Fatal("expected an error, got nil")
		}
	})
}

func TestInsertTags(t *testing.T) {
	recipe := common.Recipe{ID: 42, Tags: []string{"Vegetarian", "Batch Cook"}}

	t.Run("propagates a failing delete without attempting the insert", func(t *testing.T) {
		fake := &fakeExecer{failOn: "DELETE FROM recipe_tag"}
		if err := insertTags(context.Background(), recipe, fake); err == nil {
			t.Fatal("expected an error, got nil")
		}
		if len(fake.queries) != 1 {
			t.Fatalf("expected the insert to never run after the delete failed, got %d queries", len(fake.queries))
		}
	})

	t.Run("propagates a failing insert", func(t *testing.T) {
		fake := &fakeExecer{failOn: "INSERT INTO recipe_tag"}
		if err := insertTags(context.Background(), recipe, fake); err == nil {
			t.Fatal("expected an error, got nil")
		}
	})
}

func TestClassifyNewIngredients(t *testing.T) {
	t.Run("an ingredient with no proposals issues no query", func(t *testing.T) {
		fake := &fakeExecer{}
		recipe := common.Recipe{Ingredients: []common.Ingredient{{Name: "flour", Quantity: "200", Unit: "gram"}}}
		classifyNewIngredients(context.Background(), recipe, fake)
		// Manual Entry and every edit of an existing Recipe land here.
		if len(fake.queries) != 0 {
			t.Errorf("expected no queries but got %v", fake.queries)
		}
	})

	t.Run("a non-positive unit size is skipped", func(t *testing.T) {
		fake := &fakeExecer{}
		recipe := common.Recipe{Ingredients: []common.Ingredient{{
			Name: "sumac", UnitSizes: map[string]float64{"": 0, "millilitre": -1},
		}}}
		classifyNewIngredients(context.Background(), recipe, fake)
		if len(fake.queries) != 0 {
			t.Errorf("expected no queries but got %v", fake.queries)
		}
	})

	// The spec is explicit that a classification failure must never fail a
	// recipe save. An earlier version returned an error both callers
	// propagated, so one bad proposal rolled back the whole recipe - and this
	// test asserted that wrong behaviour.
	t.Run("a failure is swallowed and the remaining writes still run", func(t *testing.T) {
		fake := &fakeExecer{failOn: "base_unit_id"}
		recipe := common.Recipe{Ingredients: []common.Ingredient{{
			Name: "sumac", BaseUnit: "gram", UnitSizes: map[string]float64{"millilitre": 0.5},
		}}}

		classifyNewIngredients(context.Background(), recipe, fake)

		if len(fake.queries) != 2 {
			t.Errorf("expected the unit size write to still be attempted, got %v", fake.queries)
		}
	})

	// The save holds locks other people's saves wait for, so a long import must
	// not take more round trips than a short one.
	t.Run("the number of statements does not grow with the number of ingredients", func(t *testing.T) {
		count := ""
		statements := func(ingredients int) int {
			recipe := common.Recipe{}
			for i := range ingredients {
				recipe.Ingredients = append(recipe.Ingredients, common.Ingredient{
					Name: fmt.Sprintf("sumac %d", i), BaseUnit: "gram", DisplayUnit: &count, PantryStaple: true,
					UnitSizes: map[string]float64{"": 150, "tin": 400},
				})
			}
			fake := &fakeExecer{}
			classifyNewIngredients(context.Background(), recipe, fake)
			return len(fake.queries)
		}
		if one, forty := statements(1), statements(40); one != 2 || forty != 2 {
			t.Errorf("1 ingredient took %d statements and 40 took %d, want 2 for both", one, forty)
		}
	})
}

func TestCanonicalUnit(t *testing.T) {
	for _, tc := range []struct{ in, want string }{
		// The case that matters: an abbreviation became a Relative Unit with no
		// factor, so "1 ml" never combined with "200 millilitre".
		{"ml", "millilitre"},
		{"g", "gram"},
		{"tsp", "teaspoon"},
		{"TBSP", "tablespoon"},
		{"Kg", "kilogram"},
		// Plurals fragment just as effectively as abbreviations.
		{"grams", "gram"},
		{"cloves", "clove"},
		// Whitespace is its own fragmentation route: UNIQUE(name) is
		// case-insensitive but not space-insensitive.
		{"  gram  ", "gram"},
		{" tsp", "teaspoon"},
		// Already canonical, or genuinely unknown: left alone. An unrecognised
		// Unit is a supported state - it simply won't combine until it has a
		// Unit Size.
		{"gram", "gram"},
		{"sprig", "sprig"},
		{"", ""},
	} {
		if got := canonicalUnit(tc.in); got != tc.want {
			t.Errorf("canonicalUnit(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestWithCanonicalUnitsDoesNotMutateTheCaller(t *testing.T) {
	original := common.Recipe{Ingredients: []common.Ingredient{{Name: "flour", Unit: "g"}}}

	normalised := withCanonicalUnits(original)

	if normalised.Ingredients[0].Unit != "gram" {
		t.Errorf("expected the copy to be normalised, got %q", normalised.Ingredients[0].Unit)
	}
	// Ingredients is a slice, so a careless implementation would write through
	// the shared backing array into the caller's recipe.
	if original.Ingredients[0].Unit != "g" {
		t.Errorf("caller's recipe was mutated: %q", original.Ingredients[0].Unit)
	}
}

// What it deletes, and in what order, is recipe_db_test.go's: the foreign keys
// refuse the wrong order there.
func TestDeleteRecipeData(t *testing.T) {
	t.Run("an empty but non-nil slice deletes nothing", func(t *testing.T) {
		fake := &fakeExecer{}
		if err := deleteRecipeData(context.Background(), fake, 7, []int{}); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		// The distinction that matters: collapsing empty into nil would turn
		// "no Recipes selected" into "wipe the account".
		if len(fake.queries) != 0 {
			t.Fatalf("expected no statements, got %v", fake.queries)
		}
	})

	t.Run("a failure part-way through is propagated", func(t *testing.T) {
		// Specifically the shopping_list_event step, because it is the one the
		// foreign key made necessary and the one a rewrite is most likely to
		// drop.
		fake := &fakeExecer{failOn: "shopping_list_event"}
		err := deleteRecipeData(context.Background(), fake, 7, nil)
		if err == nil {
			t.Fatal("expected an error")
		}
		if !strings.Contains(err.Error(), "shopping list events") {
			t.Errorf("error does not name the failing step: %v", err)
		}
		// And it stops there rather than pressing on to delete the recipe,
		// which is what the transaction then rolls back.
		if len(fake.queries) != 5 {
			t.Errorf("expected to stop after the failing statement, ran %d: %v", len(fake.queries), fake.queries)
		}
	})
}

// The permission rule behind Featured Recipes, in the only place it is decided.
//
// specs/completed/featured-recipes.md names getting this backwards as the trap: a check
// on whether the field is *present* rather than whether it *changed* would 403
// every ordinary user editing their own Recipe, because the client round-trips
// the whole object. So the unchanged cases are the ones worth most here, not
// the refusal.
func TestResolveFeatured(t *testing.T) {
	ptr := func(b bool) *bool { return &b }
	adminErr := errors.New("lookup failed")

	newCaller := func(admin bool, err error) *common.Caller {
		return common.NewCaller("auth0|someone", "",
			func() (string, int, error) { return "auth0|someone", 1, nil },
			func() (bool, error) { return admin, err },
		)
	}

	tests := []struct {
		name      string
		submitted *bool
		stored    bool
		admin     bool
		adminErr  error
		want      bool
		wantErr   error
	}{
		// The two that must never 403. A non-admin saving their own Recipe
		// sends the value back exactly as they received it.
		{name: "non-admin echoes false", submitted: ptr(false), stored: false, admin: false, want: false},
		{name: "non-admin echoes true", submitted: ptr(true), stored: true, admin: false, want: true},

		// Silence means "no opinion", which is what every write path predating
		// the field means. It must not be read as false, or an older client
		// would un-publish a Featured Recipe on an unrelated edit.
		{name: "absent leaves a featured recipe featured", submitted: nil, stored: true, admin: false, want: true},
		{name: "absent leaves an ordinary recipe ordinary", submitted: nil, stored: false, admin: false, want: false},

		// Changing it is the admin-only act.
		{name: "non-admin publishing is refused", submitted: ptr(true), stored: false, admin: false, wantErr: ErrNotAdmin},
		{name: "non-admin un-publishing is refused", submitted: ptr(false), stored: true, admin: false, wantErr: ErrNotAdmin},
		{name: "admin publishes", submitted: ptr(true), stored: false, admin: true, want: true},
		{name: "admin un-publishes", submitted: ptr(false), stored: true, admin: true, want: false},

		// A failed lookup is not a refusal - it must not be mistaken for one,
		// or a database blip would read to the caller as "you are not allowed".
		{name: "a failed admin lookup surfaces", submitted: ptr(true), stored: false, adminErr: adminErr, wantErr: adminErr},

		// ...and it is never consulted at all when nothing changed, which is
		// what keeps the query off every ordinary recipe save.
		{name: "no lookup when unchanged", submitted: ptr(false), stored: false, adminErr: adminErr, want: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := resolveFeatured(tt.submitted, tt.stored, newCaller(tt.admin, tt.adminErr))

			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("error = %v, want %v", err, tt.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error = %v", err)
			}
			if got != tt.want {
				t.Errorf("resolveFeatured() = %v, want %v", got, tt.want)
			}
		})
	}
}
