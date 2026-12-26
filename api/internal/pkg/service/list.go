package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"recipes/internal/pkg/common"
	"recipes/internal/pkg/telemetry"
	"sort"
	"strconv"
	"strings"

	"database/sql"

	"golang.org/x/sync/errgroup"
)

// ErrInvalidRecipeID is returned by GenerateShoppingList when a recipe id can't be
// parsed - a client error, distinct from the server errors everything else in this
// function can return.
var ErrInvalidRecipeID = errors.New("invalid recipe id")

// kindBaseUnit names the Unit each Absolute kind accumulates in, and scaleUpTo
// the larger Unit to switch to once there's at least one of it - 1100 grams
// reads as 1.1 kilogram. Deliberately only the thousand-fold step the Shopping
// List has always done: teaspoon and tablespoon are Absolute Units of the same
// kind, but nobody wants "50 g flour" rendered as tablespoons.
//
// Every base unit here has factor 1, which is what lets one number serve as
// both the scale-up threshold and the divisor.
var (
	kindBaseUnit = map[UnitKind]string{
		KindWeight: "gram",
		KindVolume: "millilitre",
	}
	scaleUpTo = map[string]string{
		"gram":       "kilogram",
		"millilitre": "litre",
	}
)

// baseTotal accumulates Amounts that could be reduced to a common Unit, while
// remembering whether they all came from a single Unit.
//
// That last part is why this isn't a bare float64. Converting is only worth
// doing when Units actually differ: "2 tablespoon + 2 teaspoon" has to pick a
// common unit and millilitres is the honest choice, but a lone "1 teaspoon
// cumin" was never ambiguous and should stay a teaspoon - and "3 onion" should
// stay a count rather than becoming 450 grams.
type baseTotal struct {
	total    float64
	soleUnit string
	seenAny  bool
	mixed    bool
}

func (b *baseTotal) add(unitName string, inBaseUnits float64) {
	b.total += inBaseUnits
	if !b.seenAny {
		b.soleUnit = unitName
		b.seenAny = true
	} else if b.soleUnit != unitName {
		b.mixed = true
	}
}

// sole reports the one Unit every contributing Amount used, if there was one.
// Returned as a second value rather than signalled by an empty string, because
// "" is itself a real Unit name - the bare-count sentinel ("2 eggs").
func (b *baseTotal) sole() (string, bool) {
	return b.soleUnit, b.seenAny && !b.mixed
}

// ingredientTotals accumulates one Ingredient's Amounts while combining.
type ingredientTotals struct {
	// baseKind is the dimension this Ingredient's Unit Sizes are expressed in -
	// weight for things bought by weight, volume for things bought by volume.
	// It's where a Relative Unit lands once a Unit Size makes it convertible.
	baseKind UnitKind
	// One total per Absolute kind. Amounts of a kind that isn't baseKind still
	// combine among themselves, which is what stops an uncurated Ingredient
	// losing the free conversions Phase 1 already gave it: teaspoons and
	// tablespoons combine whether or not anyone has said what a "packet" of the
	// thing weighs.
	byKind map[UnitKind]*baseTotal
	// Amounts whose Unit has no Unit Size for this Ingredient, so there's
	// nothing honest to convert them into. Summed per Unit name - two tins
	// combine with each other, but never with a pinch.
	unconvertible map[string]float64
	verbatim      []common.Amount // quantities that couldn't be parsed, kept as-is
	// Department is the first non-empty one seen (an Ingredient Line can arrive
	// without one). RecipeID is the first contributing Recipe - pre-existing
	// behaviour, and a latent defect noted in the spec, not changed here.
	department string
	recipeID   int
}

func (t *ingredientTotals) bucket(kind UnitKind) *baseTotal {
	b, ok := t.byKind[kind]
	if !ok {
		b = &baseTotal{}
		t.byKind[kind] = b
	}
	return b
}

// CombineIngredients merges the Ingredient Lines of every given Recipe into one
// Ingredient Item per Ingredient, converting between Units wherever it honestly
// can.
//
// Amounts combine when their Units share a dimension - grams with kilograms,
// teaspoons with tablespoons - which needs no knowledge of the Ingredient at
// all. On top of that, a Unit Size saying how big one of a Unit is for this
// particular Ingredient ("one tin of coconut milk is 400ml", "one onion is
// 150g") lets that Unit cross into the Ingredient's own dimension. Anything
// left stays a separate Amount on the same Item - one line, one checkbox,
// several Amounts - because inventing a conversion is worse than admitting
// there isn't one. See CONTEXT.md and docs/adr/0004, 0005.
//
// Pure by design: both catalogs are parameters, never queries, so this stays
// directly testable without a database (see the seam spec - a Go fake can't
// stand in for *sql.DB).
//
// Keyed by Ingredient name. `ingredient` has UNIQUE (name) (migration 002) and
// every name here was read back from that table, so name and id are bijective
// in this data; the original bug was that Unit wasn't part of the key at all.
func CombineIngredients(recipes []common.Recipe, units UnitCatalog, ingredients IngredientCatalog) map[string]*common.ListIngredient {
	totals := make(map[string]*ingredientTotals)

	for _, recipe := range recipes {
		scale := peopleScale(recipe)
		for _, line := range recipe.Ingredients {
			info := ingredients.Get(line.Name)

			t, seen := totals[line.Name]
			if !seen {
				t = &ingredientTotals{
					baseKind:      units.Get(info.BaseUnit).Kind,
					byKind:        make(map[UnitKind]*baseTotal, 2),
					unconvertible: make(map[string]float64),
					department:    line.Department,
					recipeID:      recipe.ID,
				}
				totals[line.Name] = t
			}
			if t.department == "" {
				t.department = line.Department
			}

			quantity, ok := ParseQuantity(line.Quantity)
			if !ok {
				// Unreadable, but the shopper still needs to know about it.
				t.verbatim = append(t.verbatim, common.Amount{
					Quantity: line.Quantity,
					Unit:     line.Unit,
				})
				continue
			}
			quantity *= scale

			unit := units.Get(line.Unit)
			size, sized := info.UnitSize(line.Unit, units)
			switch {
			case unit.IsAbsolute() && unit.Kind == t.baseKind:
				// Same dimension as the Ingredient's own: the Unit's factor is
				// enough, no per-ingredient knowledge needed.
				t.bucket(t.baseKind).add(line.Unit, quantity*unit.Factor)
			case sized:
				// A Unit Size carries it across into the Ingredient's dimension -
				// this is the density / pack size / average weight case, all one
				// mechanism.
				t.bucket(t.baseKind).add(line.Unit, quantity*size)
			case unit.IsAbsolute():
				if density, ok := info.UnitSize(kindBaseUnit[unit.Kind], units); ok {
					// A Unit Size on the *other* dimension's base unit is a
					// density ("one millilitre of flour is 0.53g"), and every
					// Unit of that dimension derives from it - so curating one
					// value covers teaspoon, tablespoon and millilitre at once
					// rather than needing a row each, which is both less work
					// and impossible to leave half-done.
					t.bucket(t.baseKind).add(line.Unit, quantity*unit.Factor*density)
					break
				}
				// Absolute but a different dimension, with no density to bridge
				// it. Still combines with its own kind, so tsp+tbsp merge even
				// when nothing has been curated for this Ingredient.
				t.bucket(unit.Kind).add(line.Unit, quantity*unit.Factor)
			default:
				t.unconvertible[line.Unit] += quantity
			}
		}
	}

	list := make(map[string]*common.ListIngredient, len(totals))
	for name, t := range totals {
		list[name] = &common.ListIngredient{
			Amounts:    t.amounts(units, ingredients.Get(name)),
			IsBought:   false,
			Department: t.department,
			RecipeID:   t.recipeID,
		}
	}
	return list
}

// peopleScale is what a Recipe's quantities are multiplied by: how many people it
// is being shopped for, over how many it Serves.
//
// Applied to each line as it is read, as a float. Scaling the Recipe's quantity
// strings first would round every line before the sum, and three thirds of a tin
// would come to a hair over one and be bought as two.
func peopleScale(recipe common.Recipe) float64 {
	if recipe.People <= 0 || recipe.Serves <= 0 {
		return 1
	}
	return float64(recipe.People) / float64(recipe.Serves)
}

// amounts renders one Ingredient's accumulated totals in a stable order: weight,
// then volume, then whatever couldn't be converted (alphabetically by Unit),
// then anything unparseable in the order it was read. Stable so an Item's
// Amounts don't reshuffle between regenerations, and so table tests aren't
// flaky. (Ordering *between* Items isn't this function's business - the Shopping
// List is a map, and the frontend sorts by Department.)
func (t *ingredientTotals) amounts(units UnitCatalog, info IngredientInfo) []common.Amount {
	amounts := make([]common.Amount, 0, len(t.byKind)+len(t.unconvertible)+len(t.verbatim))

	for _, kind := range []UnitKind{KindWeight, KindVolume} {
		if b, ok := t.byKind[kind]; ok && b.seenAny {
			amounts = append(amounts, t.kindAmount(kind, b, units, info))
		}
	}

	unconverted := make([]string, 0, len(t.unconvertible))
	for unit := range t.unconvertible {
		unconverted = append(unconverted, unit)
	}
	sort.Strings(unconverted)
	for _, unit := range unconverted {
		amounts = append(amounts, common.Amount{
			Quantity: formatQuantity(t.unconvertible[unit]),
			Unit:     unit,
		})
	}

	return append(amounts, t.verbatim...)
}

// kindAmount renders one kind's combined total as the single Amount a shopper
// reads.
//
// When every contributing Ingredient Line used the same Unit there was never
// any ambiguity, so that Unit is kept: "1 teaspoon cumin" stays a teaspoon
// rather than becoming "5 millilitre", and "3 onion" stays a count rather than
// becoming "450 gram". Only genuinely mixed Units fall back to the base Unit,
// which is the honest common denominator.
//
// Either way the thousand-fold scale-up still applies, so 1100 grams reads as
// 1.1 kilogram exactly as it always has.
func (t *ingredientTotals) kindAmount(kind UnitKind, b *baseTotal, units UnitCatalog, info IngredientInfo) common.Amount {
	base := kindBaseUnit[kind]

	large, canScaleUp := "", false
	if name, ok := scaleUpTo[base]; ok {
		if u := units.Get(name); u.IsAbsolute() && u.Factor > 0 && b.total >= u.Factor {
			large, canScaleUp = name, true
		}
	}

	if sole, only := b.sole(); only && !(sole == base && canScaleUp) {
		if divisor, ok := divisorFor(sole, kind, units, info); ok {
			return common.Amount{Quantity: formatQuantity(b.total / divisor), Unit: sole}
		}
	}

	if canScaleUp {
		return common.Amount{
			Quantity: formatQuantity(b.total / units.Get(large).Factor),
			Unit:     large,
		}
	}
	return common.Amount{Quantity: formatQuantity(b.total), Unit: base}
}

// divisorFor is how many base units one of the given Unit is - the number that
// converts an accumulated total back out for display.
//
// The density branch matters more than it looks: without it, sole-unit
// preservation silently fails for any Ingredient that has one. A lone
// "1 tablespoon chilli powder" would convert *into* grams to be summed and
// then find no way back, rendering "7.5 gram" for a line that was never
// ambiguous - the same regression the Phase 1 review caught, arriving by a
// different route.
func divisorFor(unit string, kind UnitKind, units UnitCatalog, info IngredientInfo) (float64, bool) {
	u := units.Get(unit)
	if u.IsAbsolute() && u.Kind == kind && u.Factor > 0 {
		return u.Factor, true
	}
	if size, ok := info.UnitSize(unit, units); ok {
		return size, true
	}
	// Crossed dimensions on the way in via a density, so it has to come back
	// out the same way.
	if u.IsAbsolute() && u.Factor > 0 {
		if density, ok := info.UnitSize(kindBaseUnit[u.Kind], units); ok {
			return u.Factor * density, true
		}
	}
	return 0, false
}

// ApplyDisplayUnits rewrites each Ingredient Item's Amounts into the
// Ingredient's Display Unit where it has one, keeping the amount it was added
// up in alongside: "2 tins" carries "800 gram".
//
// Applied when the Shopping List is read rather than when it's generated, so a
// corrected Unit Size or Display Unit improves a list that's already sitting in
// the database - the same read-time principle that keeps `part` verbatim.
// Pure: both catalogs are parameters.
func ApplyDisplayUnits(items map[string]*common.ListIngredient, units UnitCatalog, ingredients IngredientCatalog) {
	for name, item := range items {
		info := ingredients.Get(name)
		if !info.HasDisplayUnit {
			continue
		}
		display, ok := unitsPerBase(info.DisplayUnit, units, info)
		if !ok {
			continue
		}
		for i, amount := range item.Amounts {
			if amount.Unit == info.DisplayUnit {
				continue
			}
			base, ok := amountInBaseUnits(amount, units, info)
			if !ok {
				// Nothing to convert from - an unparseable quantity, or a Unit
				// with no Unit Size. Left exactly as it is.
				continue
			}
			converted := common.Amount{
				Quantity: formatShoppingQuantity(base/display, info.DisplayUnit, units),
				Unit:     info.DisplayUnit,
			}
			// The bracket exists to expose an assumption - a Unit Size, which is
			// an estimate someone chose. An exact conversion between two Absolute
			// Units of the same dimension involves no estimate, so showing it is
			// noise: "6 teaspoon (2 tablespoon)" tells the shopper nothing, while
			// "5 teaspoon (12.5 gram)" shows the density it relied on.
			from, to := units.Get(amount.Unit), units.Get(info.DisplayUnit)
			if !(from.IsAbsolute() && to.IsAbsolute() && from.Kind == to.Kind) {
				converted.BaseQuantity = amount.Quantity
				converted.BaseUnit = amount.Unit
			}
			item.Amounts[i] = converted
		}
	}
}

// MarkPantryStaples flags the Ingredient Items the Shopping List should group
// away as store-cupboard basics.
//
// Marking rather than filtering, and here rather than in the frontend's own
// data, because the shopper decides: the API sends the whole list every time and
// the client shows or hides the group. A staple that were filtered out server
// side could not be revealed without a round trip, and - the thing this feature
// exists to fix - would be indistinguishable from one that had gone missing.
//
// Read time, alongside ApplyDisplayUnits, for the same reason: flagging an
// Ingredient improves a Shopping List that has already been generated, instead
// of only the next one.
//
// Pure: the catalog is a parameter.
func MarkPantryStaples(items map[string]*common.ListIngredient, ingredients IngredientCatalog) {
	for name, item := range items {
		item.PantryStaple = ingredients.Get(name).PantryStaple
	}
}

// amountInBaseUnits reduces a rendered Amount back to the Ingredient's Base
// Unit, reporting false when there's no honest way to.
func amountInBaseUnits(amount common.Amount, units UnitCatalog, info IngredientInfo) (float64, bool) {
	quantity, ok := ParseQuantity(amount.Quantity)
	if !ok {
		return 0, false
	}
	per, ok := unitsPerBase(amount.Unit, units, info)
	if !ok {
		return 0, false
	}
	return quantity * per, true
}

// unitsPerBase is how many Base Units one of the given Unit is worth - its
// factor when it shares the Base Unit's dimension, otherwise its Unit Size.
func unitsPerBase(unit string, units UnitCatalog, info IngredientInfo) (float64, bool) {
	baseKind := units.Get(info.BaseUnit).Kind
	u := units.Get(unit)
	if u.IsAbsolute() && u.Kind == baseKind && u.Factor > 0 {
		return u.Factor, true
	}
	if size, ok := info.UnitSize(unit, units); ok {
		return size, true
	}
	// Cross-dimension: derive from the Ingredient's density, if it has one.
	if u.IsAbsolute() && u.Factor > 0 {
		if density, ok := info.UnitSize(kindBaseUnit[u.Kind], units); ok {
			return u.Factor * density, true
		}
	}
	return 0, false
}

// RoundAmountsForShopping rewrites every Amount on the list at the precision a
// shopper can act on. Applied at read time, after Display Units, so it happens
// exactly once - at the end, on the numbers a human is about to read - and the
// stored totals stay exact for any further combining (follow-ups.md #39).
//
// A quantity it can't read is left exactly as it is: "a handful" reaches the
// shopper verbatim rather than vanishing, the same contract as ParseQuantity.
func RoundAmountsForShopping(items map[string]*common.ListIngredient, units UnitCatalog) {
	for _, item := range items {
		for i, amount := range item.Amounts {
			item.Amounts[i].Quantity = roundQuantityForShopping(amount.Quantity, amount.Unit, units)
			// The bracketed working ("2 tin (800 gram)") is read by the same
			// person and deserves the same treatment.
			if amount.BaseQuantity != "" {
				item.Amounts[i].BaseQuantity = roundQuantityForShopping(amount.BaseQuantity, amount.BaseUnit, units)
			}
		}
	}
}

func roundQuantityForShopping(raw, unit string, units UnitCatalog) string {
	quantity, ok := ParseQuantity(raw)
	if !ok {
		return raw
	}
	return formatShoppingQuantity(quantity, unit, units)
}

// formatShoppingQuantity renders a quantity the way someone standing in a shop
// can act on it. A Shopping List is an instruction to a person, not the result
// of a calculation: 10g of ground coriander is 4.444444 teaspoons, which is
// arithmetically honest and useless, because nobody measures four and four
// ninths of anything into a trolley.
//
// The Unit picks the granularity, and everything rounds **up** to it, because
// rounding down means going home without enough:
//
//   - A Relative Unit - a tin, a clove, a bare count - rounds up to a whole.
//     You can't buy 1.75 tins, and a total under one still means buying one.
//   - A measuring-spoon Unit rounds up to a quarter: "0.25 teaspoon" is a
//     quantity a cook recognises and can measure, where "0.3 teaspoon" is not.
//   - A weight or volume rounds up at a precision scaled to its size. Whole
//     numbers from 10 up (63.33 gram -> 64 gram), one decimal below that
//     (1.04 kilogram -> 1.1 kilogram), and two significant figures under 1, so
//     that 0.4 kilogram stays 0.4 rather than becoming a whole one.
func formatShoppingQuantity(quantity float64, unit string, units UnitCatalog) string {
	u := units.Get(unit)
	v := math.Round(quantity*1e6) / 1e6

	// Zero and (defensively) anything negative have no sensible rounding, and
	// forcing them up to a whole would invent an item to buy.
	if v <= 0 {
		return formatQuantity(v)
	}

	if !u.IsAbsolute() {
		return formatQuantity(math.Max(1, roundUp(v, 1)))
	}

	if isSpoonScale(u) {
		return formatQuantity(roundUp(v, 4))
	}

	switch {
	case v >= 10:
		return formatQuantity(roundUp(v, 1))
	case v >= 1:
		return formatQuantity(roundUp(v, 10))
	default:
		return formatQuantity(roundUpToSignificantFigures(v, 2))
	}
}

// isSpoonScale reports whether one of this Unit is a measuring spoon rather than
// a jug or a scale - the case where quarters read better than decimals. It is
// deliberately a size test rather than a list of names: any small volume Unit an
// import introduces ("dessertspoon") behaves like the ones already in the
// catalog. The dimension's own base is excluded, since you measure a quarter
// teaspoon but never a quarter millilitre.
func isSpoonScale(u UnitInfo) bool {
	return u.Kind == KindVolume && u.Factor > 1 && u.Factor <= 50
}

// roundUp rounds v up to the next 1/perUnit, forgiving a thousandth of a step.
//
// The forgiveness is for arithmetic rather than for shoppers: 1.1 * 10 is
// 11.000000000000002, and a total stored to six places can come back a hair
// over what it was. Neither is a reason to buy another tin.
func roundUp(v, perUnit float64) float64 {
	return math.Ceil(v*perUnit-0.001) / perUnit
}

func roundUpToSignificantFigures(v float64, digits int) float64 {
	if v == 0 {
		return 0
	}
	scale := math.Pow(10, float64(digits-1)-math.Floor(math.Log10(math.Abs(v))))
	return roundUp(v, scale)
}

// GenerateShoppingList recomputes every Ingredient Item for the given set of Recipes and
// returns the refreshed Shopping List. This is a full replace, not an add: every
// existing Ingredient Item is discarded and recreated from this recipe set; Extra Items
// are untouched either way (see CONTEXT.md's "Generate Shopping List"). A Recipe
// already on the list stays on it for the same number of people. An Ingredient
// Item already marked bought carries that state forward if it's still present in the
// recomputed set, so regenerating the list doesn't silently un-buy things.
func GenerateShoppingList(ctx context.Context, recipeIDs []string, caller *common.Caller, catalogs *Catalogs, db *sql.DB) (*common.ShoppingList, error) {
	// Parsed once, here, and reused for the history log below - it used to be
	// done twice, the second time by GetRecipeIDsFromStrings, against the same
	// input for the same answer.
	ids := make([]int, 0, len(recipeIDs))
	for _, idStr := range recipeIDs {
		id, err := strconv.Atoi(idStr)
		if err != nil {
			return nil, ErrInvalidRecipeID
		}
		ids = append(ids, id)
	}

	previous, err := replaceIngredientItems(ctx, ids, nil, caller, catalogs, db)
	if err != nil {
		return nil, err
	}

	// Only the Recipes new to the list. The whole set arrives every time, so
	// logging all of it would count a Recipe as used again whenever another one
	// was ticked.
	added := make([]int, 0, len(ids))
	for _, id := range ids {
		if _, was := previous.People[strconv.Itoa(id)]; !was {
			added = append(added, id)
		}
	}

	// Log shopping list history for meal planning intelligence, best-effort - a
	// logging failure shouldn't fail the whole generate operation.
	if logErr := LogShoppingListEvent(ctx, caller, "add_recipe", added, db); logErr != nil {
		telemetry.RecordWarning(ctx, "log shopping list history", logErr)
	}

	return GetShoppingList(ctx, caller, catalogs, db)
}

// ErrRecipeNotOnList is returned by SetRecipePeople for a Recipe the Shopping
// List does not hold.
var ErrRecipeNotOnList = errors.New("recipe is not on the shopping list")

// SetRecipePeople changes how many people one Recipe on the Shopping List is
// being shopped for, and recomputes every Ingredient Item to match - all of them,
// because an Ingredient this Recipe shares with another is one combined Item.
//
// It writes no Shopping List Event: cooking for one more is not using the Recipe
// again.
func SetRecipePeople(ctx context.Context, recipeID, people int, caller *common.Caller, catalogs *Catalogs, db *sql.DB) (*common.ShoppingList, error) {
	stored, err := GetStoredList(ctx, caller, db)
	if err != nil {
		return nil, err
	}
	ids, found := make([]int, 0, len(stored.Recipes)), false
	for _, idStr := range stored.Recipes {
		id, err := strconv.Atoi(idStr)
		if err != nil {
			return nil, ErrInvalidRecipeID
		}
		ids = append(ids, id)
		found = found || id == recipeID
	}
	if !found {
		return nil, ErrRecipeNotOnList
	}

	if _, err := replaceIngredientItems(ctx, ids, map[int]int{recipeID: people}, caller, catalogs, db); err != nil {
		return nil, err
	}
	return GetShoppingList(ctx, caller, catalogs, db)
}

// replaceIngredientItems discards every Ingredient Item and writes the ones the
// given Recipes come to. It returns the list as it was before.
//
// Each Recipe is scaled to the number of people in `people` if it is there, to
// the number it is already on the list for if not, and otherwise - it is new to
// the list - to as many as it Serves, which leaves its quantities as written.
func replaceIngredientItems(ctx context.Context, ids []int, people map[int]int, caller *common.Caller, catalogs *Catalogs, db *sql.DB) (*StoredList, error) {
	// Three reads that have nothing to say to each other: the Recipes being put
	// on the list, what is on it now, and the global catalogs. Run together, the
	// depth of this part of the request is the slowest one rather than the sum
	// of all three.
	//
	// `previous` is wanted for which Items were already ticked, so regenerating
	// does not silently un-buy them, and for how many people each Recipe was on
	// the list for. The Extras come with it for free.
	//
	// The catalogs are loaded and passed in rather than queried for, which is
	// what keeps CombineIngredients a pure function.
	var (
		recipes           []common.Recipe
		previous          *StoredList
		units             UnitCatalog
		ingredientCatalog IngredientCatalog
	)
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() error {
		// One query for the whole set, rather than GetRecipeByID per Recipe: see
		// GetRecipeIngredientsByIDs for what that loop cost and why only the
		// Ingredient Lines are needed here.
		var err error
		recipes, err = GetRecipeIngredientsByIDs(gctx, ids, caller, db)
		return err
	})
	g.Go(func() error {
		var err error
		previous, err = GetStoredList(gctx, caller, db)
		return err
	})
	g.Go(func() error {
		var err error
		units, ingredientCatalog, err = catalogs.Get(gctx, db)
		return err
	})
	if err := g.Wait(); err != nil {
		return nil, err
	}

	for i, recipe := range recipes {
		if n, ok := people[recipe.ID]; ok {
			recipes[i].People = n
		} else if n, ok := previous.People[strconv.Itoa(recipe.ID)]; ok {
			recipes[i].People = n
		} else {
			recipes[i].People = recipe.Serves
		}
	}

	combinedIngredients := CombineIngredients(recipes, units, ingredientCatalog)
	for name, ingredient := range combinedIngredients {
		if was, ok := previous.Ingredients[name]; ok && was.IsBought {
			ingredient.IsBought = true
		}
	}

	// The Caller is already resolved by this point - the reads above asked for
	// the Account - so the calls inside the transaction read a memoised value
	// and issue no query at all. That is better than it was, where each one
	// re-resolved the Account on the transaction's own connection.
	//
	// Worth keeping that way. The Caller resolves against the pool, not this
	// tx, so a reordering that made the transaction the *first* thing to ask
	// would have it take a second connection while this one is held. Nothing
	// here writes account_user, so it would still be correct - just needlessly
	// wide at exactly the moment a connection is scarcest.
	accountID, err := caller.AccountID()
	if err != nil {
		return nil, err
	}
	err = inTx(ctx, db, func(tx *sql.Tx) error {
		// One at a time for an Account. Two at once on an empty list would each
		// find nothing to remove, and leave every item there twice.
		//
		// The members' rows stand for the Account's own, which every other write
		// needs through its foreign key. Locking that one here made TiDB stall for
		// 20 seconds against LogShoppingListEvent.
		if _, err := tx.ExecContext(ctx, "SELECT 1 FROM account_user WHERE account_id = ? FOR UPDATE;", accountID); err != nil {
			return fmt.Errorf("locking the shopping list: %w", err)
		}
		if err := RemoveIngredientListItems(ctx, caller, tx); err != nil {
			return err
		}
		if err := addListRecipes(ctx, caller, recipes, tx); err != nil {
			return err
		}
		if len(combinedIngredients) > 0 {
			return AddIngredientListItems(ctx, caller, combinedIngredients, tx)
		}
		return nil
	})
	return previous, err
}

// GetShoppingList returns the full shopping list for a user.
func GetShoppingList(ctx context.Context, caller *common.Caller, catalogs *Catalogs, db *sql.DB) (*common.ShoppingList, error) {
	// The stored list and the two global catalogs are independent reads - the
	// catalogs are global, so they neither depend on the Account nor on what is
	// on its list - and they run together rather than one after the other.
	//
	// Worth much less than it looks, and deliberately so. With the catalogs
	// served from process memory this saves nothing at all on the common path;
	// it earns its keep on the first request after a Recipe save, when the
	// catalog load would otherwise be three round trips stacked in front of the
	// list read. Parallelising four round trips saves less than not making
	// eleven of them, which is why the phases that removed them came first.
	var (
		stored            *StoredList
		units             UnitCatalog
		ingredientCatalog IngredientCatalog
	)
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() error {
		var err error
		stored, err = GetStoredList(gctx, caller, db)
		if err != nil {
			return fmt.Errorf("get shopping list items: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		units, ingredientCatalog, err = catalogs.Get(gctx, db)
		return err
	})
	if err := g.Wait(); err != nil {
		return nil, err
	}
	recipes, ingredients, extras := stored.Recipes, stored.Ingredients, stored.Extras

	// Display Units are applied here rather than when the list is generated, so
	// correcting a Unit Size or Display Unit improves a Shopping List that's
	// already been generated. Extras carry no Amounts, so they're untouched.
	ApplyDisplayUnits(ingredients, units, ingredientCatalog)
	// Touches no Amounts, so its position relative to the two either side of it
	// doesn't matter - it sits here because it reads the same catalog.
	MarkPantryStaples(ingredients, ingredientCatalog)
	// Last, so every Amount is rounded once, in its final Unit, rather than
	// each conversion rounding on the way through.
	RoundAmountsForShopping(ingredients, units)

	list := &common.ShoppingList{
		Recipes:     recipes,
		People:      stored.People,
		Ingredients: ingredients,
		Extras:      extras,
	}

	return list, nil
}

// RemoveAllListItems removes all list items for a user
func RemoveAllListItems(ctx context.Context, caller *common.Caller, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return fmt.Errorf("delete ingredients: %w", err)
	}
	return inTx(ctx, db, func(tx *sql.Tx) error {
		for _, table := range []string{"list", "list_recipe"} {
			if _, err := tx.ExecContext(ctx, "DELETE FROM "+table+" WHERE account_id = ?;", accountID); err != nil {
				return fmt.Errorf("delete from %s: %w", table, err)
			}
		}
		return nil
	})
}

// RemoveIngredientListItems removes all ingredient list items, and the record of
// which Recipes they came from
func RemoveIngredientListItems(ctx context.Context, caller *common.Caller, db dbConn) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return fmt.Errorf("delete ingredients: %w", err)
	}
	if _, err := db.ExecContext(ctx, "DELETE FROM list WHERE account_id = ? AND type = 'ingredient';", accountID); err != nil {
		return fmt.Errorf("delete ingredients: %w", err)
	}
	if _, err := db.ExecContext(ctx, "DELETE FROM list_recipe WHERE account_id = ?;", accountID); err != nil {
		return fmt.Errorf("delete list recipes: %w", err)
	}
	return nil
}

// addListRecipes records which Recipes are on the list and for how many people.
func addListRecipes(ctx context.Context, caller *common.Caller, recipes []common.Recipe, db dbConn) error {
	if len(recipes) == 0 {
		return nil
	}
	accountID, err := caller.AccountID()
	if err != nil {
		return fmt.Errorf("add recipes to shopping list: %w", err)
	}
	placeholders := make([]string, 0, len(recipes))
	vals := make([]interface{}, 0, len(recipes)*3)
	for _, recipe := range recipes {
		placeholders = append(placeholders, "(?, ?, ?)")
		vals = append(vals, accountID, recipe.ID, recipe.People)
	}
	// The no-op update tolerates an id sent twice, which CombineIngredients does.
	query := "INSERT INTO list_recipe (account_id, recipe_id, people) VALUES " +
		strings.Join(placeholders, ",") + " ON DUPLICATE KEY UPDATE people = people;"
	if _, err := db.ExecContext(ctx, query, vals...); err != nil {
		return fmt.Errorf("add recipes to shopping list: %w", err)
	}
	return nil
}

// AddIngredientListItems adds passed ingredients to the db
func AddIngredientListItems(ctx context.Context, caller *common.Caller, ingredients map[string]*common.ListIngredient, db dbConn) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return fmt.Errorf("add ingredients to shopping list: %w", err)
	}

	sqlStr := "INSERT INTO list(account_id, name, type, quantity, department, is_bought, recipe_id, unit_id) VALUES "
	vals := []interface{}{}

	// One row per Amount, so an Ingredient Item that couldn't be fully combined
	// writes several rows sharing a name. `list` has no unique constraint on
	// name and BuyListItem matches on name alone, so those rows already behave
	// as one checkbox - no schema change needed.
	for name, val := range ingredients {
		for _, amount := range val.Amounts {
			sqlStr += "(?, ?, 'ingredient', ?, ?, ?, ?, (SELECT id from unit where name=?)),"
			vals = append(vals, accountID, name, amount.Quantity, val.Department, val.IsBought, val.RecipeID, amount.Unit)
		}
	}

	// Every Ingredient Item could in principle have had no Amounts at all,
	// which would leave the statement as a bare INSERT ... VALUES.
	if len(vals) == 0 {
		return nil
	}

	sqlStr = sqlStr[0 : len(sqlStr)-1]
	if _, err := db.ExecContext(ctx, sqlStr, vals...); err != nil {
		return fmt.Errorf("add ingredients to shopping list: %w", err)
	}
	return nil
}

// AddExtraListItem inserts an item of type 'extra'
func AddExtraListItem(ctx context.Context, caller *common.Caller, name string, isBought bool, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	query := `
		INSERT INTO list
			(account_id, name, type, quantity, department, is_bought, unit_id)
			VALUES (?, ?, ?, ?, '', ?, ?)
	`
	if _, err := db.ExecContext(ctx, query, accountID, name, "extra", 0, isBought, 1); err != nil {
		return err
	}
	return nil
}

// StoredList is everything the `list` and `list_recipe` tables hold for one
// Account, split the ways the Shopping List is actually read.
type StoredList struct {
	// Recipes is the distinct set of Recipe IDs on the list, as strings, because
	// that is what the client sends back to regenerate.
	Recipes []string
	// People is how many people each of Recipes is being shopped for.
	People map[string]int
	// Ingredients is one entry per Ingredient Item; several rows sharing a name
	// are its several Amounts.
	Ingredients map[string]*common.ListIngredient
	// Extras is one entry per Extra Item, which carries no Amounts at all.
	Extras map[string]*common.ListIngredient
}

// GetStoredList reads an Account's list: its Recipes and its items, as two
// queries run together because neither needs the other.
//
// A Recipe that `list` names and `list_recipe` does not is on a list generated
// before that table existed (migration 048), and is being shopped for as many
// people as it Serves.
func GetStoredList(ctx context.Context, caller *common.Caller, db *sql.DB) (*StoredList, error) {
	accountID, err := caller.AccountID()
	if err != nil {
		return nil, err
	}

	var stored *StoredList
	var itemRecipes, listRecipes []listRecipe
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() error {
		var err error
		stored, itemRecipes, err = getStoredItems(gctx, accountID, db)
		return err
	})
	g.Go(func() error {
		var err error
		listRecipes, err = getListRecipes(gctx, accountID, db)
		return err
	})
	if err := g.Wait(); err != nil {
		return nil, err
	}

	for _, recipe := range append(listRecipes, itemRecipes...) {
		id := strconv.Itoa(recipe.id)
		if _, seen := stored.People[id]; seen {
			continue
		}
		stored.Recipes = append(stored.Recipes, id)
		stored.People[id] = recipe.people
	}
	return stored, nil
}

// listRecipe is a Recipe on the list and how many people it is there for.
type listRecipe struct{ id, people int }

func getListRecipes(ctx context.Context, accountID int, db *sql.DB) ([]listRecipe, error) {
	results, err := db.QueryContext(ctx,
		"SELECT recipe_id, people FROM list_recipe WHERE account_id = ? ORDER BY recipe_id;", accountID)
	if err != nil {
		return nil, fmt.Errorf("querying list recipes: %w", err)
	}
	defer results.Close()

	var recipes []listRecipe
	for results.Next() {
		var recipe listRecipe
		if err := results.Scan(&recipe.id, &recipe.people); err != nil {
			return nil, err
		}
		recipes = append(recipes, recipe)
	}
	return recipes, results.Err()
}

// getStoredItems reads the whole of an Account's `list` in one query, along with
// the Recipes its Ingredient Items name.
//
// It replaces GetRecipesFromList, GetIngredientListItems and GetExtraListItems,
// which asked the same table for the same Account three times over, differing
// only in a `type` filter and a projection - three round trips where the data
// arrives in one. The Extras/Ingredients split already happened in Go one layer
// up, so partitioning here is not new work in a new place; it is the same work
// moved next to the read that feeds it.
//
// ORDER BY list.id is load-bearing and not tidiness: an Ingredient Item's
// Amounts must come back in the order they were written, or "50 g + 2 tbsp"
// renders either way round between requests.
//
// LEFT JOIN on `unit` rather than INNER: an Extra Item's unit_id is a
// placeholder AddExtraListItem writes and nothing reads, and the old Extras
// query did not join at all. A LEFT JOIN keeps a row that somehow has no Unit
// visible on the list instead of dropping it silently, which for an Ingredient
// Item is the difference between a missing shopping item and a blank one.
func getStoredItems(ctx context.Context, accountID int, db *sql.DB) (*StoredList, []listRecipe, error) {
	query := `
		SELECT list.type, list.name, unit.name, list.quantity, list.department,
		       list.is_bought, recipe.id, recipe.serves
		FROM list
			LEFT JOIN unit on list.unit_id = unit.id
			LEFT JOIN recipe on list.recipe_id = recipe.id
		WHERE list.account_id = ?
		ORDER BY list.id;
	`
	results, err := db.QueryContext(ctx, query, accountID)
	if err != nil {
		return nil, nil, err
	}
	defer results.Close()

	stored := &StoredList{
		Recipes:     make([]string, 0),
		People:      make(map[string]int),
		Ingredients: make(map[string]*common.ListIngredient),
		Extras:      make(map[string]*common.ListIngredient),
	}
	var recipes []listRecipe

	for results.Next() {
		var itemType, name string
		var quantity string
		var unit, department sql.NullString
		var isBought bool
		var recipeID, serves sql.NullInt64
		if err := results.Scan(&itemType, &name, &unit, &quantity, &department, &isBought, &recipeID, &serves); err != nil {
			return nil, nil, err
		}

		if itemType == "extra" {
			// An Extra Item is a plain checklist entry - a name and a bought
			// state. Its row carries placeholder quantity/unit values which have
			// never meant anything, so they are not read back.
			stored.Extras[name] = &common.ListIngredient{
				Amounts:  make([]common.Amount, 0),
				IsBought: isBought,
			}
			continue
		}

		if recipeID.Valid {
			recipes = append(recipes, listRecipe{int(recipeID.Int64), int(serves.Int64)})
		}

		// Several rows can share a name - one per Amount - and collapse back
		// into one Ingredient Item here.
		existing, ok := stored.Ingredients[name]
		if !ok {
			existing = &common.ListIngredient{
				Amounts:    make([]common.Amount, 0, 1),
				Department: department.String,
				IsBought:   isBought,
			}
			stored.Ingredients[name] = existing
		}
		existing.Amounts = append(existing.Amounts, common.Amount{
			Quantity: quantity,
			Unit:     unit.String,
		})
	}
	if err := results.Err(); err != nil {
		return nil, nil, err
	}

	return stored, recipes, nil
}

// BuyListItem toggles the isBought state of a list item in the db
func BuyListItem(ctx context.Context, caller *common.Caller, name string, isBought bool, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	if _, err := db.ExecContext(ctx, "UPDATE list SET is_bought = ? WHERE name = ? AND account_id = ?", isBought, name, accountID); err != nil {
		return err
	}
	return nil
}

// RemoveExtraListItem takes an Extra Item off the list. Removing one that is not
// there is not an error.
func RemoveExtraListItem(ctx context.Context, caller *common.Caller, name string, db *sql.DB) error {
	accountID, err := caller.AccountID()
	if err != nil {
		return err
	}
	_, err = db.ExecContext(ctx, "DELETE FROM list WHERE type = 'extra' AND name = ? AND account_id = ?", name, accountID)
	return err
}
