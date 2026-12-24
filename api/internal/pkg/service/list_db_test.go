//go:build dbtest

package service

import (
	"context"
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
func TestRecipeHistoryCountsDays(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := seedCaller(db)
	busy := mustAddRecipe(t, db, caller, common.Recipe{Name: "Busy Day"})
	regular := mustAddRecipe(t, db, caller, common.Recipe{Name: "Regular"})
	old := mustAddRecipe(t, db, caller, common.Recipe{Name: "Old"})
	add := func(recipe, daysAgo int) {
		dbtest.Exec(t, db, `INSERT INTO shopping_list_event (account_id, event_type, recipe_id, created_at)
			VALUES (?, 'add_recipe', ?, DATE_SUB(NOW(), INTERVAL ? DAY))`, dbtest.SeedAccountID, recipe, daysAgo)
	}
	add(busy, 1)
	add(busy, 1)
	add(busy, 1)
	add(regular, 2)
	add(regular, 9)
	add(old, 50)
	add(old, 60)
	add(old, 70)
	if err := LogShoppingListClearEvent(ctx, caller, db); err != nil {
		t.Fatalf("LogShoppingListClearEvent() error = %v", err)
	}

	recent, err := GetRecentRecipeUsage(ctx, caller, 30, 10, db)
	if err != nil {
		t.Fatalf("GetRecentRecipeUsage() error = %v", err)
	}
	if want := []int{busy, regular}; !slices.Equal(recent, want) {
		t.Errorf("recent = %v, want %v", recent, want)
	}
	favorites, err := GetFavoriteRecipes(ctx, caller, 10, db)
	if err != nil {
		t.Fatalf("GetFavoriteRecipes() error = %v", err)
	}
	if want := []int{old, regular}; !slices.Equal(favorites, want) {
		t.Errorf("favorites = %v, want %v", favorites, want)
	}
}
