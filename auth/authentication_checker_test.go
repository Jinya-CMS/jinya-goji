package auth

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"jinya.de/goji/database"
)

func TestGetPlainApiKeyFromRequest(t *testing.T) {
	key := database.ApiKeyPrefix + "-header"
	cookieKey := database.ApiKeyPrefix + "-cookie"
	tests := []struct {
		name   string
		header string
		cookie string
		want   string
	}{
		{"missing", "", "", ""},
		{"bearer key", "Bearer " + key, "", key},
		{"cookie key", "", cookieKey, cookieKey},
		{"bearer takes precedence", "Bearer " + key, cookieKey, key},
		{"invalid bearer blocks cookie", "Bearer invalid", cookieKey, ""},
		{"empty bearer blocks cookie", "Bearer ", cookieKey, ""},
		{"non bearer uses cookie", "Basic abc", cookieKey, cookieKey},
		{"case sensitive scheme uses cookie", "bearer " + key, cookieKey, cookieKey},
		{"bad cookie prefix", "", "invalid", ""},
		{"persistent token is not an api key", "Bearer " + database.ApiTokenPrefix + "-value", "", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			if tt.header != "" {
				r.Header.Set("Authorization", tt.header)
			}
			if tt.cookie != "" {
				r.AddCookie(&http.Cookie{Name: AuthenticationCookieName, Value: tt.cookie})
			}
			if got := getPlainApiKeyFromRequest(r); got != tt.want {
				t.Errorf("getPlainApiKeyFromRequest() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestGetPlainApiTokenFromRequest(t *testing.T) {
	for _, tt := range []struct {
		name   string
		header string
		want   string
	}{
		{"missing", "", ""},
		{"bearer token", "Bearer token-value", "token-value"},
		{"empty bearer", "Bearer ", ""},
		{"arbitrary bearer value", "Bearer not-a-token", "not-a-token"},
		{"basic auth", "Basic token-value", ""},
		{"lowercase scheme", "bearer token-value", ""},
		{"extra space retained", "Bearer  token-value", " token-value"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.Header.Set("Authorization", tt.header)
			r.AddCookie(&http.Cookie{Name: AuthenticationCookieName, Value: "cookie-value"})
			if got := GetPlainApiTokenFromRequest(r); got != tt.want {
				t.Errorf("GetPlainApiTokenFromRequest() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestGetPlainDeviceCodeFromRequest(t *testing.T) {
	for _, tt := range []struct {
		name   string
		header string
		cookie string
		want   string
	}{
		{"missing", "", "", ""},
		{"header", "header-code", "", "header-code"},
		{"cookie", "", "cookie-code", "cookie-code"},
		{"header takes precedence", "header-code", "cookie-code", "header-code"},
		{"empty header falls back", "", "cookie-code", "cookie-code"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.Header.Set(KnownDeviceCookieName, tt.header)
			if tt.cookie != "" {
				r.AddCookie(&http.Cookie{Name: KnownDeviceCookieName, Value: tt.cookie})
			}
			if got := GetPlainDeviceCodeFromRequest(r); got != tt.want {
				t.Errorf("GetPlainDeviceCodeFromRequest() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestMissingCredentials(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	if got, err := GetApiKeyFromRequest(r); got != nil || err != nil {
		t.Errorf("GetApiKeyFromRequest() = %v, %v; want nil, nil", got, err)
	}
	if got, err := GetApiTokenFromRequest(r); got != nil || err != nil {
		t.Errorf("GetApiTokenFromRequest() = %v, %v; want nil, nil", got, err)
	}
	if got, err := GetDeviceCodeFromRequest(r); got != nil || err != nil {
		t.Errorf("GetDeviceCodeFromRequest() = %v, %v; want nil, nil", got, err)
	}
	for _, tt := range []struct {
		name  string
		check func(*http.Request, string) (*database.Artist, error)
		want  string
	}{
		{"api key", CheckRequestForUserByApiKey, "Api key invalid"},
		{"api token", CheckRequestForUserByApiToken, "Api token invalid"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			user, err := tt.check(r, RoleAdmin)
			var invalid *ApiKeyInvalidError
			if user != nil || !errors.As(err, &invalid) || invalid.Message != tt.want {
				t.Errorf("check() = %v, %v; want nil, ApiKeyInvalidError(%q)", user, err, tt.want)
			}
		})
	}
}

func TestAuthenticationErrors(t *testing.T) {
	for _, tt := range []struct {
		err  error
		want string
	}{
		{&ApiKeyInvalidError{Message: "invalid"}, "invalid"},
		{&MissingPermissionsError{Message: "forbidden", Role: RoleWriter}, "forbidden"},
	} {
		if got := tt.err.Error(); got != tt.want {
			t.Errorf("Error() = %q, want %q", got, tt.want)
		}
	}
}
