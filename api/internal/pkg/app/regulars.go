package app

import (
	"context"
	"net/http"
	"recipes/internal/pkg/common"
	"recipes/internal/pkg/service"
	"strings"

	"github.com/danielgtaylor/huma/v2"
)

// RegularItemsOutput is every Regular Item the Account has. Adding and removing
// answer with it too, so the page never has to work out what a change did.
type RegularItemsOutput struct {
	Body []common.RegularItem
}

// AddRegularItemInput names the item to save.
type AddRegularItemInput struct {
	Body struct {
		Name string `json:"name" minLength:"1" maxLength:"255"`
	}
}

// RemoveRegularItemInput names one item by ID, not by name, because telemetry
// records URLs.
type RemoveRegularItemInput struct {
	ID int `path:"id"`
}

func (a *App) getRegularItems(ctx context.Context, _ *struct{}) (*RegularItemsOutput, error) {
	items, err := service.GetRegularItems(ctx, callerFrom(ctx), a.db)
	if err != nil {
		return nil, fail(ctx, huma.Error500InternalServerError("Cannot read the regular items"), err)
	}
	return &RegularItemsOutput{Body: items}, nil
}

func (a *App) addRegularItem(ctx context.Context, input *AddRegularItemInput) (*RegularItemsOutput, error) {
	name := strings.TrimSpace(input.Body.Name)
	if name == "" {
		return nil, huma.Error400BadRequest("Missing item name")
	}
	if err := service.AddRegularItem(ctx, callerFrom(ctx), name, a.db); err != nil {
		return nil, fail(ctx, huma.Error500InternalServerError("Cannot add the regular item"), err)
	}
	return a.getRegularItems(ctx, nil)
}

func (a *App) removeRegularItem(ctx context.Context, input *RemoveRegularItemInput) (*RegularItemsOutput, error) {
	if err := service.RemoveRegularItem(ctx, callerFrom(ctx), input.ID, a.db); err != nil {
		return nil, fail(ctx, huma.Error500InternalServerError("Cannot remove the regular item"), err)
	}
	return a.getRegularItems(ctx, nil)
}

func (a *App) addRegularItemsToList(ctx context.Context, _ *struct{}) (*StatusOutput, error) {
	if err := service.AddRegularItemsToList(ctx, callerFrom(ctx), a.db); err != nil {
		return nil, fail(ctx, huma.Error500InternalServerError("Cannot add the regular items to the list"), err)
	}
	return &StatusOutput{Body: common.SimpleResponse{Status: "ok"}}, nil
}

func (a *App) registerRegularItemRoutes(api huma.API) {
	register(api, huma.Operation{
		OperationID: "get-regular-items",
		Method:      http.MethodGet,
		Path:        "/regulars",
		Summary:     "List the non-recipe items the account buys regularly",
		Tags:        []string{"Regular Items"},
	}, a.getRegularItems)

	register(api, huma.Operation{
		OperationID: "add-regular-item",
		Method:      http.MethodPost,
		Path:        "/regulars",
		Summary:     "Save an item the account buys regularly",
		Description: "Does not put it on the shopping list. Saving one that is already there, in any case, changes nothing.",
		Tags:        []string{"Regular Items"},
	}, a.addRegularItem)

	register(api, huma.Operation{
		OperationID: "remove-regular-item",
		Method:      http.MethodDelete,
		Path:        "/regulars/{id}",
		Summary:     "Forget an item the account buys regularly",
		Description: "Leaves it on the shopping list if it is there now.",
		Tags:        []string{"Regular Items"},
	}, a.removeRegularItem)

	register(api, huma.Operation{
		OperationID: "add-regular-items-to-list",
		Method:      http.MethodPost,
		Path:        "/shopping-list/regulars",
		Summary:     "Put every regular item on the shopping list",
		Description: "Adds each as an extra item, skipping those already on the list.",
		Tags:        []string{"Shopping List"},
	}, a.addRegularItemsToList)
}
