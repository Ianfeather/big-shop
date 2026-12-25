//go:build dbtest

package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

func stew() common.Recipe {
	return common.Recipe{
		Name:        "Stew",
		Ingredients: []common.Ingredient{ingredient("Turnip", "2", "wedge")},
		Tags:        []string{"Batch Cook", "Vegetarian"},
	}
}

// The tags are the last thing written, so a tag that does not exist fails the
// save after every other row is in. `tag` has no writer, which makes this the
// one failure a request can really cause.
func TestAFailedAddLeavesNothingBehind(t *testing.T) {
	db := dbtest.New(t)
	recipe := stew()
	recipe.Tags = []string{"No Such Tag"}

	if _, err := AddRecipe(context.Background(), recipe, seedCaller(db), db); err == nil {
		t.Fatal("AddRecipe() saved a recipe with a tag that does not exist")
	}

	wantCount(t, db, 0, "recipe", "name = 'Stew'")
	wantCount(t, db, 0, "ingredient", "name = 'Turnip'")
	wantCount(t, db, 0, "unit", "name = 'wedge'")
}

func TestAFailedEditKeepsTheRecipeAsItWas(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	id := mustAddRecipe(t, db, seedCaller(db), stew())

	err := EditRecipe(ctx, common.Recipe{
		ID:          id,
		Name:        "Ruined",
		Ingredients: []common.Ingredient{ingredient("Ash", "1", "gram")},
		Tags:        []string{"No Such Tag"},
	}, seedCaller(db), db)
	if err == nil {
		t.Fatal("EditRecipe() saved a recipe with a tag that does not exist")
	}

	got, err := GetRecipeByID(ctx, id, seedCaller(db), db)
	if err != nil {
		t.Fatalf("GetRecipeByID() error = %v", err)
	}
	if got.Name != "Stew" || len(got.Tags) != 2 {
		t.Errorf("name = %q, tags = %v", got.Name, got.Tags)
	}
	if len(got.Ingredients) != 1 || got.Ingredients[0].Name != "Turnip" {
		t.Errorf("ingredients = %+v, want the turnip it was saved with", got.Ingredients)
	}
}

func TestEditReplacesLinesAndTags(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	id := mustAddRecipe(t, db, seedCaller(db), stew())

	if err := EditRecipe(ctx, common.Recipe{
		ID:          id,
		Name:        "Better Stew",
		Ingredients: []common.Ingredient{ingredient("Carrot", "3", ""), ingredient("Stock", "500", "ml")},
		Tags:        []string{"Vegetarian"},
	}, seedCaller(db), db); err != nil {
		t.Fatalf("EditRecipe() error = %v", err)
	}

	got, err := GetRecipeByID(ctx, id, seedCaller(db), db)
	if err != nil {
		t.Fatalf("GetRecipeByID() error = %v", err)
	}
	if got.Name != "Better Stew" || !slices.Equal(got.Tags, []string{"Vegetarian"}) {
		t.Errorf("name = %q, tags = %v", got.Name, got.Tags)
	}
	want := []common.Ingredient{
		{Name: "Carrot", Quantity: "3", Unit: "", Department: "vegetables"},
		{Name: "Stock", Quantity: "500", Unit: "millilitre"},
	}
	if len(got.Ingredients) != 2 || got.Ingredients[0].Name != want[0].Name ||
		got.Ingredients[0].Department != want[0].Department || got.Ingredients[1].Unit != want[1].Unit {
		t.Errorf("ingredients = %+v, want %+v", got.Ingredients, want)
	}

	got.Tags = nil
	if err := EditRecipe(ctx, *got, seedCaller(db), db); err != nil {
		t.Fatalf("EditRecipe() error = %v", err)
	}
	wantCount(t, db, 0, "recipe_tag", "recipe_id = ?", id)
}

// DeleteRecipe checks the owner first, so this is the second line of defence.
func TestDeleteRecipeDataIsScopedToTheAccount(t *testing.T) {
	db := dbtest.New(t)
	id := mustAddRecipe(t, db, seedCaller(db), stew())
	stranger := dbtest.AddPerson(t, db, "stranger")

	for _, ids := range [][]int{{id}, nil} {
		if err := deleteRecipeData(context.Background(), db, stranger.AccountID, ids); err != nil {
			t.Fatalf("deleteRecipeData(%v) error = %v", ids, err)
		}
		wantCount(t, db, 1, "recipe", "id = ?", id)
		wantCount(t, db, 1, "part", "recipe_id = ?", id)
		wantCount(t, db, 2, "recipe_tag", "recipe_id = ?", id)
	}
}

func TestServes(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	id := mustAddRecipe(t, db, caller, stew())
	serves := func() int {
		t.Helper()
		recipe, err := GetRecipeByID(ctx, id, caller, db)
		if err != nil {
			t.Fatalf("GetRecipeByID() error = %v", err)
		}
		return recipe.Serves
	}
	if got := serves(); got != defaultServes {
		t.Errorf("nobody said, serves = %d, want %d", got, defaultServes)
	}

	edited := stew()
	edited.ID, edited.Serves = id, 5
	for range 2 {
		if err := EditRecipe(ctx, edited, caller, db); err != nil {
			t.Fatalf("EditRecipe() error = %v", err)
		}
		if got := serves(); got != 5 {
			t.Errorf("serves = %d, want 5", got)
		}
		edited.Serves = 0 // an older client, which sends nothing
	}
}

func TestEditingARecipeThatIsNotYours(t *testing.T) {
	db := dbtest.New(t)
	id := mustAddRecipe(t, db, seedCaller(db), stew())
	stranger := dbtest.AddPerson(t, db, "stranger")

	edited := stew()
	edited.ID, edited.Name = id, "Mine Now"
	err := EditRecipe(context.Background(), edited, callerFor(db, stranger.UserID), db)

	if !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("error = %v, want sql.ErrNoRows", err)
	}
	wantCount(t, db, 1, "recipe", "id = ? AND name = 'Stew'", id)
}

// A proposal the database refuses must cost the classification and not the
// save. That rests on the database keeping a transaction usable after a statement in
// it fails.
func TestABadUnitSizeDoesNotFailTheSave(t *testing.T) {
	db := dbtest.New(t)
	recipe := stew()
	recipe.Ingredients[0].UnitSizes = map[string]float64{"wedge": 1e12} // decimal(12,4)

	id := mustAddRecipe(t, db, seedCaller(db), recipe)

	wantCount(t, db, 1, "part", "recipe_id = ?", id)
	wantCount(t, db, 0, "ingredient_unit_size", "size > 100000")
}

// Proposals are written together, and a statement the database refuses writes
// none of its rows.
func TestABadUnitSizeCostsOnlyItself(t *testing.T) {
	db := dbtest.New(t)
	recipe := common.Recipe{Name: "Import"}
	for i := range 40 {
		sizes := map[string]float64{"tin": 400, "clove": 5}
		if i == 17 {
			sizes["tin"] = 1e12
		}
		line := ingredient(fmt.Sprintf("Novelty %d", i), "1", "tin")
		line.UnitSizes = sizes
		recipe.Ingredients = append(recipe.Ingredients, line, ingredient("Garlic", "1", "clove"))
	}

	mustAddRecipe(t, db, seedCaller(db), recipe)

	const ofNovelties = "ingredient_id IN (SELECT id FROM ingredient WHERE name LIKE 'Novelty %')"
	wantCount(t, db, 79, "ingredient_unit_size", ofNovelties)
	wantCount(t, db, 1, "ingredient_unit_size",
		"ingredient_id = (SELECT id FROM ingredient WHERE name = 'Novelty 17')")
}

// One save can propose different values for the same Ingredient, because a recipe
// can list it twice.
func TestTheFirstProposalForAnIngredientWins(t *testing.T) {
	db := dbtest.New(t)
	asCount := ""
	line := func(name, base string, display *string, sizes map[string]float64) common.Ingredient {
		i := ingredient(name, "1", "tin")
		i.BaseUnit, i.DisplayUnit, i.UnitSizes = base, display, sizes
		return i
	}
	tin, invented := "tin", "smidgen"

	staple := line("Loomi", "", nil, nil)
	staple.PantryStaple = true
	mustAddRecipe(t, db, seedCaller(db), common.Recipe{
		Name: "Import",
		Ingredients: []common.Ingredient{
			staple,
			line("Loomi", "gram", &asCount, map[string]float64{"tin": 100, "smidgen": 1}),
			line("Loomi", "millilitre", &tin, map[string]float64{"tin": 200, "clove": 3}),
			// A Unit that does not exist is no answer, so the next line's is used.
			line("Sumac", "smidgen", &invented, map[string]float64{"tin": -1}),
			line("Sumac", "millilitre", &tin, map[string]float64{"tin": 300}),
			line("Sumac", "gram", &asCount, nil),
			// Names are compared exactly, so this is another Ingredient.
			line("sumac", "gram", nil, nil),
			line("Mastic", "smidgen", nil, nil),
		},
	})
	// And a later save changes nothing the first one settled.
	mustAddRecipe(t, db, seedCaller(db), common.Recipe{
		Name:        "Import again",
		Ingredients: []common.Ingredient{line("Loomi", "millilitre", &tin, map[string]float64{"tin": 999, "": 7})},
	})

	for _, want := range []struct{ name, base, display, sizes string }{
		{"Loomi", "gram", "", "=7 clove=3 tin=100"},
		{"Sumac", "millilitre", "tin", "tin=300"},
		{"sumac", "gram", "none", ""},
		{"Mastic", "none", "none", ""},
	} {
		var base, display, sizes string
		var isStaple bool
		if err := db.QueryRow(`
			SELECT COALESCE(b.name, 'none'), COALESCE(d.name, 'none'), i.pantry_staple,
				COALESCE((SELECT GROUP_CONCAT(u.name, '=', ROUND(s.size) ORDER BY u.name SEPARATOR ' ')
					FROM ingredient_unit_size s JOIN unit u ON u.id = s.unit_id WHERE s.ingredient_id = i.id), '')
			FROM ingredient i LEFT JOIN unit b ON b.id = i.base_unit_id LEFT JOIN unit d ON d.id = i.display_unit_id
			WHERE i.name = ?`, want.name).Scan(&base, &display, &isStaple, &sizes); err != nil {
			t.Fatalf("reading %s: %v", want.name, err)
		}
		if base != want.base || display != want.display || sizes != want.sizes || isStaple != (want.name == "Loomi") {
			t.Errorf("%s: base = %q, display = %q, sizes = %q, staple = %v, want %+v",
				want.name, base, display, sizes, isStaple, want)
		}
	}
	wantCount(t, db, 0, "unit", "name = 'smidgen'")
}

func TestClassificationFillsGapsAndNeverOverwritesAPerson(t *testing.T) {
	db := dbtest.New(t)
	asCount := ""
	proposal := func(name string) common.Ingredient {
		return common.Ingredient{
			Name: name, Quantity: "1", Unit: "gram",
			BaseUnit: "millilitre", DisplayUnit: &asCount, PantryStaple: true,
			UnitSizes: map[string]float64{"tin": 123, "clove": 5},
		}
	}

	mustAddRecipe(t, db, seedCaller(db), common.Recipe{
		Name: "Import",
		// Chopped Tomatoes is curated in the seed: gram, shown in tins of 400.
		Ingredients: []common.Ingredient{proposal("Passata"), proposal("Chopped Tomatoes")},
	})
	// The first proposal stands, whatever a later one says.
	second := proposal("Passata")
	second.BaseUnit, second.UnitSizes = "gram", map[string]float64{"tin": 999}
	mustAddRecipe(t, db, seedCaller(db), common.Recipe{Name: "Again", Ingredients: []common.Ingredient{second}})

	units, err := GetUnitCatalog(context.Background(), db)
	if err != nil {
		t.Fatalf("GetUnitCatalog() error = %v", err)
	}
	catalog, err := GetIngredientCatalog(context.Background(), db, units)
	if err != nil {
		t.Fatalf("GetIngredientCatalog() error = %v", err)
	}
	passata, tomatoes := catalog["Passata"], catalog["Chopped Tomatoes"]
	if passata.BaseUnit != "millilitre" || !passata.HasDisplayUnit || passata.DisplayUnit != "" ||
		!passata.PantryStaple || passata.UnitSizes["tin"] != 123 {
		t.Errorf("the new ingredient was not classified: %+v", passata)
	}
	if tomatoes.BaseUnit == "millilitre" || tomatoes.DisplayUnit != "tin" ||
		tomatoes.PantryStaple || tomatoes.UnitSizes["tin"] != 400 || tomatoes.UnitSizes["clove"] != 0 {
		t.Errorf("the curated ingredient was overwritten: %+v", tomatoes)
	}
}

// Everything migrations/ hangs off a Recipe by foreign key, at once. A child
// table added without a DELETE in deleteRecipeData fails here.
func TestDeletingARecipeThatHasBeenUsed(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	publish := true
	recipe := stew()
	recipe.Featured = &publish
	id := mustAddRecipe(t, db, caller, recipe)
	if _, err := GenerateShoppingList(ctx, []string{strconv.Itoa(id)}, caller, nil, db); err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	wantCount(t, db, 1, "shopping_list_event", "recipe_id = ?", id)
	taker := dbtest.AddPerson(t, db, "taker")
	copyID, _, err := CopyFeaturedRecipe(ctx, "stew", callerFor(db, taker.UserID), db)
	if err != nil {
		t.Fatalf("CopyFeaturedRecipe() error = %v", err)
	}

	stranger := callerFor(db, dbtest.AddPerson(t, db, "stranger").UserID)
	if err := DeleteRecipe(ctx, common.Recipe{ID: id}, stranger, db); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("a stranger deleting it: error = %v, want sql.ErrNoRows", err)
	}
	if err := DeleteRecipe(ctx, common.Recipe{ID: id}, caller, db); err != nil {
		t.Fatalf("DeleteRecipe() error = %v", err)
	}

	for _, table := range []string{"part", "recipe_tag", "list", "shopping_list_event"} {
		wantCount(t, db, 0, table, "recipe_id = ?", id)
	}
	wantCount(t, db, 0, "recipe", "id = ?", id)
	wantCount(t, db, 1, "ingredient", "name = 'Turnip'")
	// The copy is the taker's own Recipe and outlives what it came from.
	wantCount(t, db, 1, "recipe", "id = ? AND featured_from IS NULL", copyID)
}

// With one connection in the pool, a read that asks for a second while holding
// its first can never finish. In production it took more requests at once than
// the pool has connections, and then no route that needs the database answered.
func TestReadingARecipeNeedsOneConnection(t *testing.T) {
	db := dbtest.New(t)
	id := mustAddRecipe(t, db, seedCaller(db), stew())
	db.SetMaxOpenConns(1)

	for name, read := range map[string]func(context.Context) (*common.Recipe, error){
		"by id": func(ctx context.Context) (*common.Recipe, error) { return GetRecipeByID(ctx, id, seedCaller(db), db) },
		"by slug": func(ctx context.Context) (*common.Recipe, error) {
			return GetRecipeBySlug(ctx, "stew", seedCaller(db), db)
		},
	} {
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()

			recipe, err := read(ctx)
			if err != nil {
				t.Fatalf("error = %v", err)
			}
			if recipe.ID != id || len(recipe.Ingredients) != 1 || len(recipe.Tags) != 2 {
				t.Errorf("recipe = %+v, want the stew with its line and both tags", recipe)
			}
		})
	}
}

func TestGetRecipeIngredientsByIDs(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	full := mustAddRecipe(t, db, seedCaller(db), stew())
	empty := mustAddRecipe(t, db, seedCaller(db), common.Recipe{Name: "Water"})
	stranger := callerFor(db, dbtest.AddPerson(t, db, "stranger").UserID)
	theirs := mustAddRecipe(t, db, stranger, stew())

	recipes, err := GetRecipeIngredientsByIDs(ctx, []int{empty, full, empty}, seedCaller(db), db)
	if err != nil {
		t.Fatalf("error = %v", err)
	}
	if len(recipes) != 3 || recipes[0].ID != empty || recipes[1].ID != full || recipes[2].ID != empty {
		t.Fatalf("recipes = %+v, want one per requested id in order", recipes)
	}
	if recipes[0].Ingredients == nil || len(recipes[0].Ingredients) != 0 || len(recipes[1].Ingredients) != 1 {
		t.Errorf("ingredients = %+v", recipes)
	}

	for name, id := range map[string]int{"nobody's": 999999, "another account's": theirs} {
		if _, err := GetRecipeIngredientsByIDs(ctx, []int{full, id}, seedCaller(db), db); !errors.Is(err, sql.ErrNoRows) {
			t.Errorf("a recipe that is %s: error = %v, want sql.ErrNoRows", name, err)
		}
	}
}

func TestGetAllRecipes(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	person := dbtest.AddPerson(t, db, "cook")
	caller := callerFor(db, person.UserID)
	mustAddRecipe(t, db, caller, stew())
	mustAddRecipe(t, db, caller, common.Recipe{Name: "apple pie"})
	if _, _, err := CopyFeaturedRecipe(ctx, "thai-green-curry", caller, db); err != nil {
		t.Fatalf("CopyFeaturedRecipe() error = %v", err)
	}

	recipes, err := GetAllRecipes(ctx, db, caller)
	if err != nil {
		t.Fatalf("GetAllRecipes() error = %v", err)
	}

	if len(recipes) != 3 {
		t.Fatalf("recipes = %+v, want the account's three and nobody else's", recipes)
	}
	if recipes[0].Name != "apple pie" || recipes[1].Name != "Stew" || recipes[2].Name != "Thai Green Curry" {
		t.Errorf("order = %q, %q, %q", recipes[0].Name, recipes[1].Name, recipes[2].Name)
	}
	if len(recipes[0].Tags) != 0 || len(recipes[1].Tags) != 2 {
		t.Errorf("tags = %v and %v", recipes[0].Tags, recipes[1].Tags)
	}
	if recipes[1].Sample || !recipes[2].Sample {
		t.Error("only the copy of a Featured Recipe is a sample")
	}
}

func TestCopyFeaturedRecipe(t *testing.T) {
	ctx := context.Background()

	t.Run("copies the content and not the privilege", func(t *testing.T) {
		db := dbtest.New(t)
		caller := callerFor(db, dbtest.AddPerson(t, db, "taker").UserID)

		id, alreadyHad, err := CopyFeaturedRecipe(ctx, "store-cupboard-tomato-pasta", caller, db)
		if err != nil || alreadyHad {
			t.Fatalf("alreadyHad = %v, error = %v", alreadyHad, err)
		}
		recipe, err := GetRecipeByID(ctx, id, caller, db)
		if err != nil {
			t.Fatalf("GetRecipeByID() error = %v", err)
		}
		if len(recipe.Ingredients) != 5 || recipe.Method == "" || !slices.Equal(recipe.Tags, []string{"Vegetarian"}) {
			t.Errorf("copy = %+v", recipe)
		}
		if *recipe.Featured {
			t.Error("the copy is itself Featured")
		}

		again, alreadyHad, err := CopyFeaturedRecipe(ctx, "store-cupboard-tomato-pasta", caller, db)
		if err != nil || !alreadyHad || again != id {
			t.Errorf("a second copy: id = %d, alreadyHad = %v, error = %v; want %d, true, nil", again, alreadyHad, err, id)
		}
	})

	// One email link opened on a phone and a laptop.
	t.Run("two at once make one copy", func(t *testing.T) {
		db := dbtest.New(t)
		person := dbtest.AddPerson(t, db, "taker")

		const requests = 4
		var ids [requests]int
		var errs [requests]error
		var wg sync.WaitGroup
		for i := range requests {
			wg.Go(func() {
				ids[i], _, errs[i] = CopyFeaturedRecipe(ctx, "thai-green-curry", callerFor(db, person.UserID), db)
			})
		}
		wg.Wait()

		for i := range requests {
			if errs[i] != nil || ids[i] != ids[0] {
				t.Errorf("request %d: id = %d, error = %v; want %d", i, ids[i], errs[i], ids[0])
			}
		}
		wantCount(t, db, 1, "recipe", "account_id = ?", person.AccountID)
	})

	// The one that loses that race looks for the winner's copy, and must not need
	// a second connection to do it.
	t.Run("losing the race needs one connection", func(t *testing.T) {
		db := dbtest.New(t)
		person := dbtest.AddPerson(t, db, "taker")
		source := dbtest.Value[int](t, db, "SELECT id FROM recipe WHERE slug = 'thai-green-curry' AND featured = 1")

		winner, err := db.Begin()
		if err != nil {
			t.Fatalf("Begin() error = %v", err)
		}
		defer winner.Rollback()
		if _, err := insertRecipeTx(ctx, winner, common.Recipe{Name: "Thai Green Curry"}, person.AccountID, false, &source); err != nil {
			t.Fatalf("insertRecipeTx() error = %v", err)
		}

		// The loser cannot see the uncommitted copy, so its insert waits on it.
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		var alreadyHad bool
		var copyErr error
		done := make(chan struct{})
		go func() {
			defer close(done)
			_, alreadyHad, copyErr = CopyFeaturedRecipe(ctx, "thai-green-curry", callerFor(db, person.UserID), db)
		}()
		time.Sleep(time.Second)

		// Lowered now, so that the winner's connection is gone once it commits.
		db.SetMaxOpenConns(1)
		if err := winner.Commit(); err != nil {
			t.Fatalf("Commit() error = %v", err)
		}
		<-done
		if copyErr != nil || !alreadyHad {
			t.Errorf("alreadyHad = %v, error = %v; want true, nil", alreadyHad, copyErr)
		}
	})

	t.Run("refuses a recipe nobody published", func(t *testing.T) {
		db := dbtest.New(t)
		caller := callerFor(db, dbtest.AddPerson(t, db, "taker").UserID)

		if _, _, err := CopyFeaturedRecipe(ctx, "veggie-chilli", caller, db); !errors.Is(err, sql.ErrNoRows) {
			t.Errorf("error = %v, want sql.ErrNoRows", err)
		}
	})

	t.Run("refuses a slug two published recipes share", func(t *testing.T) {
		db := dbtest.New(t)
		publish := true
		mustAddRecipe(t, db, seedCaller(db), common.Recipe{Name: "Thai Green Curry", Featured: &publish})
		caller := callerFor(db, dbtest.AddPerson(t, db, "taker").UserID)

		if _, _, err := CopyFeaturedRecipe(ctx, "thai-green-curry", caller, db); !errors.Is(err, ErrAmbiguousFeaturedSlug) {
			t.Errorf("error = %v, want ErrAmbiguousFeaturedSlug", err)
		}
	})
}

// The names sent to Jev only ever come from the caller's own Account.
func TestSimilarCandidatesAreTheAccountsOwn(t *testing.T) {
	db := dbtest.New(t)
	mine := mustAddRecipe(t, db, seedCaller(db), stew())
	stranger := dbtest.AddPerson(t, db, "stranger")
	theirs := mustAddRecipe(t, db, callerFor(db, stranger.UserID), common.Recipe{Name: "Secret Stew"})

	got, err := loadCandidates(context.Background(), db, dbtest.SeedAccountID, []int{theirs, mine, 999999})
	if err != nil {
		t.Fatalf("loadCandidates() error = %v", err)
	}
	if len(got) != 1 || got[0].id != mine || got[0].name != "Stew" {
		t.Errorf("candidates = %+v, want only recipe %d", got, mine)
	}
}
