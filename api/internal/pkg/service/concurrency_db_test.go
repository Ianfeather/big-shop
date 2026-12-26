//go:build dbtest

package service

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"strconv"
	"sync"
	"testing"
	"time"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

// atOnce runs request n times together and returns every error.
func atOnce(n int, request func(i int) error) error {
	errs := make([]error, n)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			<-start
			errs[i] = request(i)
		})
	}
	close(start)
	wg.Wait()
	return errors.Join(errs...)
}

// Deleting a Recipe while somebody else in the Account saves an edit to it.
func TestDeletingARecipeWhileItIsEdited(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)

	for range 60 {
		recipe := stew()
		recipe.ID = mustAddRecipe(t, db, caller, recipe)

		edited := make(chan struct{})
		go func() {
			defer close(edited)
			// Refused if the delete got there first, which is right.
			EditRecipe(ctx, recipe, caller, db)
		}()
		time.Sleep(rand.N(15 * time.Millisecond))
		err := DeleteRecipe(ctx, recipe, caller, db)
		<-edited
		if err != nil {
			t.Fatalf("DeleteRecipe() error = %v", err)
		}
		wantCount(t, db, 0, "recipe", "id = ?", recipe.ID)
		wantCount(t, db, 0, "part", "recipe_id = ?", recipe.ID)
	}
}

// Every Account shares the catalog, so a save has to find an Ingredient that
// another one created a moment ago.
func TestSavesIntroducingTheSameIngredient(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)

	for round := range 10 {
		names := []string{fmt.Sprintf("Novelty %d", round), fmt.Sprintf("Oddity %d", round)}
		unit := fmt.Sprintf("smidgen %d", round)
		err := atOnce(8, func(i int) error {
			// In both orders, so that they can also hold what each other wants.
			first, second := names[i%2], names[1-i%2]
			_, err := AddRecipe(ctx, common.Recipe{
				Name: "Import",
				Ingredients: []common.Ingredient{
					{Name: first, Quantity: "1", Unit: unit, BaseUnit: "gram"},
					{Name: second, Quantity: "1", Unit: unit},
				},
			}, caller, db)
			return err
		})
		if err != nil {
			t.Fatalf("AddRecipe() errors = %v", err)
		}
		for _, name := range names {
			wantCount(t, db, 1, "ingredient", "name = ?", name)
			wantCount(t, db, 8, "part", "ingredient_id = (SELECT id FROM ingredient WHERE name = ?)", name)
		}
	}
}

// The same for what somebody has at home, which creates Ingredients too.
func TestInventoryIntroducingTheSameIngredient(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)

	for round := range 10 {
		name := fmt.Sprintf("novelty %d", round)
		err := atOnce(8, func(int) error {
			return AddInventoryItems(ctx, caller, []common.InventoryItem{
				{Ingredient: common.Ingredient{Name: name, Quantity: "1", Unit: "smidgen"}, Location: "fridge"},
			}, db)
		})
		if err != nil {
			t.Fatalf("AddInventoryItems() errors = %v", err)
		}
		wantCount(t, db, 1, "inventory_item", "ingredient_id = (SELECT id FROM ingredient WHERE name = ?)", name)
	}
}

// No Ingredients, because waiting for those would keep the saves apart.
func TestSavingTaggedRecipesAtOnce(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	tags := [][]string{{"Batch Cook", "Vegetarian"}, {"Vegetarian", "Batch Cook"}}

	for range 20 {
		if err := atOnce(8, func(i int) error {
			_, err := AddRecipe(ctx, common.Recipe{Name: "Stew", Tags: tags[i%2]}, caller, db)
			return err
		}); err != nil {
			t.Fatalf("AddRecipe() errors = %v", err)
		}
	}
	wantCount(t, db, 320, "recipe_tag", "recipe_id IN (SELECT id FROM recipe WHERE name = 'Stew')")
}

// Two people pressing the same button must leave one list, not two in one.
func TestGeneratingTheListAtOnce(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	ids := []string{
		strconv.Itoa(mustAddRecipe(t, db, caller, stew())),
		strconv.Itoa(mustAddRecipe(t, db, caller, stew())),
	}

	for round := range 15 {
		// Starting with no list half the time, when there is no row to wait for.
		if round%2 == 0 {
			if err := RemoveAllListItems(ctx, caller, db); err != nil {
				t.Fatal(err)
			}
		}
		if err := atOnce(6, func(int) error {
			_, err := GenerateShoppingList(ctx, ids, caller, nil, db)
			return err
		}); err != nil {
			t.Fatalf("generating: errors = %v", err)
		}
		wantCount(t, db, 1, "list", "account_id = ?", dbtest.SeedAccountID)
		wantCount(t, db, 2, "list_recipe", "account_id = ?", dbtest.SeedAccountID)
	}
}

// A save must not wait for one in another Account to finish adding to the
// catalog they share.
func TestAddingToTheCatalogDoesNotWait(t *testing.T) {
	db := dbtest.New(t)
	mustAddRecipe(t, db, seedCaller(db), stew())

	// What a save holds until it commits: the rows its lines point at.
	saving, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer saving.Rollback()
	if _, err := insertRecipeTx(context.Background(), saving, stew(), dbtest.SeedAccountID, false, nil); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	other, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Rollback()
	if err := addToCatalog(ctx, stew().Ingredients, other); err != nil {
		t.Errorf("addToCatalog() error = %v", err)
	}
}

// A name new to the catalog on two lines, with and without a trailing space.
func TestANewIngredientOnTwoLines(t *testing.T) {
	db := dbtest.New(t)
	id := mustAddRecipe(t, db, seedCaller(db), common.Recipe{Name: "Fattoush", Ingredients: []common.Ingredient{
		{Name: "Sumac", Quantity: "1", Unit: "smidgen"},
		{Name: "Sumac", Quantity: "2", Unit: "smidgen"},
		{Name: "Sumac ", Quantity: "3", Unit: "smidgen"},
	}})
	wantCount(t, db, 1, "ingredient", "name = 'Sumac'")
	wantCount(t, db, 1, "unit", "name = 'smidgen'")
	wantCount(t, db, 3, "part", "recipe_id = ?", id)
}
