package theming

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"jinya.de/goji/database"
)

func writeThemeFixture(t *testing.T, name, contents string) {
	t.Helper()
	filename := filepath.Join(GetThemeBasePath(), name)
	if err := os.MkdirAll(filepath.Dir(filename), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filename, []byte(contents), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestNewThemeAndStyleVariables(t *testing.T) {
	base := t.TempDir()
	t.Setenv("THEME_PATH", base)
	writeThemeFixture(t, "sample/theme.yaml", `configuration:
  title: Hello
  enabled: true
configurationStructure:
  title:
    type: text
previewImage: images/preview.png
styles:
  variables: css/_variables.scss
`)
	writeThemeFixture(t, "sample/css/_variables.scss", `$primary: #123456 !default;
$spacing: 1rem !default;  
$accent: rgb(1, 2, 3) !default;
$primary: blue !default;
$ignored: red;
// $commented: black !default;
  $indented: black !default;
`)
	theme, err := NewTheme(&database.Theme{Name: "sample"})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := theme.GetConfigurationValues(), map[string]any{"title": "Hello", "enabled": true}; !reflect.DeepEqual(got, want) {
		t.Errorf("configuration = %#v, want %#v", got, want)
	}
	if got, want := theme.GetConfigurationStructure(), map[string]any{"title": map[string]any{"type": "text"}}; !reflect.DeepEqual(got, want) {
		t.Errorf("structure = %#v, want %#v", got, want)
	}
	if got, want := theme.GetPreviewImagePath(), filepath.Join(base, "sample", "images", "preview.png"); got != want {
		t.Errorf("preview = %q, want %q", got, want)
	}
	variables, err := theme.GetStyleVariables()
	want := map[string]string{"$primary": "blue", "$spacing": "1rem", "$accent": "rgb(1, 2, 3)"}
	if err != nil || !reflect.DeepEqual(variables, want) {
		t.Errorf("variables = %#v, %v; want %#v, nil", variables, err, want)
	}
	if got := GetThemePath("sample"); got != filepath.Join(base, "sample") {
		t.Errorf("theme path = %q", got)
	}
}

func TestThemeMissingAndMalformedConfiguration(t *testing.T) {
	t.Setenv("THEME_PATH", t.TempDir())
	if _, err := NewTheme(&database.Theme{Name: "missing"}); err == nil || !strings.Contains(err.Error(), "theme.yaml is not found") {
		t.Errorf("missing theme error = %v", err)
	}
	writeThemeFixture(t, "invalid/theme.yaml", "configuration: [unterminated")
	if _, err := NewTheme(&database.Theme{Name: "invalid"}); err == nil {
		t.Error("expected malformed YAML to fail")
	}
	writeThemeFixture(t, "empty/theme.yaml", "configuration: invalid\nconfigurationStructure: 42\npreviewImage: false\nstyles: invalid\n")
	theme, err := NewTheme(&database.Theme{Name: "empty"})
	if err != nil {
		t.Fatal(err)
	}
	if len(theme.GetConfigurationValues()) != 0 || len(theme.GetConfigurationStructure()) != 0 || theme.GetPreviewImagePath() != "" {
		t.Error("incorrectly typed configuration should yield empty defaults")
	}
	variables, err := theme.GetStyleVariables()
	if variables != nil || err != nil {
		t.Errorf("invalid styles = %#v, %v; want nil, nil", variables, err)
	}
}

func TestStyleVariablesMissingAndReadErrors(t *testing.T) {
	t.Setenv("THEME_PATH", t.TempDir())
	writeThemeFixture(t, "sample/theme.yaml", "styles:\n  variables: vars.scss\n")
	theme, err := NewTheme(&database.Theme{Name: "sample"})
	if err != nil {
		t.Fatal(err)
	}
	variables, err := theme.GetStyleVariables()
	if variables != nil || err != nil {
		t.Fatalf("missing styles = %#v, %v; want nil, nil", variables, err)
	}
	writeThemeFixture(t, "sample/vars.scss", "$long: "+strings.Repeat("x", 100000)+" !default;\n")
	if _, err := theme.GetStyleVariables(); err == nil {
		t.Error("expected scanner error for oversized style line")
	}
}

func TestStyleVariablesWithoutStringPath(t *testing.T) {
	t.Setenv("THEME_PATH", t.TempDir())
	for name, config := range map[string]string{
		"absent":     "styles: {}\n",
		"wrong type": "styles:\n  variables: 42\n",
	} {
		t.Run(name, func(t *testing.T) {
			writeThemeFixture(t, "sample/theme.yaml", config)
			theme, err := NewTheme(&database.Theme{Name: "sample"})
			if err != nil {
				t.Fatal(err)
			}
			variables, err := theme.GetStyleVariables()
			if variables != nil || err != nil {
				t.Errorf("GetStyleVariables() = %#v, %v; want nil, nil", variables, err)
			}
		})
	}
}

func TestDeleteTheme(t *testing.T) {
	base := t.TempDir()
	t.Setenv("THEME_PATH", base)
	writeThemeFixture(t, "remove/nested/file", "contents")
	writeThemeFixture(t, "keep/theme.yaml", "contents")
	if err := DeleteTheme("remove"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(base, "remove")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("removed theme stat error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(base, "keep", "theme.yaml")); err != nil {
		t.Errorf("unrelated theme: %v", err)
	}
	if err := DeleteTheme("remove"); err != nil {
		t.Errorf("deleting missing theme: %v", err)
	}
}
