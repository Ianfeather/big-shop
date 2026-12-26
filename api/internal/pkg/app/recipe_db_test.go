//go:build dbtest

package app

import (
	"fmt"
	"net/http"
	"slices"
	"sort"
	"strings"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

func soup() common.Recipe {
	return common.Recipe{
		Name:   "Nduja Soup",
		Method: "Simmer.",
		Ingredients: []common.Ingredient{
			{Name: "Nduja", Unit: "bunch", Quantity: "1"},
			{Name: "Onion", Unit: "whole", Quantity: "2"},
		},
		Tags: []string{"Batch Cook"},
	}
}

func seededRecipeID(t *testing.T, api *testAPI, slug string) int {
	t.Helper()
	return dbtest.Value[int](t, api.db, "SELECT id FROM recipe WHERE slug = ?", slug)
}

// The call sites TestRecipeWritesPurgeBothOpenCatalogs cannot reach: a purge
// that stops being called changes no response, so nothing else notices.
func TestRecipeHandlersPurgeTheOpenCatalogs(t *testing.T) {
	both := []string{IngredientsCacheTag, UnitsCacheTag}
	sort.Strings(both)

	for _, tc := range []struct {
		name string
		do   func(*testing.T, *testAPI) int
		code int
		want []string
	}{
		{
			name: "adding a recipe",
			do: func(t *testing.T, api *testAPI) int {
				return api.request(t, http.MethodPost, "/recipe", soup()).Code
			},
			code: http.StatusCreated,
			want: both,
		},
		{
			name: "editing a recipe",
			do: func(t *testing.T, api *testAPI) int {
				recipe := soup()
				recipe.ID = seededRecipeID(t, api, "veggie-chilli")
				return api.request(t, http.MethodPut, "/recipe", recipe).Code
			},
			code: http.StatusOK,
			want: both,
		},
		{
			name: "copying a featured recipe",
			do: func(t *testing.T, api *testAPI) int {
				return api.request(t, http.MethodPost, "/recipe/featured/thai-green-curry", nil).Code
			},
			code: http.StatusCreated,
			want: both,
		},
		{
			// Coins no Unit or Ingredient, so a purge would only spend Netlify's
			// rate limit.
			name: "deleting a recipe",
			do: func(t *testing.T, api *testAPI) int {
				id := seededRecipeID(t, api, "veggie-chilli")
				return api.request(t, http.MethodDelete, "/recipe", map[string]int{"id": id}).Code
			},
			code: http.StatusOK,
		},
		{
			name: "a save that fails",
			do: func(t *testing.T, api *testAPI) int {
				recipe := soup()
				recipe.Tags = []string{"No Such Tag"}
				return api.request(t, http.MethodPost, "/recipe", recipe).Code
			},
			code: http.StatusInternalServerError,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			api := newTestAPI(t)

			if code := tc.do(t, api); code != tc.code {
				t.Fatalf("status = %d, want %d", code, tc.code)
			}

			sort.Strings(api.purges.tags)
			if !slices.Equal(api.purges.tags, tc.want) {
				t.Errorf("purged %v, want %v", api.purges.tags, tc.want)
			}
		})
	}
}

// The third cache a save has to clear is the API's own, and it is the one that
// decides how a Shopping List combines.
func TestARecipeSaveReachesTheNextShoppingList(t *testing.T) {
	api := newTestAPI(t)
	// Loads the in-process catalogs, before Nduja is in them.
	mustRequest[common.ShoppingList](t, api, http.MethodGet, "/shopping-list", nil)

	recipe := soup()
	recipe.Ingredients[0].PantryStaple = true
	created := mustRequest[common.CreatedResponse](t, api, http.MethodPost, "/recipe", recipe)
	list := mustRequest[common.ShoppingList](t, api, http.MethodPost, "/shopping-list", []string{fmt.Sprint(created.ID)})

	nduja := list.Ingredients["Nduja"]
	if nduja == nil {
		t.Fatalf("Nduja is not on the list: %v", list.Ingredients)
	}
	if !nduja.PantryStaple {
		t.Error("the list was built from a catalog older than the recipe")
	}
}

func TestGetRecipe(t *testing.T) {
	api := newTestAPI(t)
	created := mustRequest[common.CreatedResponse](t, api, http.MethodPost, "/recipe", soup())

	for _, ref := range []string{fmt.Sprint(created.ID), "nduja-soup"} {
		t.Run("found by "+ref, func(t *testing.T) {
			got := mustRequest[common.Recipe](t, api, http.MethodGet, "/recipe/"+ref, nil)
			if got.ID != created.ID || got.Name != "Nduja Soup" || got.Method != "Simmer." {
				t.Errorf("got %+v", got)
			}
			if len(got.Ingredients) != 2 || !slices.Equal(got.Tags, []string{"Batch Cook"}) {
				t.Errorf("ingredients = %+v, tags = %v", got.Ingredients, got.Tags)
			}
		})
	}

	for _, ref := range []string{"999999", "no-such-recipe"} {
		t.Run("404 for "+ref, func(t *testing.T) {
			wantStatus(t, api.request(t, http.MethodGet, "/recipe/"+ref, nil), http.StatusNotFound)
		})
	}
}

// Another Account's Recipe is, to this caller, not there.
func TestRecipesAreOutOfReachOfOtherAccounts(t *testing.T) {
	api := newTestAPI(t)
	id := seededRecipeID(t, api, "veggie-chilli")
	stranger := dbtest.AddPerson(t, api.db, "stranger")
	api.signIn(t, stranger.UserID, stranger.Email)

	wantStatus(t, api.request(t, http.MethodGet, fmt.Sprintf("/recipe/%d", id), nil), http.StatusNotFound)
	wantStatus(t, api.request(t, http.MethodGet, "/recipe/veggie-chilli", nil), http.StatusNotFound)
	wantStatus(t, api.request(t, http.MethodDelete, "/recipe", map[string]int{"id": id}), http.StatusNotFound)

	edit := soup()
	edit.ID = id
	wantStatus(t, api.request(t, http.MethodPut, "/recipe", edit), http.StatusNotFound)
	wantStatus(t, api.request(t, http.MethodPost, "/shopping-list", []string{fmt.Sprint(id)}), http.StatusNotFound)

	if got := dbtest.Value[string](t, api.db, "SELECT name FROM recipe WHERE id = ?", id); got != "Veggie Chilli" {
		t.Errorf("the recipe is now called %q", got)
	}
}

func TestAMissingRecipeIsNotAServerError(t *testing.T) {
	api := newTestAPI(t)
	chilli := fmt.Sprint(seededRecipeID(t, api, "veggie-chilli"))
	mustRequest[common.ShoppingList](t, api, http.MethodPost, "/shopping-list", []string{chilli})
	edit := soup()
	edit.ID = 999999

	wantStatus(t, api.request(t, http.MethodPut, "/recipe", edit), http.StatusNotFound)
	wantStatus(t, api.request(t, http.MethodPost, "/shopping-list", []string{chilli, "999999"}), http.StatusNotFound)

	list := mustRequest[common.ShoppingList](t, api, http.MethodGet, "/shopping-list", nil)
	if !slices.Equal(list.Recipes, []string{chilli}) {
		t.Errorf("the refused request left %v on the list, want %v", list.Recipes, []string{chilli})
	}
}

// Publishing is refused for anybody whose user.is_admin is not set, and the
// refusal writes nothing (ADR-0011).
func TestOnlyAnAdminCanFeatureARecipe(t *testing.T) {
	api := newTestAPI(t)
	featured := true
	recipe := soup()
	recipe.Featured = &featured

	member := dbtest.AddPerson(t, api.db, "member")
	api.signIn(t, member.UserID, member.Email)
	wantStatus(t, api.request(t, http.MethodPost, "/recipe", recipe), http.StatusForbidden)
	if n := dbtest.Value[int](t, api.db, "SELECT COUNT(*) FROM recipe WHERE slug = 'nduja-soup'"); n != 0 {
		t.Errorf("a refused recipe was saved %d times", n)
	}

	api.signIn(t, dbtest.SeedUserID, "dev@localhost")
	wantStatus(t, api.request(t, http.MethodPost, "/recipe", recipe), http.StatusCreated)
}

// fail() records the cause on the span so that it does not go to the client.
func TestAServerErrorDoesNotDescribeTheDatabase(t *testing.T) {
	api := newTestAPI(t)
	recipe := soup()
	recipe.Tags = []string{"No Such Tag"}

	rec := api.request(t, http.MethodPost, "/recipe", recipe)

	wantStatus(t, rec, http.StatusInternalServerError)
	for _, leak := range []string{"foreign key", "recipe_tag", "1216", "1452"} {
		if strings.Contains(rec.Body.String(), leak) {
			t.Errorf("the response says %q: %s", leak, rec.Body)
		}
	}
}
