package middleware

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"jinya.de/goji/auth"
	"jinya.de/goji/database"
)

func TestContentTypeJson(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/test", nil)
	w := httptest.NewRecorder()
	w.Header().Set("Content-Type", "text/plain")
	called := false
	h := ContentTypeJson(http.HandlerFunc(func(w http.ResponseWriter, got *http.Request) {
		called = true
		if got != r {
			t.Error("middleware changed the request")
		}
		if got := w.Header().Get("Content-Type"); got != "application/json" {
			t.Errorf("handler sees Content-Type %q, want application/json", got)
		}
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	h.ServeHTTP(w, r)
	if !called || w.Code != http.StatusAccepted || w.Body.String() != `{"ok":true}` {
		t.Errorf("called = %v, status = %d, body = %q", called, w.Code, w.Body.String())
	}
	if got := w.Result().Header.Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", got)
	}
}

func TestGetUserFromRequest(t *testing.T) {
	artist := &database.Artist{}
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r = r.WithContext(context.WithValue(r.Context(), RequestArtistKey, artist))
	if got := GetUserFromRequest(r); got != artist {
		t.Errorf("GetUserFromRequest() = %p, want %p", got, artist)
	}
}

func TestAuthenticationRejectsMissingOrInvalidCredentials(t *testing.T) {
	for _, tt := range []struct {
		name   string
		header string
		cookie string
		wrap   func(http.Handler) http.Handler
	}{
		{"missing key", "", "", CheckAuthentication},
		{"missing key with role", "", "", CheckAuthenticationAndRole(auth.RoleAdmin)},
		{"wrong bearer", "Bearer invalid", "", CheckAuthentication},
		{"wrong scheme", "Basic abc", "", CheckAuthentication},
		{"wrong cookie", "", "invalid", CheckAuthenticationAndRole(auth.RoleReader)},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			if tt.header != "" {
				r.Header.Set("Authorization", tt.header)
			}
			if tt.cookie != "" {
				r.AddCookie(&http.Cookie{Name: auth.AuthenticationCookieName, Value: tt.cookie})
			}
			called := false
			w := httptest.NewRecorder()
			tt.wrap(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
				called = true
			})).ServeHTTP(w, r)
			if called {
				t.Error("unauthenticated request reached the handler")
			}
			if w.Code != http.StatusUnauthorized {
				t.Errorf("status = %d, want %d", w.Code, http.StatusUnauthorized)
			}
			var got struct {
				Success *bool `json:"success"`
				Error   struct {
					Message string `json:"message"`
					Type    string `json:"type"`
				} `json:"error"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatalf("invalid JSON: %v", err)
			}
			if got.Success == nil || *got.Success || got.Error.Message != "Api key invalid" || got.Error.Type != "invalid-api-key" {
				t.Errorf("response = %s, want invalid-api-key failure", w.Body.String())
			}
		})
	}
}
