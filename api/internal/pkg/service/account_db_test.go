//go:build dbtest

package service

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

// rowsAbout counts what each table still holds about a person or an Account.
//
// The columns come from the schema rather than from a list here, so a table
// added later is covered without anybody remembering it.
func rowsAbout(t *testing.T, db *sql.DB, userID string, accountID int) map[string]int {
	t.Helper()
	rows, err := db.Query(`
		SELECT c.table_name, c.column_name
			FROM information_schema.columns c
			JOIN information_schema.tables t
				ON t.table_schema = c.table_schema AND t.table_name = c.table_name
			WHERE c.table_schema = DATABASE() AND t.table_type = 'BASE TABLE'
				AND (c.column_name IN ('user_id', 'admin_id', 'granted_subject', 'subject', 'account_id', 'account')
					OR (c.table_name IN ('user', 'account') AND c.column_name = 'id'))`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()

	found := map[string]int{}
	for rows.Next() {
		var table, column string
		if err := rows.Scan(&table, &column); err != nil {
			t.Fatal(err)
		}
		var value any = userID
		if column == "account" || column == "account_id" || table == "account" {
			value = accountID
		}
		if n := count(t, db, "`"+table+"`", "`"+column+"` = ?", value); n > 0 {
			found[table+"."+column] = n
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return found
}

// furnish gives a person a row in every table a User or an Account can have one
// in.
func furnish(t *testing.T, db *sql.DB, person dbtest.Person) {
	t.Helper()
	ctx, caller := context.Background(), callerFor(db, person.UserID)
	must := func(what string, err error) {
		t.Helper()
		if err != nil {
			t.Fatalf("%s: %v", what, err)
		}
	}

	id := mustAddRecipe(t, db, caller, stew())
	_, err := GenerateShoppingList(ctx, []string{strconv.Itoa(id)}, caller, nil, db)
	must("generating a list", err)
	must("adding an extra", AddExtraListItem(ctx, caller, "Milk", false, db))
	must("adding to the inventory", AddInventoryItems(ctx, caller, []common.InventoryItem{inFridge("Milk", "1", "litre")}, db))
	must("logging a clear", LogShoppingListClearEvent(ctx, caller, db))
	must("recording consent", RecordConsent(ctx, db, person.UserID, true, "1", ConsentSourceBanner))
	must("saving a regular", AddRegularItem(ctx, caller, "Bin Bags", db))
	must("inviting", CreateInvite(ctx, db, person.UserID+"-sent", person.AccountID, "friend@example.com", person.UserID))
	_, err = AccountAnalyticsID(ctx, db, person.AccountID)
	must("minting an analytics id", err)
	dbtest.Exec(t, db, "INSERT INTO email_send (user_id, kind) VALUES (?, 'welcome')", person.UserID)
	dbtest.Exec(t, db, "INSERT INTO user_identity (subject, user_id) VALUES (?, ?)", "apple|"+person.UserID, person.UserID)
}

func TestTheLastMemberLeavingTakesTheAccount(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	leaver, neighbour := dbtest.AddPerson(t, db, "leaver"), dbtest.AddPerson(t, db, "neighbour")
	furnish(t, db, leaver)
	furnish(t, db, neighbour)
	// The two rows the invite flow leaves: a membership of theirs elsewhere, and
	// somebody else's disabled one here.
	dbtest.Exec(t, db, "INSERT INTO account_user (user_id, account_id, enabled) VALUES (?, ?, FALSE)", leaver.UserID, neighbour.AccountID)
	dbtest.Exec(t, db, "INSERT INTO account_user (user_id, account_id, enabled) VALUES (?, ?, FALSE)", neighbour.UserID, leaver.AccountID)
	if err := CreateInvite(ctx, db, "to-leaver", neighbour.AccountID, leaver.Email, neighbour.UserID); err != nil {
		t.Fatal(err)
	}
	// And an invite to the account from somebody who has since gone.
	if err := CreateInvite(ctx, db, "from-gone", leaver.AccountID, "another@example.com", "gone"); err != nil {
		t.Fatal(err)
	}
	// An ingredient only the leaver ever used, which everybody still shares.
	mustAddRecipe(t, db, callerFor(db, leaver.UserID), common.Recipe{
		Name: "Mash", Ingredients: []common.Ingredient{ingredient("Parsnip", "2", "wedge")},
	})
	before := rowsAbout(t, db, neighbour.UserID, neighbour.AccountID)

	accountDeleted, err := DeleteAccount(ctx, db, leaver.UserID, leaver.AccountID, leaver.Email)
	if err != nil || !accountDeleted {
		t.Fatalf("DeleteAccount() = %v, %v; want true, nil", accountDeleted, err)
	}

	if left := rowsAbout(t, db, leaver.UserID, leaver.AccountID); len(left) != 0 {
		t.Errorf("still there after erasure: %v", left)
	}
	wantCount(t, db, 0, "invite", "email = ?", HashEmail(leaver.Email))
	wantCount(t, db, 1, "ingredient", "name = 'Parsnip'")

	// The neighbour loses the invite they sent the leaver, and the two
	// memberships that joined the accounts. Nothing else.
	before["invite.account"]--
	before["invite.admin_id"]--
	before["account_user.user_id"]--
	before["account_user.account_id"]--
	if after := rowsAbout(t, db, neighbour.UserID, neighbour.AccountID); fmt.Sprint(after) != fmt.Sprint(before) {
		t.Errorf("the neighbour has %v, want %v", after, before)
	}
}

// The soft gate has already disabled the leaver's own row by this point, which
// is what makes "one enabled member" the wrong test for "sole member".
func TestLeavingASharedAccountKeepsItsRecipes(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	leaver, stayer := dbtest.AddPerson(t, db, "leaver"), dbtest.AddPerson(t, db, "stayer")
	furnish(t, db, leaver)
	if err := DisableUserAccount(ctx, db, stayer.UserID, stayer.AccountID); err != nil {
		t.Fatal(err)
	}
	if err := AddUserToAccount(ctx, db, leaver.AccountID, common.User{ID: stayer.UserID}); err != nil {
		t.Fatal(err)
	}
	if err := CreateInvite(ctx, db, "from-stayer", leaver.AccountID, "another@example.com", stayer.UserID); err != nil {
		t.Fatal(err)
	}
	if err := DisableUserAccount(ctx, db, leaver.UserID, leaver.AccountID); err != nil {
		t.Fatal(err)
	}

	accountDeleted, err := DeleteAccount(ctx, db, leaver.UserID, leaver.AccountID, leaver.Email)
	if err != nil || accountDeleted {
		t.Fatalf("DeleteAccount() = %v, %v; want false, nil", accountDeleted, err)
	}

	if left := rowsAbout(t, db, leaver.UserID, 0); len(left) != 0 {
		t.Errorf("still there about the person: %v", left)
	}
	recipes, err := GetAllRecipes(ctx, db, callerFor(db, stayer.UserID))
	if err != nil || len(recipes) != 1 {
		t.Errorf("the remaining member sees %v (error = %v), want the one recipe", recipes, err)
	}
	wantCount(t, db, 2, "list", "account_id = ?", leaver.AccountID)
	wantCount(t, db, 1, "invite", "account = ?", leaver.AccountID)
	wantCount(t, db, 1, "ga_account_uuid", "account_id = ?", leaver.AccountID)
}

func TestDeletingAnAccountYouAreNotIn(t *testing.T) {
	db := dbtest.New(t)
	person, victim := dbtest.AddPerson(t, db, "person"), dbtest.AddPerson(t, db, "victim")
	furnish(t, db, victim)
	before := rowsAbout(t, db, victim.UserID, victim.AccountID)

	if _, err := DeleteAccount(context.Background(), db, person.UserID, victim.AccountID, person.Email); err == nil {
		t.Error("DeleteAccount() accepted an account the user does not belong to")
	}

	if after := rowsAbout(t, db, victim.UserID, victim.AccountID); fmt.Sprint(after) != fmt.Sprint(before) {
		t.Errorf("the account has %v, want %v", after, before)
	}
	wantCount(t, db, 1, "user", "id = ?", person.UserID)
}

func TestAccountAnalyticsIDIsStable(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()

	first, err := AccountAnalyticsID(ctx, db, dbtest.SeedAccountID)
	if err != nil || first == "" {
		t.Fatalf("AccountAnalyticsID() = %q, %v", first, err)
	}
	if again, err := AccountAnalyticsID(ctx, db, dbtest.SeedAccountID); err != nil || again != first {
		t.Errorf("a second read = %q, %v; want %q", again, err, first)
	}
}
