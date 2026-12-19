package mailing

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"jinya.de/goji/localization"
)

type templateTestData struct {
	ArtistName    string
	Subject       string
	TwoFactorCode string
	RemoteAddress string
	Browser       string
	Location      struct{ City, Country string }
}

func TestRenderTemplates(t *testing.T) {
	localization.SetupLocalization()
	data := templateTestData{
		ArtistName: "Ada", Subject: "Sign in <safely>", TwoFactorCode: "123456",
		RemoteAddress: "192.0.2.1", Browser: "Firefox",
		Location: struct{ City, Country string }{"Berlin", "Germany"},
	}
	for _, tt := range []struct {
		name, lang, greeting, detail string
	}{
		{"new-login", "en", "Hello Ada", "There was a new successful login"},
		{"new-login", "de", "Hallo Ada", "Es gab einen neuen erfolgreichen Login"},
		{"new-saved-device", "en", "Hello Ada", "A new device was saved"},
		{"new-saved-device", "de", "Hallo Ada", "Es wurde ein neues Gerät"},
		{"two-factor-code", "en", "Hello Ada", "123456"},
		{"two-factor-code", "de", "Hallo Ada", "123456"},
	} {
		t.Run(tt.name+"/"+tt.lang, func(t *testing.T) {
			plain, err := renderPlainByLanguage(tt.lang, tt.name, data)
			if err != nil {
				t.Fatal(err)
			}
			mjml, err := renderTemplateByLanguage(tt.lang, tt.name, data)
			if err != nil {
				t.Fatal(err)
			}
			for _, result := range []string{plain, mjml} {
				for _, want := range []string{tt.greeting, tt.detail, "Jinny - Jinya CMS bot"} {
					if !strings.Contains(result, want) {
						t.Errorf("rendered %s missing %q: %s", tt.name, want, result)
					}
				}
				if tt.name != "two-factor-code" {
					for _, want := range []string{"192.0.2.1", "Berlin", "Germany", "Firefox"} {
						if !strings.Contains(result, want) {
							t.Errorf("rendered %s missing %q: %s", tt.name, want, result)
						}
					}
				}
			}
			if !strings.Contains(mjml, "<mjml>") || !strings.Contains(mjml, "Sign in &lt;safely&gt;") {
				t.Errorf("MJML layout or escaped subject missing: %s", mjml)
			}
		})
	}
}

func TestRenderOptionalFieldsAndRequestLanguage(t *testing.T) {
	localization.SetupLocalization()
	data := templateTestData{ArtistName: "Ada", Subject: "Subject", RemoteAddress: "192.0.2.1"}
	for _, name := range []string{"new-login", "new-saved-device"} {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/", nil)
			r.Header.Set("Accept-Language", "de")
			localization.SetLanguageMiddleware(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				for _, render := range []func(*http.Request, string, any) (string, error){renderPlain, renderTemplate} {
					got, err := render(r, name, data)
					if err != nil {
						t.Fatal(err)
					}
					if !strings.Contains(got, "Hallo Ada") || !strings.Contains(got, "192.0.2.1") {
						t.Errorf("missing localized content: %s", got)
					}
					if strings.Contains(got, "Die Adresse liegt") || strings.Contains(got, "Der verwendete Browser") {
						t.Errorf("empty optional fields rendered: %s", got)
					}
				}
			})).ServeHTTP(httptest.NewRecorder(), r)
		})
	}
}

func TestRenderTemplateErrors(t *testing.T) {
	localization.SetupLocalization()
	for _, render := range []struct {
		name string
		fn   func(string, string, any) (string, error)
	}{
		{"plain", renderPlainByLanguage},
		{"mjml", renderTemplateByLanguage},
	} {
		t.Run(render.name, func(t *testing.T) {
			if _, err := render.fn("en", "missing-template", templateTestData{}); err == nil {
				t.Error("missing template: expected error")
			}
			if _, err := render.fn("en", "two-factor-code", struct{}{}); err == nil {
				t.Error("invalid data: expected execution error")
			}
		})
	}
}
