package service

import (
	"context"
	"strings"
	"testing"
)

// The transaction rolls a failure back; what matters here is that the cascade
// does not carry on and delete the user while their consent rows still point at
// them. What it deletes when it works is account_db_test.go's.
func TestDeleteAccountTxStopsAtAFailure(t *testing.T) {
	fake := &fakeExecer{failOn: "consent_event"}
	err := deleteAccountTx(context.Background(), fake, "google-oauth2|12345", 7, "digest", true)
	if err == nil {
		t.Fatal("expected an error")
	}
	if !strings.Contains(err.Error(), "consent history") {
		t.Errorf("error does not name the failing step: %v", err)
	}
	if last := fake.queries[len(fake.queries)-1]; !strings.Contains(last, "consent_event") {
		t.Errorf("it carried on to %q after the consent delete failed", last)
	}
}
