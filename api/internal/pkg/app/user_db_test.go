//go:build dbtest

package app

import (
	"net/http"
	"slices"
	"sort"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
	"recipes/internal/pkg/service"
)

func recipeNames(t *testing.T, api *testAPI) []string {
	t.Helper()
	names := []string{}
	for _, recipe := range mustRequest[[]service.Recipe](t, api, http.MethodGet, "/recipes", nil) {
		if !recipe.Sample {
			t.Errorf("%q is not marked as a sample", recipe.Name)
		}
		names = append(names, recipe.Name)
	}
	sort.Strings(names)
	return names
}

func TestFirstSignInSeedsTheStarterRecipesOnce(t *testing.T) {
	api := newTestAPI(t)
	api.signIn(t, "google-oauth2|new", "new@example.com")
	want := []string{"Chicken Fricassee", "Creamy Sausage Pasta", "Thai Green Curry"}

	for _, login := range []string{"first", "second"} {
		user := mustRequest[common.User](t, api, http.MethodPost, "/user", map[string]string{"name": "New"})
		if user.AccountID == nil || user.Email != "new@example.com" {
			t.Fatalf("%s login: user = %+v", login, user)
		}
		if got := recipeNames(t, api); !slices.Equal(got, want) {
			t.Errorf("%s login: recipes = %v, want %v", login, got, want)
		}
	}
}

// The Account minted at sign-in is one an invited person is about to leave.
func TestAnInvitedPersonIsNotSeeded(t *testing.T) {
	api := newTestAPI(t)
	mustRequest[struct{}](t, api, http.MethodPost, "/invite", map[string]string{"email": "new@example.com"})

	api.signIn(t, "google-oauth2|new", "new@example.com")
	mustRequest[common.User](t, api, http.MethodPost, "/user", map[string]string{"name": "New"})

	if got := recipeNames(t, api); len(got) != 0 {
		t.Errorf("recipes = %v, want none", got)
	}
}

func TestAcceptingAnInviteMovesThePersonToTheAccount(t *testing.T) {
	api := newTestAPI(t)
	invitee := dbtest.AddPerson(t, api.db, "invitee")
	stranger := dbtest.AddPerson(t, api.db, "stranger")
	mustRequest[struct{}](t, api, http.MethodPost, "/invite", map[string]string{"email": invitee.Email})
	token := map[string]string{
		"token": dbtest.Value[string](t, api.db, "SELECT token FROM invite"),
	}

	// Holding the token is not enough: it has to be addressed to the caller.
	api.signIn(t, stranger.UserID, stranger.Email)
	wantStatus(t, api.request(t, http.MethodPost, "/invite/accept", token), http.StatusBadRequest)
	wantStatus(t, api.request(t, http.MethodPost, "/invite/reject", token), http.StatusBadRequest)

	api.signIn(t, invitee.UserID, invitee.Email)
	mustRequest[struct{}](t, api, http.MethodPost, "/invite/accept", token)

	account := mustRequest[common.Account](t, api, http.MethodGet, "/account", nil)
	if account.ID != dbtest.SeedAccountID {
		t.Errorf("the invitee is in account %d, want %d", account.ID, dbtest.SeedAccountID)
	}
	if invites := mustRequest[[]common.Invite](t, api, http.MethodGet, "/invites", nil); len(invites) != 0 {
		t.Errorf("the invite is still outstanding: %v", invites)
	}
}

func TestDeletingAnAccountLocksThePersonOut(t *testing.T) {
	api := newTestAPI(t)
	person := dbtest.AddPerson(t, api.db, "leaver")
	api.signIn(t, person.UserID, person.Email)
	mustRequest[common.CreatedResponse](t, api, http.MethodPost, "/recipe", soup())

	out := mustRequest[struct{ AccountDeleted bool }](t, api, http.MethodDelete, "/account", nil)

	if !out.AccountDeleted {
		t.Error("the last member left and the account was reported as surviving")
	}
	if rec := api.request(t, http.MethodGet, "/recipes", nil); rec.Code < 400 {
		t.Errorf("GET /recipes still answers %d", rec.Code)
	}
}
