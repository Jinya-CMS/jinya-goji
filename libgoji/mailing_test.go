package libgoji

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ebitengine/purego"
)

func openTestNativeLibrary(t *testing.T) uintptr {
	t.Helper()
	path, err := filepath.Abs("target/release/libgoji.so")
	if err != nil {
		t.Fatal(err)
	}
	lib, err := purego.Dlopen(path, purego.RTLD_NOW|purego.RTLD_LOCAL)
	if err != nil {
		t.Fatalf("load native library: %v", err)
	}
	t.Cleanup(func() {
		if err := purego.Dlclose(lib); err != nil {
			t.Errorf("close native library: %v", err)
		}
	})
	return lib
}

func TestNativeRenderMrmlTemplate(t *testing.T) {
	lib := openTestNativeLibrary(t)
	oldRender, oldFree := nativeRenderMrmlTemplate, freeString
	t.Cleanup(func() { nativeRenderMrmlTemplate, freeString = oldRender, oldFree })
	bindHelper(lib)
	bindMailing(lib)

	nativeFree := freeString
	var freed []uintptr
	freeString = func(ptr uintptr) {
		freed = append(freed, ptr)
		nativeFree(ptr)
	}

	const template = "<mjml><mj-body><mj-section><mj-column><mj-text>Hello, 世界!</mj-text></mj-column></mj-section></mj-body></mjml>"
	html, err := RenderMrmlTemplate(template)
	if err != nil {
		t.Fatalf("render valid template: %v", err)
	}
	if !strings.Contains(html, "<html") || !strings.Contains(html, "Hello, 世界!") {
		t.Fatalf("rendered HTML is missing expected content: %q", html)
	}
	if len(freed) != 1 || freed[0] == 0 {
		t.Fatalf("successful render freed pointers %v, want one non-null pointer", freed)
	}

	for _, tc := range []struct {
		name, template string
		want           error
	}{
		{"invalid MJML", "<mjml>", ErrMrmlParse},
		{"invalid UTF-8", "\xff", ErrMrmlInvalidData},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := len(freed)
			got, err := RenderMrmlTemplate(tc.template)
			if got != "" || !errors.Is(err, tc.want) {
				t.Fatalf("render = %q, %v; want empty output and %v", got, err, tc.want)
			}
			if len(freed) != before {
				t.Fatal("renderer freed an output for a failed render")
			}
		})
	}
}

func TestRenderMrmlTemplateErrorCodes(t *testing.T) {
	oldRender, oldFree := nativeRenderMrmlTemplate, freeString
	t.Cleanup(func() { nativeRenderMrmlTemplate, freeString = oldRender, oldFree })
	freeString = func(uintptr) { t.Error("unexpected free on error") }

	for _, tc := range []struct {
		name string
		code int
		want error
	}{
		{"invalid data", errCodeMrmlInvalidData, ErrMrmlInvalidData},
		{"parse", errCodeMrmlParse, ErrMrmlParse},
		{"render", errCodeMrmlRender, ErrMrmlRender},
	} {
		t.Run(tc.name, func(t *testing.T) {
			called := false
			nativeRenderMrmlTemplate = func(tmpl string, output *uintptr) int {
				called = true
				if tmpl != "original template" || *output != 0 {
					t.Errorf("unexpected native arguments: %q, %v", tmpl, *output)
				}
				return tc.code
			}
			got, err := RenderMrmlTemplate("original template")
			if !called || got != "" || !errors.Is(err, tc.want) {
				t.Fatalf("render = %q, %v, called = %v; want %v", got, err, called, tc.want)
			}
		})
	}
}

func TestCStringToGoStringNull(t *testing.T) {
	if got := cStringToGoString(0); got != "" {
		t.Fatalf("null C string = %q, want empty string", got)
	}
}
