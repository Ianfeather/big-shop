//go:build dbtest

package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

func inFridge(name, quantity, unit string) common.InventoryItem {
	return common.InventoryItem{Location: "fridge", Ingredient: ingredient(name, quantity, unit)}
}

// inventoryOf lists an Account's items as "name place amount unit".
func inventoryOf(t *testing.T, db *sql.DB, caller *common.Caller) []string {
	t.Helper()
	items, err := GetInventory(context.Background(), caller, db)
	if err != nil {
		t.Fatalf("GetInventory() error = %v", err)
	}
	out := []string{}
	for _, i := range items {
		out = append(out, fmt.Sprintf("%s %s %s %s", i.Name, i.Location, i.Quantity, i.Unit))
	}
	return out
}

func wantInventory(t *testing.T, db *sql.DB, caller *common.Caller, want ...string) {
	t.Helper()
	if got := inventoryOf(t, db, caller); fmt.Sprintf("%q", got) != fmt.Sprintf("%q", want) {
		t.Errorf("inventory = %q, want %q", got, want)
	}
}

func mustAddInventory(t *testing.T, db *sql.DB, caller *common.Caller, items ...common.InventoryItem) {
	t.Helper()
	if err := AddInventoryItems(context.Background(), caller, items, db); err != nil {
		t.Fatalf("AddInventoryItems() error = %v", err)
	}
}

func TestAddInventoryItems(t *testing.T) {
	db := dbtest.New(t)
	caller := callerFor(db, dbtest.AddPerson(t, db, "cook").UserID)

	butter := inFridge("butter", "250", "g")
	frozen := butter
	frozen.Location = "freezer"
	mustAddInventory(t, db, caller, butter, frozen, inFridge("Rice", "", ""), inFridge("lemon", "1 1/2", ""))
	wantInventory(t, db, caller,
		"butter fridge 250 gram", "butter freezer 250 gram", "lemon fridge 1.5 ", "rice fridge  ")

	// A new count replaces the old one. Saying only that it is there does not.
	mustAddInventory(t, db, caller, inFridge("butter", "", ""), inFridge("lemon", "3", ""), inFridge("rice", "2", "bag"))
	wantInventory(t, db, caller,
		"butter fridge 250 gram", "butter freezer 250 gram", "lemon fridge 3 ", "rice fridge 2 bag")
}

// Two photos of one shelf name the same new thing twice.
func TestAddInventoryItemsNamedTwice(t *testing.T) {
	db := dbtest.New(t)
	caller := callerFor(db, dbtest.AddPerson(t, db, "cook").UserID)

	mustAddInventory(t, db, caller,
		inFridge("quince paste", "1", "tub"), inFridge("Quince Paste ", "", ""), inFridge("salsa", "1", "tub"))
	wantInventory(t, db, caller, "quince paste fridge 1 tub", "salsa fridge 1 tub")
}

func TestInventoryUsesTheCatalogsSpelling(t *testing.T) {
	db := dbtest.New(t)
	caller := callerFor(db, dbtest.AddPerson(t, db, "cook").UserID)

	// Seeded as "Celery".
	mustAddInventory(t, db, caller, inFridge("celery", "1", ""))
	wantInventory(t, db, caller, "Celery fridge 1 ")
	wantCount(t, db, 1, "ingredient", "LOWER(name) = 'celery'")
}

func TestInventoryClassifiesNewIngredients(t *testing.T) {
	db := dbtest.New(t)
	caller := callerFor(db, dbtest.AddPerson(t, db, "cook").UserID)

	oat := inFridge("oat milk", "1", "litre")
	oat.BaseUnit = "millilitre"
	mustAddInventory(t, db, caller, oat)
	base := dbtest.Value[string](t, db,
		"SELECT unit.name FROM ingredient JOIN unit ON unit.id = ingredient.base_unit_id WHERE ingredient.name = 'oat milk'")
	if base != "millilitre" {
		t.Errorf("base unit = %q, want millilitre", base)
	}
}

func TestInvalidInventoryItems(t *testing.T) {
	db := dbtest.New(t)
	caller := callerFor(db, dbtest.AddPerson(t, db, "cook").UserID)

	for _, bad := range []common.InventoryItem{
		inFridge(" ", "1", ""), inFridge("rice", "some", ""), inFridge("rice", "-1", ""), inFridge("rice", "1e12", ""),
	} {
		err := AddInventoryItems(context.Background(), caller, []common.InventoryItem{inFridge("milk", "", ""), bad}, db)
		if !errors.Is(err, ErrInvalidInventoryItem) {
			t.Errorf("adding %+v: error = %v, want ErrInvalidInventoryItem", bad, err)
		}
	}
	wantInventory(t, db, caller)
}

func TestUpdateAndRemoveInventoryItem(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	caller := callerFor(db, dbtest.AddPerson(t, db, "cook").UserID)
	neighbour := callerFor(db, dbtest.AddPerson(t, db, "neighbour").UserID)

	frozen := inFridge("butter", "1", "")
	frozen.Location = "freezer"
	mustAddInventory(t, db, caller, inFridge("butter", "250", "gram"), frozen, inFridge("milk", "1", "litre"))
	items, err := GetInventory(ctx, caller, db)
	if err != nil {
		t.Fatal(err)
	}
	butter, milk := items[0], items[2]

	milk.Location, milk.Quantity, milk.Unit = "freezer", "", ""
	// Twice, because the second changes nothing and is still not "not found".
	for range 2 {
		if err := UpdateInventoryItem(ctx, caller, milk, db); err != nil {
			t.Fatalf("UpdateInventoryItem() error = %v", err)
		}
	}
	wantInventory(t, db, caller, "butter fridge 250 gram", "butter freezer 1 ", "milk freezer  ")

	butter.Location = "freezer"
	if err := UpdateInventoryItem(ctx, caller, butter, db); !errors.Is(err, ErrInventoryItemExists) {
		t.Errorf("moving onto another item: error = %v, want ErrInventoryItemExists", err)
	}
	butter.Location, butter.Unit = "fridge", "no such unit"
	if err := UpdateInventoryItem(ctx, caller, butter, db); !errors.Is(err, ErrInvalidInventoryItem) {
		t.Errorf("an unknown unit: error = %v, want ErrInvalidInventoryItem", err)
	}

	// Nobody else can change or remove it.
	if err := UpdateInventoryItem(ctx, neighbour, milk, db); !errors.Is(err, ErrInventoryItemNotFound) {
		t.Errorf("another account's item: error = %v, want ErrInventoryItemNotFound", err)
	}
	if err := RemoveInventoryItem(ctx, neighbour, milk.ID, db); err != nil {
		t.Fatal(err)
	}
	wantInventory(t, db, caller, "butter fridge 250 gram", "butter freezer 1 ", "milk freezer  ")

	for range 2 {
		if err := RemoveInventoryItem(ctx, caller, milk.ID, db); err != nil {
			t.Fatalf("RemoveInventoryItem() error = %v", err)
		}
	}
	wantInventory(t, db, caller, "butter fridge 250 gram", "butter freezer 1 ")
}
