package libgoji

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/ebitengine/purego"
	"jinya.de/goji/database"
)

func TestPreviewClassicPage(t *testing.T) {
	oldPreview, oldFree := nativePreviewClassicPage, freeString
	t.Cleanup(func() { nativePreviewClassicPage, freeString = oldPreview, oldFree })

	created := time.Date(2024, 2, 3, 4, 5, 6, 0, time.UTC)
	updated := created.Add(time.Hour)
	page := &database.ClassicPage{
		Id: 7, CreatorId: 8, UpdatedById: 9, CreatedAt: created,
		LastUpdatedAt: updated, Content: "<p>Text</p>", Title: "A title",
	}
	wantData := map[string]any{
		"id": float64(7), "creatorId": float64(8), "updatedById": float64(9),
		"createdAt": "2024-02-03T04:05:06Z", "lastUpdatedAt": "2024-02-03T05:05:06Z",
		"content": "<p>Text</p>", "title": "A title",
	}
	for _, tc := range []struct {
		name string
		code int
		want error
	}{
		{"success", 0, nil},
		{"unknown failure", 1, PreviewErrorUnknownFailure},
		{"render failure", -1, PreviewErrorFailedToRender},
	} {
		t.Run(tc.name, func(t *testing.T) {
			called, freed := false, false
			freeString = func(ptr uintptr) {
				freed = true
				if ptr != 0 {
					t.Errorf("unexpected output pointer: %v", ptr)
				}
			}
			nativePreviewClassicPage = func(themeID, pageID int, data string, output *uintptr) int {
				called = true
				if themeID != 12 || pageID != page.Id || *output != 0 {
					t.Errorf("unexpected native arguments: %d, %d, %v", themeID, pageID, *output)
				}
				var gotData map[string]any
				if err := json.Unmarshal([]byte(data), &gotData); err != nil {
					t.Errorf("invalid preview JSON: %v", err)
				} else if !reflect.DeepEqual(gotData, wantData) {
					t.Errorf("preview JSON = %#v, want %#v", gotData, wantData)
				}
				return tc.code
			}
			got, err := PreviewClassicPage(12, page)
			if got != "" || !errors.Is(err, tc.want) || !called || !freed {
				t.Fatalf("preview = %q, %v; called = %v, freed = %v", got, err, called, freed)
			}
		})
	}
}

func TestPreviewClassicPageInvalidTimestamp(t *testing.T) {
	oldPreview, oldFree := nativePreviewClassicPage, freeString
	t.Cleanup(func() { nativePreviewClassicPage, freeString = oldPreview, oldFree })
	nativePreviewClassicPage = func(int, int, string, *uintptr) int {
		t.Error("native preview called after JSON marshal failure")
		return 0
	}
	freeString = func(uintptr) { t.Error("free called without a native preview") }

	page := &database.ClassicPage{CreatedAt: time.Date(10000, 1, 1, 0, 0, 0, 0, time.UTC)}
	if got, err := PreviewClassicPage(1, page); got != "" || err == nil {
		t.Fatalf("preview with invalid timestamp = %q, %v; want marshal error", got, err)
	}
}

func TestSectionPreviews(t *testing.T) {
	oldModern, oldBlog, oldFree := nativePreviewModernPage, nativePreviewBlogPost, freeString
	t.Cleanup(func() {
		nativePreviewModernPage, nativePreviewBlogPost, freeString = oldModern, oldBlog, oldFree
	})
	for _, preview := range []struct {
		name   string
		bind   *func(int, int, string, *uintptr) int
		invoke func(int, int, string) (string, error)
	}{
		{"modern page", &nativePreviewModernPage, PreviewModernPage},
		{"blog post", &nativePreviewBlogPost, PreviewBlogPost},
	} {
		t.Run(preview.name, func(t *testing.T) {
			for _, tc := range []struct {
				name string
				code int
				want error
			}{
				{"success", 0, nil},
				{"unknown failure", 1, PreviewErrorUnknownFailure},
				{"render failure", -1, PreviewErrorFailedToRender},
			} {
				t.Run(tc.name, func(t *testing.T) {
					called, freed := false, false
					freeString = func(ptr uintptr) {
						freed = true
						if ptr != 0 {
							t.Errorf("unexpected output pointer: %v", ptr)
						}
					}
					*preview.bind = func(themeID, pageID int, sections string, output *uintptr) int {
						called = true
						if themeID != 12 || pageID != 7 || sections != `[ { "content": "é" } ]` || *output != 0 {
							t.Errorf("unexpected native arguments: %d, %d, %q, %v", themeID, pageID, sections, *output)
						}
						return tc.code
					}
					got, err := preview.invoke(12, 7, `[ { "content": "é" } ]`)
					if got != "" || !errors.Is(err, tc.want) || !called || !freed {
						t.Fatalf("preview = %q, %v; called = %v, freed = %v", got, err, called, freed)
					}
				})
			}
		})
	}
}

func TestHandleRequestAndError(t *testing.T) {
	oldRequest, oldError, oldFree := nativeHandleRequest, nativeHandleError, freeString
	t.Cleanup(func() { nativeHandleRequest, nativeHandleError, freeString = oldRequest, oldError, oldFree })
	freed := 0
	freeString = func(ptr uintptr) {
		if ptr != 0 {
			t.Errorf("unexpected output pointer: %v", ptr)
		}
		freed++
	}
	calledRequest, calledError := false, false
	nativeHandleRequest = func(api bool, url string, output *uintptr) int {
		calledRequest = true
		if !api || url != "/api/example?q=1" || *output != 0 {
			t.Errorf("unexpected request arguments: %v, %q, %v", api, url, *output)
		}
		return 201
	}
	nativeHandleError = func(api bool, url string, status uint16, output *uintptr) int {
		calledError = true
		if api || url != "/missing" || status != 404 || *output != 0 {
			t.Errorf("unexpected error arguments: %v, %q, %d, %v", api, url, status, *output)
		}
		return 503
	}
	body, status := HandleRequest(true, "/api/example?q=1")
	if string(body) != "" || status != 201 || !calledRequest || freed != 1 {
		t.Fatalf("request = %q, %d; called = %v, frees = %d", body, status, calledRequest, freed)
	}
	body, status = HandleError(false, "/missing", 404)
	if string(body) != "" || status != 503 || !calledError || freed != 2 {
		t.Fatalf("error response = %q, %d; called = %v, frees = %d", body, status, calledError, freed)
	}
}

func TestEngineReturnsAndFreesNativeBody(t *testing.T) {
	lib := openTestNativeLibrary(t)
	var render func(string, *uintptr) int
	var nativeFree func(uintptr)
	purego.RegisterLibFunc(&render, lib, "mailing_render_mrml_template")
	purego.RegisterLibFunc(&nativeFree, lib, "free_string")
	oldClassic, oldModern, oldBlog := nativePreviewClassicPage, nativePreviewModernPage, nativePreviewBlogPost
	oldRequest, oldError, oldFree := nativeHandleRequest, nativeHandleError, freeString
	t.Cleanup(func() {
		nativePreviewClassicPage, nativePreviewModernPage, nativePreviewBlogPost = oldClassic, oldModern, oldBlog
		nativeHandleRequest, nativeHandleError, freeString = oldRequest, oldError, oldFree
	})

	for _, tc := range []struct {
		name   string
		invoke func(uintptr) (string, error)
	}{
		{"classic preview", func(ptr uintptr) (string, error) {
			nativePreviewClassicPage = func(_ int, _ int, _ string, output *uintptr) int { *output = ptr; return 0 }
			return PreviewClassicPage(1, &database.ClassicPage{})
		}},
		{"modern preview", func(ptr uintptr) (string, error) {
			nativePreviewModernPage = func(_ int, _ int, _ string, output *uintptr) int { *output = ptr; return 0 }
			return PreviewModernPage(1, 2, "[]")
		}},
		{"blog preview", func(ptr uintptr) (string, error) {
			nativePreviewBlogPost = func(_ int, _ int, _ string, output *uintptr) int { *output = ptr; return 0 }
			return PreviewBlogPost(1, 2, "[]")
		}},
		{"request", func(ptr uintptr) (string, error) {
			nativeHandleRequest = func(_ bool, _ string, output *uintptr) int { *output = ptr; return 200 }
			body, _ := HandleRequest(false, "/")
			return string(body), nil
		}},
		{"error", func(ptr uintptr) (string, error) {
			nativeHandleError = func(_ bool, _ string, _ uint16, output *uintptr) int { *output = ptr; return 404 }
			body, _ := HandleError(false, "/", 404)
			return string(body), nil
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var ptr uintptr
			code := render("<mjml><mj-body><mj-section><mj-column><mj-text>Native body</mj-text></mj-column></mj-section></mj-body></mjml>", &ptr)
			if code != 0 || ptr == 0 {
				t.Fatalf("native fixture render returned %d and %v", code, ptr)
			}
			freed := false
			defer func() {
				if !freed {
					nativeFree(ptr)
				}
			}()
			freeString = func(got uintptr) {
				if got != ptr || freed {
					t.Errorf("unexpected or repeated free: %v", got)
					return
				}
				freed = true
				nativeFree(got)
			}
			body, err := tc.invoke(ptr)
			if err != nil || !strings.Contains(body, "Native body") || !freed {
				t.Fatalf("body contains fixture = %v, error = %v, freed = %v", strings.Contains(body, "Native body"), err, freed)
			}
		})
	}
}
