//go:build dbtest

package service

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strconv"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

func TestRegeneratingAShoppingList(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	bolognese := strconv.Itoa(dbtest.Value[int](t, db, "SELECT id FROM recipe WHERE slug = 'spaghetti-bolognese'"))
	chilli := strconv.Itoa(dbtest.Value[int](t, db, "SELECT id FROM recipe WHERE slug = 'veggie-chilli'"))

	if _, err := GenerateShoppingList(ctx, []string{bolognese}, caller, nil, db); err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	for _, name := range []string{"Onion", "Beef Mince"} {
		if err := BuyListItem(ctx, caller, name, true, db); err != nil {
			t.Fatalf("BuyListItem() error = %v", err)
		}
	}
	if err := AddExtraListItem(ctx, caller, "Bin Bags", true, db); err != nil {
		t.Fatalf("AddExtraListItem() error = %v", err)
	}

	list, err := GenerateShoppingList(ctx, []string{bolognese, chilli}, caller, nil, db)
	if err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	slices.Sort(list.Recipes)
	if want := []string{bolognese, chilli}; !slices.Equal(list.Recipes, want) {
		t.Errorf("recipes = %v, want %v", list.Recipes, want)
	}
	if tomatoes := list.Ingredients["Chopped Tomatoes"]; tomatoes == nil || len(tomatoes.Amounts) != 1 ||
		tomatoes.Amounts[0].Quantity != "3" || tomatoes.Amounts[0].Unit != "tin" {
		t.Errorf("800 g and 400 g of tomatoes = %+v, want 3 tins", tomatoes)
	}
	if !list.Ingredients["Onion"].IsBought || !list.Ingredients["Beef Mince"].IsBought {
		t.Error("something already bought came back unticked")
	}
	if list.Ingredients["Celery"].IsBought {
		t.Error("an item new to the list arrived ticked")
	}
	if extra := list.Extras["Bin Bags"]; extra == nil || !extra.IsBought {
		t.Errorf("the extra item = %+v, want it untouched", extra)
	}

	// An empty selection empties the Ingredient Items and nothing else.
	list, err = GenerateShoppingList(ctx, nil, caller, nil, db)
	if err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	if len(list.Ingredients) != 0 || len(list.Extras) != 1 {
		t.Errorf("ingredients = %v, extras = %v", list.Ingredients, list.Extras)
	}
}

func amountOf(t *testing.T, list *common.ShoppingList, name string) string {
	t.Helper()
	item := list.Ingredients[name]
	if item == nil || len(item.Amounts) != 1 {
		t.Fatalf("%s = %+v, want one amount", name, item)
	}
	return item.Amounts[0].Quantity + " " + item.Amounts[0].Unit
}

func TestScalingARecipeOnTheList(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	main := mustAddRecipe(t, db, caller, common.Recipe{
		Name: "Main", Serves: 4, Ingredients: []common.Ingredient{ingredient("Celery", "200", "gram")},
	})
	// Everything in it is shared with Main, so no `list` row names it.
	side := mustAddRecipe(t, db, caller, common.Recipe{
		Name: "Side", Ingredients: []common.Ingredient{ingredient("Celery", "50", "gram")},
	})
	ids := []string{strconv.Itoa(main), strconv.Itoa(side)}

	list, err := GenerateShoppingList(ctx, ids, caller, nil, db)
	if err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	if want := map[string]int{ids[0]: 4, ids[1]: 2}; !maps.Equal(list.People, want) {
		t.Errorf("people = %v, want what each recipe serves, %v", list.People, want)
	}
	if got := amountOf(t, list, "Celery"); got != "250 gram" {
		t.Errorf("unscaled celery = %s, want 250 gram", got)
	}
	if err := BuyListItem(ctx, caller, "Celery", true, db); err != nil {
		t.Fatalf("BuyListItem() error = %v", err)
	}

	list, err = SetRecipePeople(ctx, side, 6, caller, nil, db)
	if err != nil {
		t.Fatalf("SetRecipePeople() error = %v", err)
	}
	if got := amountOf(t, list, "Celery"); got != "350 gram" {
		t.Errorf("200 g + 50 g for three times as many = %s, want 350 gram", got)
	}
	if !list.Ingredients["Celery"].IsBought {
		t.Error("scaling a recipe unticked something already bought")
	}
	wantCount(t, db, 2, "shopping_list_event", "event_type = 'add_recipe'")

	// Regenerating, which is what ticking another recipe or asking Dave does,
	// keeps the number; taking the recipe off forgets it.
	if list, err = GenerateShoppingList(ctx, ids, caller, nil, db); err != nil || list.People[ids[1]] != 6 {
		t.Errorf("after regenerating, people = %v (error = %v), want 6 kept", list.People, err)
	}
	if _, err = GenerateShoppingList(ctx, ids[:1], caller, nil, db); err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	if list, err = GenerateShoppingList(ctx, ids, caller, nil, db); err != nil || list.People[ids[1]] != 2 {
		t.Errorf("after taking it off and back on, people = %v (error = %v), want 2", list.People, err)
	}

	if err := RemoveAllListItems(ctx, caller, db); err != nil {
		t.Fatalf("RemoveAllListItems() error = %v", err)
	}
	wantCount(t, db, 0, "list_recipe", "TRUE")
	if _, err := SetRecipePeople(ctx, side, 3, caller, nil, db); !errors.Is(err, ErrRecipeNotOnList) {
		t.Errorf("error = %v, want ErrRecipeNotOnList", err)
	}
}

func TestAListFromBeforeListRecipe(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	id := mustAddRecipe(t, db, caller, common.Recipe{
		Name: "Old", Serves: 3, Ingredients: []common.Ingredient{ingredient("Celery", "30", "gram")},
	})
	if _, err := GenerateShoppingList(ctx, []string{strconv.Itoa(id)}, caller, nil, db); err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	dbtest.Exec(t, db, "DELETE FROM list_recipe")

	stored, err := GetStoredList(ctx, caller, db)
	if err != nil {
		t.Fatalf("GetStoredList() error = %v", err)
	}
	if !slices.Equal(stored.Recipes, []string{strconv.Itoa(id)}) || stored.People[strconv.Itoa(id)] != 3 {
		t.Errorf("recipes = %v, people = %v", stored.Recipes, stored.People)
	}
	list, err := SetRecipePeople(ctx, id, 6, caller, nil, db)
	if err != nil {
		t.Fatalf("SetRecipePeople() error = %v", err)
	}
	if got := amountOf(t, list, "Celery"); got != "60 gram" {
		t.Errorf("celery = %s, want 60 gram", got)
	}
}

func TestAnItemWithSeveralAmountsIsOneCheckbox(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	id := mustAddRecipe(t, db, caller, common.Recipe{
		Name:        "Soup",
		Ingredients: []common.Ingredient{ingredient("Celery", "50", "gram"), ingredient("Celery", "1", "handful")},
	})

	list, err := GenerateShoppingList(ctx, []string{strconv.Itoa(id)}, caller, nil, db)
	if err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	if got := len(list.Ingredients["Celery"].Amounts); got != 2 {
		t.Fatalf("Celery has %d amounts, want 2", got)
	}

	if err := BuyListItem(ctx, caller, "Celery", true, db); err != nil {
		t.Fatalf("BuyListItem() error = %v", err)
	}
	wantCount(t, db, 0, "list", "name = 'Celery' AND NOT is_bought")
}

func TestShoppingListsAreSeparate(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	mine, theirs := seedCaller(db), callerFor(db, dbtest.AddPerson(t, db, "neighbour").UserID)
	for _, caller := range []*common.Caller{mine, theirs} {
		if err := AddExtraListItem(ctx, caller, "Milk", false, db); err != nil {
			t.Fatalf("AddExtraListItem() error = %v", err)
		}
	}

	if err := BuyListItem(ctx, mine, "Milk", true, db); err != nil {
		t.Fatalf("BuyListItem() error = %v", err)
	}
	if stored, err := GetStoredList(ctx, theirs, db); err != nil || stored.Extras["Milk"].IsBought {
		t.Errorf("buying mine ticked theirs (error = %v)", err)
	}

	if err := RemoveAllListItems(ctx, mine, db); err != nil {
		t.Fatalf("RemoveAllListItems() error = %v", err)
	}
	if stored, err := GetStoredList(ctx, theirs, db); err != nil || len(stored.Extras) != 1 {
		t.Errorf("clearing mine cleared theirs (error = %v)", err)
	}
}

// Both count days rather than rows, so regenerating a list all afternoon is one
// use.

// The client sends the whole set of Recipes each time, so logging what it sends
// would count every Recipe on the list as used again whenever another is ticked.
func TestOnlyARecipeNewToTheListIsAUse(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	first := mustAddRecipe(t, db, caller, common.Recipe{Name: "First"})
	second := mustAddRecipe(t, db, caller, common.Recipe{Name: "Second"})
	generate := func(ids ...int) {
		t.Helper()
		var recipeIDs []string
		for _, id := range ids {
			recipeIDs = append(recipeIDs, strconv.Itoa(id))
		}
		if _, err := GenerateShoppingList(ctx, recipeIDs, caller, nil, db); err != nil {
			t.Fatalf("GenerateShoppingList() error = %v", err)
		}
	}

	generate(first)
	generate(first, second)
	generate(second)
	wantCount(t, db, 1, "shopping_list_event", "recipe_id = ?", first)
	wantCount(t, db, 1, "shopping_list_event", "recipe_id = ?", second)

	generate(first, second)
	wantCount(t, db, 2, "shopping_list_event", "recipe_id = ?", first)
	wantCount(t, db, 1, "shopping_list_event", "recipe_id = ?", second)
}

func TestRemovingAnExtraItem(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	celery := mustAddRecipe(t, db, caller, common.Recipe{
		Name: "Celery Soup", Ingredients: []common.Ingredient{ingredient("Celery", "200", "gram")},
	})
	if _, err := GenerateShoppingList(ctx, []string{strconv.Itoa(celery)}, caller, nil, db); err != nil {
		t.Fatalf("GenerateShoppingList() error = %v", err)
	}
	other := callerFor(db, dbtest.AddPerson(t, db, "someone-else").UserID)
	for _, extra := range []struct {
		caller *common.Caller
		name   string
	}{{caller, "Celery"}, {caller, "Milk"}, {other, "Celery"}} {
		if err := AddExtraListItem(ctx, extra.caller, extra.name, false, db); err != nil {
			t.Fatalf("AddExtraListItem() error = %v", err)
		}
	}

	if err := RemoveExtraListItem(ctx, caller, "Celery", db); err != nil {
		t.Fatalf("RemoveExtraListItem() error = %v", err)
	}
	wantCount(t, db, 1, "list", "name = 'Celery' AND type = 'ingredient'")
	wantCount(t, db, 1, "list", "name = 'Milk'")
	// The one left is the other Account's.
	wantCount(t, db, 1, "list", "name = 'Celery' AND type = 'extra'")
}
