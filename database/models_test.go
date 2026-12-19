package database_test

import (
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"net/http/httptest"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"jinya.de/goji/database"
)

func TestArtistPasswordAndTwoFactor(t *testing.T) {
	artist := &database.Artist{Enabled: true}
	if err := artist.SetPassword(""); err == nil {
		t.Fatal("empty password accepted")
	}
	if err := artist.SetPassword("correct horse"); err != nil {
		t.Fatal(err)
	}
	if artist.Password == "correct horse" || !artist.ValidatePassword("correct horse") || artist.ValidatePassword("wrong") {
		t.Fatal("password was not hashed or validated correctly")
	}
	artist.Enabled = false
	if artist.ValidatePassword("correct horse") {
		t.Fatal("disabled artist authenticated")
	}
	if err := artist.SetTwoFactorCode(); err != nil {
		t.Fatal(err)
	}
	if artist.TwoFactorToken == nil || !regexp.MustCompile(`^\d{6}$`).MatchString(*artist.TwoFactorToken) {
		t.Fatalf("invalid two-factor code: %v", artist.TwoFactorToken)
	}
	if !artist.VerifyTotpCode(*artist.TwoFactorToken) || artist.VerifyTotpCode("not-the-code") {
		t.Fatal("email two-factor validation failed")
	}
}

func TestArtistSerializationAndRoles(t *testing.T) {
	for _, tc := range []struct {
		name  string
		color *bool
		want  string
	}{
		{"auto", nil, "auto"},
		{"dark", new(true), "dark"},
		{"light", new(false), "light"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			artist := &database.Artist{Roles: []string{"ROLE_READER"}, Password: "secret", PrefersColorScheme: tc.color, TotpMode: database.TotpModeApp}
			if err := artist.PreInsert(nil); err != nil {
				t.Fatal(err)
			}
			artist.Roles = nil
			if err := artist.PostGet(nil); err != nil || !reflect.DeepEqual(artist.Roles, []string{"ROLE_READER"}) {
				t.Fatalf("roles = %v, error = %v", artist.Roles, err)
			}
			data, err := json.Marshal(artist)
			if err != nil {
				t.Fatal(err)
			}
			var result map[string]any
			if err := json.Unmarshal(data, &result); err != nil {
				t.Fatal(err)
			}
			if result["colorScheme"] != tc.want || result["totpMode"] != "app" || strings.Contains(string(data), "secret") {
				t.Fatalf("unexpected artist JSON: %s", data)
			}
		})
	}
	artist := database.Artist{RolesPlain: "not-json"}
	if err := artist.PostGet(nil); err == nil {
		t.Fatal("invalid roles JSON accepted")
	}
	if database.TotpMode(99).String() != "email" {
		t.Fatal("unknown TOTP mode should default to email")
	}
}

func TestGeneratedCredentialsAreHashed(t *testing.T) {
	artist := &database.Artist{Id: 42}
	r := httptest.NewRequest("GET", "http://example.test/", nil)
	r.Header.Set("X-Real-IP", "192.0.2.1")
	r.Header.Set("User-Agent", "test browser")
	key, apiKey, err := database.NewApiKey(artist, r)
	if err != nil {
		t.Fatal(err)
	}
	token, apiToken, err := database.NewApiToken("integration", nil, artist)
	if err != nil {
		t.Fatal(err)
	}
	deviceCode, device, err := database.NewKnownDevice(artist, r)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ plain, hash, prefix string }{
		{key, apiKey.ApiKey, database.ApiKeyPrefix},
		{token, apiToken.Token, database.ApiTokenPrefix},
		{deviceCode, device.DeviceKey, ""},
	} {
		hash := sha512.Sum512([]byte(tc.plain))
		if !strings.HasPrefix(tc.plain, tc.prefix) || tc.hash != hex.EncodeToString(hash[:]) || tc.plain == tc.hash {
			t.Errorf("invalid generated credential: prefix %q", tc.prefix)
		}
	}
	if apiKey.UserId != artist.Id || apiKey.RemoteAddress != "192.0.2.1" || device.UserAgent != "test browser" {
		t.Fatal("request metadata not recorded")
	}
}

func TestModelEnumStrings(t *testing.T) {
	devices := map[database.DeviceType]string{
		database.DeviceTypeSmartphone: "smartphone", database.DeviceTypeComputer: "computer",
		database.DeviceTypeTablet: "tablet", database.DeviceTypeOther: "other", database.DeviceType(99): "other",
	}
	for value, want := range devices {
		if got := value.String(); got != want {
			t.Errorf("device %d = %q, want %q", value, got, want)
		}
	}
	entities := map[database.EntityType]string{
		database.EntityTypeBlogPost: "blog-post", database.EntityTypeBlogCategory: "blog-category",
		database.EntityTypeForm: "form", database.EntityTypeGallery: "gallery",
		database.EntityTypeModernPage: "modern-page", database.EntityTypeClassicPage: "classic-page",
		database.EntityTypeArtist: "artist", database.EntityType(99): "",
	}
	for value, want := range entities {
		if got := value.String(); got != want {
			t.Errorf("entity %d = %q, want %q", value, got, want)
		}
	}
}

func TestThemeHooks(t *testing.T) {
	theme := database.Theme{Configuration: map[string]map[string]any{"general": {"enabled": true}}, Description: map[string]string{"en": "Theme"}, ScssVariables: map[string]string{"color": "red"}}
	if err := theme.PreInsert(nil); err != nil {
		t.Fatal(err)
	}
	theme.Configuration, theme.Description, theme.ScssVariables = nil, nil, nil
	if err := theme.PostGet(nil); err != nil {
		t.Fatal(err)
	}
	if theme.Configuration["general"]["enabled"] != true || theme.Description["en"] != "Theme" || theme.ScssVariables["color"] != "red" {
		t.Fatalf("theme hooks lost data: %+v", theme)
	}
	theme.ConfigurationPlain = "bad json"
	if err := theme.PostGet(nil); err == nil {
		t.Fatal("invalid theme JSON accepted")
	}
}
