//go:build dbtest

package service

import (
	"context"
	"math"
	"os"
	"regexp"
	"strings"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

// Migration 052 matches nothing while the test database is built, because its
// Ingredients exist only in production. So this makes them, as production might
// hold them, and runs it.
func TestTheMacrosMigration(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	raw, err := os.ReadFile("../../../../migrations/052_macros_for_existing_ingredients.sql")
	if err != nil {
		t.Fatal(err)
	}
	migration := string(raw)
	// The seed has already done this for its own.
	dbtest.Exec(t, db, "DELETE FROM ingredient_macros")
	dbtest.Exec(t, db, "INSERT IGNORE INTO unit (name, kind) VALUES ('slice', 'relative')")

	names := map[string]bool{}
	_, macros, found := strings.Cut(migration, "-- ---- 6. Macros")
	if !found {
		t.Fatal("the migration has no Macros section")
	}
	for _, match := range regexp.MustCompile(`SELECT '((?:[^']|'')+)'`).FindAllStringSubmatch(macros, -1) {
		names[strings.ReplaceAll(match[1], "''", "'")] = true
	}
	for name := range names {
		dbtest.Exec(t, db, "INSERT IGNORE INTO ingredient (name) VALUES (?)", name)
	}
	// Somebody has already said what an egg weighs, and that honey is measured in
	// millilitres.
	dbtest.Exec(t, db, `INSERT INTO ingredient_unit_size (ingredient_id, unit_id, size)
		SELECT i.id, u.id, 63 FROM ingredient i, unit u WHERE i.name = 'egg' AND u.name = ''`)
	dbtest.Exec(t, db, `UPDATE ingredient SET base_unit_id = (SELECT id FROM unit WHERE name = 'millilitre')
		WHERE name = 'honey'`)

	for _, statement := range strings.Split(migration, ";\n") {
		if strings.TrimSpace(statement) != "" {
			dbtest.Exec(t, db, statement)
		}
	}

	units, err := GetUnitCatalog(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := GetIngredientCatalog(ctx, db, units)
	if err != nil {
		t.Fatal(err)
	}
	for name := range names {
		info := catalog.Get(name)
		if info.Macros == nil {
			t.Errorf("%s has no macros", name)
		} else if !plausible(*info.Macros) {
			t.Errorf("%s has %+v", name, *info.Macros)
		}
	}
	if size := catalog.Get("egg").UnitSizes[""]; size != 63 {
		t.Errorf("an egg now weighs %v, want the 63 it had", size)
	}
	// 304 per 100 g, and 100 ml weighs 140 g.
	if honey := catalog.Get("honey").Macros; honey == nil || math.Abs(honey.Calories-304*1.4) > 0.01 {
		t.Errorf("honey = %+v, want calories per 100 ml", honey)
	}
	if sizes := catalog.Get("honey").UnitSizes; len(sizes) != 0 {
		t.Errorf("honey is measured in millilitres and has Unit Sizes %v, which are in grams", sizes)
	}
	if milk := catalog.Get("milk"); milk.BaseUnit != "millilitre" {
		t.Errorf("milk's Base Unit is %q, want millilitre", milk.BaseUnit)
	}

	got := RecipeMacros(common.Recipe{Serves: 1, Ingredients: []common.Ingredient{
		{Name: "egg", Quantity: "2"},
		{Name: "milk", Quantity: "1", Unit: "tablespoon"},
	}}, units, catalog)
	if got == nil || len(got.Missing) != 0 || got.Calories < 150 || got.Calories > 200 {
		t.Errorf("two eggs and a spoon of milk = %+v", got)
	}
}
