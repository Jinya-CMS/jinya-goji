package web

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/gorilla/mux"
)

func TestWebRouterMatchesPaths(t *testing.T) {
	router := mux.NewRouter()
	SetupWebRouter(router)

	tests := []struct {
		path, template string
		vars           map[string]string
	}{
		{"/image.php?id=12", "/image.php", nil},
		{"/jinya-content/themes/ocean/asset/main.css", "/jinya-content/themes/{themeName}/asset/{assetName}", map[string]string{"themeName": "ocean", "assetName": "main.css"}},
		{"/jinya-content/themes/cache/ocean/main.css", "/jinya-content/themes/cache/{themeName}/{file}", map[string]string{"themeName": "ocean", "file": "main.css"}},
		{"/jinya-content/abc123", "/jinya-content/{hash}", map[string]string{"hash": "abc123"}},
		{"/designer/backstage", "/designer", nil},
		{"/installer", "/installer", nil},
		{"/installer/mailer", "/installer/mailer", nil},
		{"/installer/admin", "/installer/admin", nil},
		{"/2025/03/04/hello-world", "/{year:\\d{4}}/{month:\\d{2}}/{day:\\d{2}}/{slug:\\S+}", map[string]string{"year": "2025", "month": "03", "day": "04", "slug": "hello-world"}},
		{"/2025/3/04/hello-world", "", nil},
		{"/unknown", "", nil},
	}
	for _, tt := range tests {
		t.Run(tt.path, func(t *testing.T) {
			var match mux.RouteMatch
			if !router.Match(httptest.NewRequest(http.MethodGet, tt.path, nil), &match) {
				t.Fatal("expected a route or the fallback handler")
			}
			if tt.template == "" {
				if match.Route != nil || match.Handler == nil {
					t.Fatalf("expected fallback handler, got route %v", match.Route)
				}
				return
			}
			if match.Route == nil {
				t.Fatal("expected a matching route")
			}
			got, err := match.Route.GetPathTemplate()
			if err != nil || got != tt.template {
				t.Errorf("path template = %q, %v; want %q", got, err, tt.template)
			}
			if len(tt.vars) > 0 && !reflect.DeepEqual(match.Vars, tt.vars) {
				t.Errorf("variables = %v; want %v", match.Vars, tt.vars)
			}
		})
	}
}

func TestDesignerPageRendersHTML(t *testing.T) {
	w := httptest.NewRecorder()
	designerPage(w, httptest.NewRequest(http.MethodGet, "/designer", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", w.Code)
	}
	if !strings.HasPrefix(w.Header().Get("Content-Type"), "text/html") {
		t.Errorf("content type = %q", w.Header().Get("Content-Type"))
	}
	if !strings.Contains(w.Body.String(), "<title>Goji Designer</title>") {
		t.Error("designer title missing from rendered page")
	}
}

func TestImagePHPRejectsInvalidIDs(t *testing.T) {
	for _, query := range []string{"", "?id=abc", "?id=1.5", "?id=999999999999999999999999999"} {
		t.Run(query, func(t *testing.T) {
			w := httptest.NewRecorder()
			imagePhp(w, httptest.NewRequest(http.MethodGet, "/image.php"+query, nil))
			if w.Code != http.StatusNotFound || w.Body.String() != "404 page not found\n" {
				t.Errorf("response = %d %q, want 404", w.Code, w.Body.String())
			}
		})
	}
}
