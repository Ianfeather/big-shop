//go:build dbtest

package service

import (
	"context"
	"slices"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

func TestRegularItems(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := callerFor(db, dbtest.AddPerson(t, db, "shopper").UserID)
	neighbour := callerFor(db, dbtest.AddPerson(t, db, "neighbour").UserID)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	names := func(caller *common.Caller) []string {
		t.Helper()
		items, err := GetRegularItems(ctx, caller, db)
		must(err)
		got := []string{}
		for _, item := range items {
			got = append(got, item.Name)
		}
		return got
	}

	for _, name := range []string{"oat milk", "Cereal", "bin bags", "CEREAL", "Cereal"} {
		must(AddRegularItem(ctx, caller, name, db))
	}
	must(AddRegularItem(ctx, neighbour, "Cereal", db))
	if got, want := names(caller), []string{"bin bags", "Cereal", "oat milk"}; !slices.Equal(got, want) {
		t.Fatalf("regulars = %v, want %v", got, want)
	}

	// Already on the list, one of them in another case and bought.
	must(AddExtraListItem(ctx, caller, "Bin Bags", true, db))
	must(AddRegularItemsToList(ctx, caller, db))
	must(AddRegularItemsToList(ctx, caller, db))
	wantCount(t, db, 3, "list", "type = 'extra'")
	list, err := GetShoppingList(ctx, caller, nil, db)
	must(err)
	if bags := list.Extras["Bin Bags"]; bags == nil || !bags.IsBought {
		t.Errorf("Bin Bags = %+v, want it still bought", bags)
	}
	if cereal := list.Extras["Cereal"]; cereal == nil || cereal.IsBought {
		t.Errorf("Cereal = %+v, want it on the list to buy", cereal)
	}

	// The reason they are not kept in `list`.
	must(RemoveAllListItems(ctx, caller, db))
	if got := names(caller); len(got) != 3 {
		t.Errorf("after clearing the list, regulars = %v", got)
	}

	items, err := GetRegularItems(ctx, caller, db)
	must(err)
	must(RemoveRegularItem(ctx, neighbour, items[0].ID, db))
	if got := names(caller); len(got) != 3 {
		t.Errorf("another account removed one: %v", got)
	}
	must(RemoveRegularItem(ctx, caller, items[0].ID, db))
	if got, want := names(caller), []string{"Cereal", "oat milk"}; !slices.Equal(got, want) {
		t.Errorf("after removing one, regulars = %v, want %v", got, want)
	}
}
