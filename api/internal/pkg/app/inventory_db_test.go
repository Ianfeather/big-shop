//go:build dbtest

package app

import (
	"fmt"
	"net/http"
	"testing"

	"recipes/internal/pkg/common"
)

func TestInventoryRoutes(t *testing.T) {
	api := newTestAPI(t)
	type inventory = []common.InventoryItem

	if got := mustRequest[inventory](t, api, http.MethodGet, "/inventory", nil); got == nil || len(got) != 0 {
		t.Fatalf("a new inventory = %#v, want an empty list", got)
	}

	peas := map[string]any{"name": "garden peas", "location": "freezer", "quantity": "1", "unit": "sack", "baseUnit": "gram"}
	added := mustRequest[inventory](t, api, http.MethodPost, "/inventory", []any{peas})
	if len(added) != 1 || added[0].Name != "garden peas" || added[0].Unit != "sack" {
		t.Fatalf("after adding = %+v", added)
	}
	// "sack" and "garden peas" are new to the catalogs.
	if len(api.purges.tags) != 2 {
		t.Errorf("purged %v, want both catalogs", api.purges.tags)
	}

	item := fmt.Sprintf("/inventory/%d", added[0].ID)
	change := map[string]any{"location": "fridge", "quantity": "", "unit": ""}
	changed := mustRequest[inventory](t, api, http.MethodPut, item, change)
	if changed[0].Location != "fridge" || changed[0].Quantity != "" {
		t.Errorf("after changing = %+v", changed)
	}

	peas["location"] = "garage"
	wantStatus(t, api.request(t, http.MethodPost, "/inventory", []any{peas}), http.StatusUnprocessableEntity)
	peas["location"], peas["quantity"] = "fridge", "loads"
	wantStatus(t, api.request(t, http.MethodPost, "/inventory", []any{peas}), http.StatusBadRequest)
	wantStatus(t, api.request(t, http.MethodPut, "/inventory/999999", change), http.StatusNotFound)

	if left := mustRequest[inventory](t, api, http.MethodDelete, item, nil); len(left) != 0 {
		t.Errorf("after removing = %+v", left)
	}
}
