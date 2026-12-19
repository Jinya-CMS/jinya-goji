package libgoji

import (
	"errors"
	"testing"
)

func TestCompileThemeResultCodes(t *testing.T) {
	oldCompile := compileTheme
	t.Cleanup(func() { compileTheme = oldCompile })

	for _, tc := range []struct {
		name string
		code int
		want error
	}{
		{"success", 0, nil},
		{"compiler failure", 1, ErrCompiler},
		{"runtime failure", 2, ErrTokio},
		{"unknown positive", 99, ErrUnknown},
		{"unknown negative", -1, ErrUnknown},
	} {
		t.Run(tc.name, func(t *testing.T) {
			called := false
			compileTheme = func(themeID int) int {
				called = true
				if themeID != 42 {
					t.Errorf("theme ID = %d, want 42", themeID)
				}
				return tc.code
			}
			err := CompileTheme(42)
			if !called || !errors.Is(err, tc.want) {
				t.Fatalf("CompileTheme error = %v, called = %v; want %v", err, called, tc.want)
			}
		})
	}
}
