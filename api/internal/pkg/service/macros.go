package service

import (
	"math"
	"slices"

	"recipes/internal/pkg/common"
)

// RecipeMacros adds up a Recipe's Ingredient Lines and divides by how many it
// Serves. See CONTEXT.md's Macros and ADR-0012.
//
// A line it cannot weigh, or whose Ingredient has no figures, is named in Missing
// rather than guessed at: a total that is quietly too low looks the same as a
// right one. When most of the lines are missing there is no total worth showing,
// and the answer is nil.
//
// Pure: both catalogs are parameters.
func RecipeMacros(recipe common.Recipe, units UnitCatalog, ingredients IngredientCatalog) *common.RecipeMacros {
	if recipe.Serves <= 0 {
		return nil
	}
	var total common.Macros
	missing := []string{}
	missed := 0
	for _, line := range recipe.Ingredients {
		info := ingredients.Get(line.Name)
		// "Salt, to taste" has no amount to weigh and needs none.
		if info.Macros != nil && *info.Macros == (common.Macros{}) {
			continue
		}
		amount, ok := amountInBaseUnits(common.Amount{Quantity: line.Quantity, Unit: line.Unit}, units, info)
		if info.Macros == nil || !ok {
			missed++
			if !slices.Contains(missing, line.Name) {
				missing = append(missing, line.Name)
			}
			continue
		}
		hundreds := amount / 100
		total.Calories += info.Macros.Calories * hundreds
		total.Protein += info.Macros.Protein * hundreds
		total.Carbs += info.Macros.Carbs * hundreds
		total.Fat += info.Macros.Fat * hundreds
	}
	if len(recipe.Ingredients) == 0 || missed*2 > len(recipe.Ingredients) {
		return nil
	}

	each := func(v float64) int { return int(math.Round(v / float64(recipe.Serves))) }
	return &common.RecipeMacros{
		Calories: each(total.Calories),
		Protein:  each(total.Protein),
		Carbs:    each(total.Carbs),
		Fat:      each(total.Fat),
		Missing:  missing,
	}
}

// plausible reports whether proposed figures could be a food's. Nothing is more
// than pure fat, and the grams in 100 ml only pass 100 for something as dense as
// syrup. The common mistake it catches is a figure for a whole packet.
func plausible(m common.Macros) bool {
	for _, grams := range []float64{m.Protein, m.Carbs, m.Fat} {
		if grams < 0 || grams > 150 {
			return false
		}
	}
	return m.Calories >= 0 && m.Calories <= 950 && m.Protein+m.Carbs+m.Fat <= 150
}
