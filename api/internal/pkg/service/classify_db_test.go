//go:build dbtest

package service

import (
	"context"
	"database/sql"
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

// classifyNewIngredients writes to a catalog every Account shares, in SQL that
// handles many Ingredients at once. This holds it to the rules written the plain
// way, one statement per value, by giving both the same random proposals and
// comparing every row of the catalog.
//
// The recipes build on each other, so later ones meet Ingredients that are
// already classified, partly classified or curated.
func TestClassificationMatchesOneStatementPerValue(t *testing.T) {
	db := dbtest.New(t)
	ctx := context.Background()
	const recipes, seed = 40, 1
	random := rand.New(rand.NewPCG(seed, 0))

	// What a person might have settled, including "gram", which is stored as no
	// Base Unit at all.
	dbtest.Exec(t, db, `INSERT INTO ingredient (name, curated) VALUES ('Novelty 0', TRUE)`)
	dbtest.Exec(t, db, `
		INSERT INTO ingredient (name, curated, base_unit_id)
		SELECT 'Novelty 1', TRUE, id FROM unit WHERE name = 'millilitre'`)

	changed := 0
	for n := range recipes {
		recipe := randomProposals(random, n)
		if err := insertUnits(ctx, recipe, db); err != nil {
			t.Fatal(err)
		}
		if err := insertIngredients(ctx, recipe, db); err != nil {
			t.Fatal(err)
		}
		before := catalogRows(t, db)

		reference, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		classifyOneValueAtATime(ctx, recipe, reference)
		want := catalogRows(t, reference)
		if err := reference.Rollback(); err != nil {
			t.Fatal(err)
		}

		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		classifyNewIngredients(ctx, recipe, tx)
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
		got := catalogRows(t, db)

		if !slices.Equal(got, want) {
			for _, row := range got {
				if !slices.Contains(want, row) {
					t.Errorf("got  %s", row)
				}
			}
			for _, row := range want {
				if !slices.Contains(got, row) {
					t.Errorf("want %s", row)
				}
			}
			t.Fatalf("recipe %d of seed %d: the catalog differs, for %+v", n, seed, recipe.Ingredients)
		}
		if !slices.Equal(got, before) {
			changed++
		}
	}
	// Two that both write nothing would agree as well.
	if changed < recipes/2 {
		t.Errorf("only %d of %d recipes changed the catalog", changed, recipes)
	}
}

// randomProposals is a recipe of the kinds of line Recipe Import can send,
// sensible or not: Ingredients listed twice, Units that do not exist, sizes the
// column cannot hold.
func randomProposals(random *rand.Rand, n int) common.Recipe {
	pick := func(values ...string) string { return values[random.IntN(len(values))] }

	lines := 1 + random.IntN(14)
	if n%20 == 19 {
		lines = maxProposalsPerStatement + 5
	}
	recipe := common.Recipe{Name: fmt.Sprintf("Import %d", n)}
	for i := range lines {
		// Few enough names that recipes share them, more as the run goes on.
		line := common.Ingredient{
			Name:     fmt.Sprintf(pick("Novelty %d", "novelty %d", "Crème %d"), random.IntN(12+4*n)),
			Quantity: "1",
			Unit:     pick("", "gram", "teaspoon", "sprig"),
		}
		if i > 0 && random.IntN(3) == 0 {
			line.Name = recipe.Ingredients[random.IntN(i)].Name
		}
		if random.IntN(3) > 0 {
			line.BaseUnit = pick("gram", "millilitre", "sprig", "smidgen")
		}
		if random.IntN(3) > 0 {
			display := pick("", "tin", "sprig", "smidgen")
			line.DisplayUnit = &display
		}
		line.PantryStaple = random.IntN(4) == 0
		if random.IntN(3) > 0 {
			line.UnitSizes = map[string]float64{}
			for range 1 + random.IntN(4) {
				line.UnitSizes[pick("", "tin", "clove", "millilitre", "smidgen")] =
					[]float64{5, 0.53, 1.0 / 3, 150, 0, -1, 1e12}[random.IntN(7)]
			}
		}
		if random.IntN(3) > 0 {
			line.Macros = &common.Macros{Calories: []float64{120, 0, 884, 4000, -5}[random.IntN(5)], Protein: float64(random.IntN(30))}
		}
		recipe.Ingredients = append(recipe.Ingredients, line)
	}
	return recipe
}

// classifyOneValueAtATime is the reference: the rules with nothing done to make
// them fast. A failed statement is ignored, because a bad proposal costs only
// itself.
func classifyOneValueAtATime(ctx context.Context, recipe common.Recipe, db execer) {
	for _, i := range recipe.Ingredients {
		if i.BaseUnit != "" {
			db.ExecContext(ctx, `
				UPDATE ingredient SET base_unit_id = (SELECT id FROM unit WHERE name = ?)
				WHERE name = ? AND base_unit_id IS NULL AND NOT curated`, i.BaseUnit, i.Name)
		}
		if i.DisplayUnit != nil {
			db.ExecContext(ctx, `
				UPDATE ingredient SET display_unit_id = (SELECT id FROM unit WHERE name = ?)
				WHERE name = ? AND display_unit_id IS NULL AND NOT curated`, *i.DisplayUnit, i.Name)
		}
		if i.PantryStaple {
			db.ExecContext(ctx, `UPDATE ingredient SET pantry_staple = TRUE WHERE name = ? AND NOT curated`, i.Name)
		}
		for unit, size := range i.UnitSizes {
			if size > 0 {
				db.ExecContext(ctx, `
					INSERT INTO ingredient_unit_size (ingredient_id, unit_id, size)
					SELECT i.id, u.id, ? FROM ingredient i, unit u
					WHERE i.name = ? AND u.name = ? AND NOT i.curated
					ON DUPLICATE KEY UPDATE ingredient_unit_size.ingredient_id = ingredient_unit_size.ingredient_id`,
					size, i.Name, unit)
			}
		}
	}
	// Last, because an Ingredient's Base Unit can come from a later line.
	for _, i := range recipe.Ingredients {
		if i.Macros == nil || i.Macros.Calories < 0 || i.Macros.Calories > 950 {
			continue
		}
		base := i.BaseUnit
		if base == "" {
			base = "gram"
		}
		db.ExecContext(ctx, `
			INSERT INTO ingredient_macros (ingredient_id, calories, protein, carbs, fat)
			SELECT i.id, ?, ?, 0, 0 FROM ingredient i LEFT JOIN unit u ON u.id = i.base_unit_id
			WHERE i.name = ? AND COALESCE(u.name, 'gram') = ?
			ON DUPLICATE KEY UPDATE ingredient_macros.ingredient_id = ingredient_macros.ingredient_id`,
			i.Macros.Calories, i.Macros.Protein, i.Name, base)
	}
}

// catalogRows is every Ingredient, Unit Size and set of Macros, with all their columns but
// the times.
func catalogRows(t *testing.T, db interface {
	Query(string, ...any) (*sql.Rows, error)
}) []string {
	t.Helper()
	var all []string
	for _, table := range []string{"ingredient", "ingredient_unit_size", "ingredient_macros"} {
		rows, err := db.Query("SELECT * FROM " + table)
		if err != nil {
			t.Fatal(err)
		}
		columns, err := rows.Columns()
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			values := make([]sql.NullString, len(columns))
			into := make([]any, len(columns))
			for i := range values {
				into[i] = &values[i]
			}
			if err := rows.Scan(into...); err != nil {
				t.Fatal(err)
			}
			row := table
			for i, column := range columns {
				// When the two attempts ran, not what they decided.
				if column == "created_at" || column == "updated_at" {
					continue
				}
				value := "NULL"
				if values[i].Valid {
					value = fmt.Sprintf("%q", values[i].String)
				}
				row += " " + column + "=" + value
			}
			all = append(all, row)
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		rows.Close()
	}
	slices.Sort(all)
	return all
}
