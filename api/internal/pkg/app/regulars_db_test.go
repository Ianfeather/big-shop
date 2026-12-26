//go:build dbtest

package app

import (
	"fmt"
	"net/http"
	"testing"

	"recipes/internal/pkg/common"
)

func TestRegularItemRoutes(t *testing.T) {
	api := newTestAPI(t)
	type regulars = []common.RegularItem

	if got := mustRequest[regulars](t, api, http.MethodGet, "/regulars", nil); got == nil || len(got) != 0 {
		t.Fatalf("new regulars = %#v, want an empty list", got)
	}
	wantStatus(t, api.request(t, http.MethodPost, "/regulars", map[string]any{"name": "  "}), http.StatusBadRequest)

	added := mustRequest[regulars](t, api, http.MethodPost, "/regulars", map[string]any{"name": " Cereal "})
	if len(added) != 1 || added[0].Name != "Cereal" {
		t.Fatalf("after adding = %+v", added)
	}

	wantStatus(t, api.request(t, http.MethodPost, "/shopping-list/regulars", nil), http.StatusOK)
	if list := mustRequest[common.ShoppingList](t, api, http.MethodGet, "/shopping-list", nil); list.Extras["Cereal"] == nil {
		t.Errorf("extras = %v, want Cereal", list.Extras)
	}

	if left := mustRequest[regulars](t, api, http.MethodDelete, fmt.Sprintf("/regulars/%d", added[0].ID), nil); len(left) != 0 {
		t.Errorf("after removing = %+v", left)
	}
}
