package service

import (
	"reflect"
	"testing"

	"recipes/internal/pkg/common"
)

func TestRecipeMacros(t *testing.T) {
	units := UnitCatalog{
		"":           {Kind: KindRelative},
		"gram":       {Kind: KindWeight, Factor: 1},
		"kilogram":   {Kind: KindWeight, Factor: 1000},
		"millilitre": {Kind: KindVolume, Factor: 1},
		"tablespoon": {Kind: KindVolume, Factor: 15},
	}
	ingredients := IngredientCatalog{
		"pasta":     {BaseUnit: "gram", Macros: &common.Macros{Calories: 370, Protein: 13, Carbs: 71, Fat: 1.5}},
		"egg":       {BaseUnit: "gram", UnitSizes: map[string]float64{"": 50}, Macros: &common.Macros{Calories: 143, Protein: 12.6, Carbs: 0.7, Fat: 9.5}},
		"olive oil": {BaseUnit: "millilitre", Macros: &common.Macros{Calories: 813, Fat: 92}},
		"honey":     {BaseUnit: "gram", UnitSizes: map[string]float64{"millilitre": 1.4}, Macros: &common.Macros{Calories: 304, Carbs: 82}},
		"salt":      {BaseUnit: "gram", Macros: &common.Macros{}},
	}
	line := func(name, quantity, unit string) common.Ingredient {
		return common.Ingredient{Name: name, Quantity: quantity, Unit: unit}
	}

	tests := []struct {
		name   string
		serves int
		lines  []common.Ingredient
		want   *common.RecipeMacros
	}{
		{"weighed, counted and spooned lines, for one person", 2,
			[]common.Ingredient{line("pasta", "0.2", "kilogram"), line("egg", "2", ""), line("olive oil", "2", "tablespoon"), line("honey", "1", "tablespoon")},
			// 740+143+243.9+63.84, 26+12.6, 142+0.7+17.22, 3+9.5+27.6; halved.
			&common.RecipeMacros{Calories: 595, Protein: 19, Carbs: 80, Fat: 20, Missing: []string{}}},
		{"salt needs no amount", 1,
			[]common.Ingredient{line("pasta", "100", "gram"), line("salt", "", "")},
			&common.RecipeMacros{Calories: 370, Protein: 13, Carbs: 71, Fat: 2, Missing: []string{}}},
		{"what cannot be counted is named, once", 1,
			[]common.Ingredient{line("pasta", "50", "gram"), line("pasta", "50", "gram"), line("egg", "a few", ""), line("egg", "1", "tray"), line("salt", "1", "gram")},
			&common.RecipeMacros{Calories: 370, Protein: 13, Carbs: 71, Fat: 2, Missing: []string{"egg"}}},
		{"nothing when most of it cannot be", 1,
			[]common.Ingredient{line("olive oil", "1", "tablespoon"), line("lamb", "500", "gram"), line("rice", "200", "gram")},
			nil},
		{"nothing for a recipe with no ingredients", 2, nil, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := RecipeMacros(common.Recipe{Serves: tt.serves, Ingredients: tt.lines}, units, ingredients)
			if !reflect.DeepEqual(got, tt.want) {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}
