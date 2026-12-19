package localization

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGetRequestLanguage(t *testing.T) {
	for _, tt := range []struct {
		name, header, want string
	}{
		{"missing", "", "en"},
		{"german region", "de-AT", "de"},
		{"english region", "en-GB", "en"},
		{"weighted preference", "en;q=0.4, de;q=0.9", "de"},
		{"unsupported then supported", "fr, de;q=0.8", "de"},
		{"unsupported", "fr", "en"},
		{"malformed", "de;q=invalid", "en"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.Header.Set("Accept-Language", tt.header)
			if got := GetRequestLanguage(r); got != tt.want {
				t.Errorf("GetRequestLanguage(%q) = %q, want %q", tt.header, got, tt.want)
			}
		})
	}
}

func TestLocalizeByLanguage(t *testing.T) {
	SetupLocalization()
	for _, tt := range []struct {
		name, lang, key string
		values          []any
		want            string
	}{
		{"english", "en", "greeting", []any{"Ada"}, "Hello Ada"},
		{"german", "de", "greeting", []any{"Ada"}, "Hallo Ada"},
		{"fallback language", "fr", "greeting", []any{"Ada"}, "Hello Ada"},
		{"missing key", "de", "missing.translation", nil, "missing.translation"},
		{"two replacements", "en", "new_login_location_line", []any{"Berlin", "Germany"}, "Which is located at, Berlin in Germany"},
		{"non-string replacement", "de", "new_login_ip_line", []any{123}, "Der Login war von der IP-Adresse 123."},
		{"slice replacement", "en", "greeting", []any{[]any{"Ada", "ignored"}}, "Hello Ada"},
		{"empty slice", "en", "greeting", []any{[]any{}}, "Hello %1"},
		{"missing replacement", "en", "greeting", nil, "Hello %1"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := LocalizeByLanguage(tt.lang, tt.key, tt.values...); got != tt.want {
				t.Errorf("LocalizeByLanguage() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestSetLanguageMiddleware(t *testing.T) {
	SetupLocalization()
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.Header.Set("Accept-Language", "de-DE,de;q=0.9")
	w := httptest.NewRecorder()
	called := false
	SetLanguageMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		if got := Localize(r, "greeting", "Ada"); got != "Hallo Ada" {
			t.Errorf("Localize() = %q, want Hallo Ada", got)
		}
		w.WriteHeader(http.StatusAccepted)
	})).ServeHTTP(w, r)
	if !called || w.Code != http.StatusAccepted {
		t.Errorf("middleware called = %v, status = %d", called, w.Code)
	}
	if r.Context().Value(LanguageRequestContextKey) != nil {
		t.Error("middleware modified the original request context")
	}
}
