package service

import "testing"

func TestConsentSourceValid(t *testing.T) {
	for _, source := range []ConsentSource{ConsentSourceBanner, ConsentSourceSettings, ConsentSourceLoginSync} {
		if !source.Valid() {
			t.Errorf("%q should be valid", source)
		}
	}

	// The reason this check exists in Go at all: outside strict mode MySQL
	// stores an out-of-range ENUM as the empty string and merely warns, so a
	// bad value would be recorded as a consent decision with no source rather
	// than rejected.
	for _, source := range []ConsentSource{"", "Banner", "carrier-pigeon"} {
		if source.Valid() {
			t.Errorf("%q should not be valid", source)
		}
	}
}
