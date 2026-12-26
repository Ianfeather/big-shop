package app

import (
	"context"
	"errors"
	"net/http"
	"recipes/internal/pkg/common"
	"recipes/internal/pkg/service"

	"github.com/danielgtaylor/huma/v2"
)

// InventoryOutput is everything the Account has at home. Every route here answers
// with it, so a page never has to work out what a change did.
type InventoryOutput struct {
	Body []common.InventoryItem
}

// AddInventoryInput is what to add, typed in or read from a photo.
type AddInventoryInput struct {
	Body []common.InventoryItem `minItems:"1" maxItems:"200"`
}

// UpdateInventoryInput is an item's new amount and place.
type UpdateInventoryInput struct {
	ID   int `path:"id"`
	Body struct {
		Location string `json:"location" enum:"cupboard,fridge,freezer"`
		Quantity string `json:"quantity"`
		Unit     string `json:"unit"`
	}
}

// InventoryItemInput names one item.
type InventoryItemInput struct {
	ID int `path:"id"`
}

func (a *App) getInventory(ctx context.Context, _ *struct{}) (*InventoryOutput, error) {
	items, err := service.GetInventory(ctx, callerFrom(ctx), a.db)
	if err != nil {
		return nil, fail(ctx, huma.Error500InternalServerError("Cannot read the inventory"), err)
	}
	return &InventoryOutput{Body: items}, nil
}

func (a *App) addInventoryItems(ctx context.Context, input *AddInventoryInput) (*InventoryOutput, error) {
	if err := service.AddInventoryItems(ctx, callerFrom(ctx), input.Body, a.db); err != nil {
		if errors.Is(err, service.ErrInvalidInventoryItem) {
			return nil, huma.Error400BadRequest("Every item needs a name, and an amount that is a number or left out")
		}
		return nil, fail(ctx, huma.Error500InternalServerError("Cannot add to the inventory"), err)
	}
	// It can create Ingredients and Units, as saving a Recipe can.
	a.purgeCatalogCaches()
	return a.getInventory(ctx, nil)
}

func (a *App) updateInventoryItem(ctx context.Context, input *UpdateInventoryInput) (*InventoryOutput, error) {
	item := common.InventoryItem{
		ID:         input.ID,
		Location:   input.Body.Location,
		Ingredient: common.Ingredient{Quantity: input.Body.Quantity, Unit: input.Body.Unit},
	}
	if err := service.UpdateInventoryItem(ctx, callerFrom(ctx), item, a.db); err != nil {
		switch {
		case errors.Is(err, service.ErrInvalidInventoryItem):
			return nil, huma.Error400BadRequest("The amount must be a number with a known unit, or left out")
		case errors.Is(err, service.ErrInventoryItemNotFound):
			return nil, huma.Error404NotFound("No such inventory item")
		case errors.Is(err, service.ErrInventoryItemExists):
			return nil, huma.Error409Conflict("That ingredient is already kept there")
		}
		return nil, fail(ctx, huma.Error500InternalServerError("Cannot change the inventory item"), err)
	}
	return a.getInventory(ctx, nil)
}

func (a *App) removeInventoryItem(ctx context.Context, input *InventoryItemInput) (*InventoryOutput, error) {
	if err := service.RemoveInventoryItem(ctx, callerFrom(ctx), input.ID, a.db); err != nil {
		return nil, fail(ctx, huma.Error500InternalServerError("Cannot remove the inventory item"), err)
	}
	return a.getInventory(ctx, nil)
}

func (a *App) registerInventoryRoutes(api huma.API) {
	register(api, huma.Operation{
		OperationID: "get-inventory",
		Method:      http.MethodGet,
		Path:        "/inventory",
		Summary:     "List what the account has at home",
		Tags:        []string{"Inventory"},
	}, a.getInventory)

	register(api, huma.Operation{
		OperationID: "add-inventory-items",
		Method:      http.MethodPost,
		Path:        "/inventory",
		Summary:     "Add to what the account has at home",
		Description: "An Ingredient already in that place takes the new amount, or keeps its own if none is given.",
		Tags:        []string{"Inventory"},
	}, a.addInventoryItems)

	register(api, huma.Operation{
		OperationID: "update-inventory-item",
		Method:      http.MethodPut,
		Path:        "/inventory/{id}",
		Summary:     "Change an item's amount or where it is kept",
		Tags:        []string{"Inventory"},
	}, a.updateInventoryItem)

	register(api, huma.Operation{
		OperationID: "remove-inventory-item",
		Method:      http.MethodDelete,
		Path:        "/inventory/{id}",
		Summary:     "Remove an item from what the account has at home",
		Tags:        []string{"Inventory"},
	}, a.removeInventoryItem)
}
