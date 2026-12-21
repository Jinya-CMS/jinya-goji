package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"
	"jinya.de/goji/api/middleware"
	"jinya.de/goji/database"
)

func setupAPIHandlerPostgres(t *testing.T) {
	t.Helper()
	connectionString := os.Getenv("DATABASE_URL")
	if connectionString == "" {
		t.Skip("set DATABASE_URL to run PostgreSQL integration tests")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, connectionString)
	if err != nil {
		t.Fatalf("connect to PostgreSQL: %v", err)
	}
	if _, err := conn.Exec(ctx, "select pg_advisory_lock(hashtext('goji_test_integration'))"); err != nil {
		conn.Close(context.Background())
		t.Fatalf("acquire integration lock: %v", err)
	}
	schema := "goji_api_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	identifier := pgx.Identifier{schema}.Sanitize()
	created := false
	t.Cleanup(func() {
		if database.GetDbMap() != nil {
			if err := database.GetDbMap().Db.Close(); err != nil {
				t.Errorf("close database: %v", err)
			}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if created {
			if _, err := conn.Exec(ctx, "DROP SCHEMA "+identifier+" CASCADE"); err != nil {
				t.Errorf("drop test schema: %v", err)
			}
		}
		if err := conn.Close(ctx); err != nil {
			t.Errorf("close schema connection: %v", err)
		}
	})
	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+identifier); err != nil {
		t.Fatalf("create test schema: %v", err)
	}
	created = true
	if strings.HasPrefix(connectionString, "postgres://") || strings.HasPrefix(connectionString, "postgresql://") {
		u, err := url.Parse(connectionString)
		if err != nil {
			t.Fatal(err)
		}
		q := u.Query()
		q.Set("search_path", schema)
		u.RawQuery = q.Encode()
		connectionString = u.String()
	} else {
		connectionString += " search_path=" + schema
	}
	t.Setenv("DATABASE_URL", connectionString)
	database.SetupDatabase()
}

func apiHandlerCall(t *testing.T, handler http.HandlerFunc, artist *database.Artist, id, body string, status int) (w *httptest.ResponseRecorder) {
	t.Helper()
	defer func() {
		if recovered := recover(); recovered != nil {
			t.Errorf("handler panicked for id %q: %v", id, recovered)
		}
	}()
	r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
	r = mux.SetURLVars(r, map[string]string{"id": id})
	r = r.WithContext(context.WithValue(r.Context(), middleware.RequestArtistKey, artist))
	w = httptest.NewRecorder()
	handler(w, r)
	if w.Code != status {
		t.Errorf("status = %d, want %d; body = %s", w.Code, status, w.Body.String())
	}
	return w
}

func apiObject(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var result map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode object %q: %v", w.Body.String(), err)
	}
	return result
}

func TestAPIHandlerPostgres(t *testing.T) {
	setupAPIHandlerPostgres(t)
	artist := &database.Artist{Email: "api-handler@example.test", ArtistName: "API test", Enabled: true, Roles: []string{}}
	if err := artist.Create(); err != nil {
		t.Fatal(err)
	}

	t.Run("login without a known device", func(t *testing.T) {
		const password = "Valid-test-password-123"
		const code = "012345"
		if err := artist.SetPassword(password); err != nil {
			t.Fatal(err)
		}
		artist.TwoFactorToken = new(code)
		if err := artist.Update(); err != nil {
			t.Fatal(err)
		}

		request := httptest.NewRequest(http.MethodPost, "/api/login", strings.NewReader(fmt.Sprintf(
			`{"username":%q,"password":%q,"twoFactorCode":%q}`,
			artist.Email,
			password,
			code,
		)))
		response := httptest.NewRecorder()
		login(response, request)
		if response.Code != http.StatusOK {
			t.Fatalf("login status = %d, want %d; body = %s", response.Code, http.StatusOK, response.Body.String())
		}
	})

	for _, tt := range []struct {
		name                           string
		create, get, list, update, del http.HandlerFunc
		createBody, updateBody, field  string
		initial, changed               string
	}{
		{"category", createBlogCategory, getBlogCategoryById, getAllBlogCategories, updateBlogCategory, deleteBlogCategory, `{"name":"Category","description":"before"}`, `{"name":"Updated category","description":"after"}`, "name", "Category", "Updated category"},
		{"classic page", createClassicPage, getClassicPageById, getAllClassicPages, updateClassicPage, deleteClassicPage, `{"title":"Classic","content":"before"}`, `{"title":"Updated classic","content":"after"}`, "title", "Classic", "Updated classic"},
		{"modern page", createModernPage, getModernPageById, getAllModernPages, updateModernPage, deleteModernPage, `{"name":"Modern"}`, `{"name":"Updated modern"}`, "name", "Modern", "Updated modern"},
		{"gallery", createGallery, getGalleryById, getAllGalleries, updateGallery, deleteGallery, `{"name":"Gallery","orientation":"vertical","type":"masonry"}`, `{"name":"Updated gallery","orientation":"horizontal","type":"sequence"}`, "name", "Gallery", "Updated gallery"},
		{"menu", createMenu, getMenuById, getAllMenus, updateMenu, deleteMenu, `{"name":"Menu"}`, `{"name":"Updated menu"}`, "name", "Menu", "Updated menu"},
		{"folder", createFolder, nil, nil, updateFolder, deleteFolder, `{"name":"Folder"}`, `{"name":"Updated folder"}`, "name", "Folder", "Updated folder"},
		{"tag", createFileTag, nil, nil, updateFileTag, deleteFileTag, `{"name":"Tag","color":"#123456","emoji":"x"}`, `{"name":"Updated tag","color":"#abcdef","emoji":"y"}`, "name", "Tag", "Updated tag"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			created := apiHandlerCall(t, tt.create, artist, "", tt.createBody, http.StatusCreated)
			obj := apiObject(t, created)
			if obj[tt.field] != tt.initial {
				t.Errorf("created %s = %v, want %q", tt.field, obj[tt.field], tt.initial)
			}
			idValue, ok := obj["id"].(float64)
			if !ok || idValue <= 0 {
				t.Fatalf("created id = %v", obj["id"])
			}
			id := strconv.Itoa(int(idValue))
			if tt.get != nil {
				got := apiObject(t, apiHandlerCall(t, tt.get, artist, id, "", http.StatusOK))
				if got[tt.field] != tt.initial {
					t.Errorf("loaded %s = %v, want %q", tt.field, got[tt.field], tt.initial)
				}
			}
			if tt.list != nil {
				w := apiHandlerCall(t, tt.list, artist, "", "", http.StatusOK)
				var list []map[string]any
				if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil || len(list) == 0 {
					t.Errorf("list = %s, error = %v", w.Body.String(), err)
				}
			}
			apiHandlerCall(t, tt.update, artist, id, tt.updateBody, http.StatusNoContent)
			if tt.get != nil {
				got := apiObject(t, apiHandlerCall(t, tt.get, artist, id, "", http.StatusOK))
				if got[tt.field] != tt.changed {
					t.Errorf("updated %s = %v, want %q", tt.field, got[tt.field], tt.changed)
				}
			} else {
				var name string
				table := map[string]string{"tag": "file_tag", "folder": "folder"}[tt.name]
				if err := database.GetDbMap().Db.QueryRow("select name from "+table+" where id = $1", id).Scan(&name); err != nil || name != tt.changed {
					t.Errorf("persisted name = %q, error = %v; want %q", name, err, tt.changed)
				}
			}
			apiHandlerCall(t, tt.del, artist, id, "", http.StatusNoContent)
		})
	}

	t.Run("invalid IDs and missing rows", func(t *testing.T) {
		for _, tt := range []struct {
			name    string
			handler http.HandlerFunc
			body    string
		}{
			{"category get", getBlogCategoryById, ""}, {"category update", updateBlogCategory, `{}`}, {"category delete", deleteBlogCategory, ""}, {"category posts", getPostsByCategory, ""},
			{"classic get", getClassicPageById, ""}, {"classic update", updateClassicPage, `{}`}, {"classic delete", deleteClassicPage, ""},
			{"modern get", getModernPageById, ""}, {"modern update", updateModernPage, `{}`}, {"modern delete", deleteModernPage, ""}, {"modern sections", getModernPageSections, ""},
			{"gallery get", getGalleryById, ""}, {"gallery update", updateGallery, `{}`}, {"gallery delete", deleteGallery, ""}, {"gallery files", getGalleryFiles, ""},
			{"menu get", getMenuById, ""}, {"menu update", updateMenu, `{"name":"x"}`}, {"menu delete", deleteMenu, ""}, {"menu items", getMenuItems, ""},
			{"folder update", updateFolder, `{}`}, {"folder delete", deleteFolder, ""}, {"tag update", updateFileTag, `{}`}, {"tag delete", deleteFileTag, ""},
			{"post get", getBlogPostById, ""}, {"post update", updateBlogPost, `{}`}, {"post delete", deleteBlogPost, ""},
		} {
			t.Run(tt.name, func(t *testing.T) {
				apiHandlerCall(t, tt.handler, artist, "invalid", tt.body, http.StatusBadRequest)
				apiHandlerCall(t, tt.handler, artist, "999999999", tt.body, http.StatusNotFound)
			})
		}
	})

	t.Run("relationships and validation", func(t *testing.T) {
		apiHandlerCall(t, createBlogCategory, artist, "", `{"name":"Orphan","parentId":999999999}`, http.StatusConflict)
		apiHandlerCall(t, createFolder, artist, "", `{"name":"Orphan","parentId":999999999}`, http.StatusConflict)
		apiHandlerCall(t, createMenu, artist, "", `{"name":"Bad logo","logo":999999999}`, http.StatusConflict)
		apiHandlerCall(t, createBlogPost, artist, "", `{"title":"Post","slug":"post","categoryId":999999999}`, http.StatusConflict)
		apiHandlerCall(t, createBlogPost, artist, "", `{"title":"Post","slug":"post","headerImageId":999999999}`, http.StatusConflict)
		apiHandlerCall(t, createClassicPage, artist, "", `{"title":"missing content"}`, http.StatusBadRequest)
		apiHandlerCall(t, createModernPage, artist, "", `{}`, http.StatusBadRequest)
		apiHandlerCall(t, createGallery, artist, "", `{}`, http.StatusBadRequest)
		apiHandlerCall(t, createMenu, artist, "", `{}`, http.StatusBadRequest)
		apiHandlerCall(t, createFileTag, artist, "", `{"name":42}`, http.StatusBadRequest)
	})

	t.Run("modern page sections", func(t *testing.T) {
		obj := apiObject(t, apiHandlerCall(t, createModernPage, artist, "", `{"name":"Sections"}`, http.StatusCreated))
		id := fmt.Sprint(int(obj["id"].(float64)))
		apiHandlerCall(t, updateModernPageSections, artist, id, `{`, http.StatusBadRequest)
		apiHandlerCall(t, updateModernPageSections, artist, id, `[{"type":"html"}]`, http.StatusBadRequest)
		apiHandlerCall(t, updateModernPageSections, artist, id, `[{"type":"gallery","gallery":999999999}]`, http.StatusConflict)
		apiHandlerCall(t, updateModernPageSections, artist, id, `[{"type":"html","html":"<p>hello</p>","link":"/target"}]`, http.StatusNoContent)
		w := apiHandlerCall(t, getModernPageSections, artist, id, "", http.StatusOK)
		if !strings.Contains(w.Body.String(), "hello") {
			t.Errorf("sections missing content: %s", w.Body.String())
		}
		apiHandlerCall(t, updateModernPageSections, artist, id, `[]`, http.StatusNoContent)
	})

	t.Run("blog post and sections", func(t *testing.T) {
		created := apiObject(t, apiHandlerCall(t, createBlogPost, artist, "", `{"title":"A post","slug":"a-post"}`, http.StatusCreated))
		id := fmt.Sprint(int(created["id"].(float64)))
		if created["title"] != "A post" || created["slug"] != "a-post" {
			t.Errorf("created post = %v", created)
		}
		apiHandlerCall(t, createBlogPost, artist, "", `{"title":"A post","slug":"another-post"}`, http.StatusConflict)
		apiHandlerCall(t, createBlogPost, artist, "", `{"title":"missing slug"}`, http.StatusBadRequest)
		apiHandlerCall(t, updateBlogPost, artist, id, `{"title":"Changed post","slug":"changed-post"}`, http.StatusNoContent)
		got := apiObject(t, apiHandlerCall(t, getBlogPostById, artist, id, "", http.StatusOK))
		if got["title"] != "Changed post" || got["slug"] != "changed-post" {
			t.Errorf("updated post = %v", got)
		}
		w := apiHandlerCall(t, getAllBlogPosts, artist, "", "", http.StatusOK)
		if !strings.Contains(w.Body.String(), "Changed post") {
			t.Errorf("post missing from list: %s", w.Body.String())
		}
		apiHandlerCall(t, updateBlogPostSections, artist, id, `{`, http.StatusBadRequest)
		apiHandlerCall(t, updateBlogPostSections, artist, id, `[{"type":"html"}]`, http.StatusBadRequest)
		apiHandlerCall(t, updateBlogPostSections, artist, id, `[{"type":"html","html":"post section","link":"/next"}]`, http.StatusNoContent)
		w = apiHandlerCall(t, getBlogPostSections, artist, id, "", http.StatusOK)
		if !strings.Contains(w.Body.String(), "post section") {
			t.Errorf("post sections = %s", w.Body.String())
		}
		apiHandlerCall(t, updateBlogPostSections, artist, id, `[]`, http.StatusNoContent)
		apiHandlerCall(t, deleteBlogPost, artist, id, "", http.StatusNoContent)
	})

	t.Run("menu items", func(t *testing.T) {
		created := apiObject(t, apiHandlerCall(t, createMenu, artist, "", `{"name":"Menu with items"}`, http.StatusCreated))
		id := fmt.Sprint(int(created["id"].(float64)))
		apiHandlerCall(t, updateMenuItems, artist, id, `{`, http.StatusBadRequest)
		apiHandlerCall(t, updateMenuItems, artist, id, `[{"title":"Bad","route":"/","galleryId":999999999}]`, http.StatusConflict)
		apiHandlerCall(t, updateMenuItems, artist, id, `[{"title":"Home","route":"/","highlighted":true,"items":[{"title":"Child","route":"/child"}]}]`, http.StatusNoContent)
		w := apiHandlerCall(t, getMenuItems, artist, id, "", http.StatusOK)
		var items []struct {
			Title       string `json:"title"`
			Highlighted bool   `json:"highlighted"`
			Items       []struct {
				Title string `json:"title"`
			} `json:"items"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &items); err != nil {
			t.Fatalf("decode menu items: %v", err)
		}
		if len(items) != 1 || items[0].Title != "Home" || !items[0].Highlighted || len(items[0].Items) != 1 || items[0].Items[0].Title != "Child" {
			t.Errorf("menu items = %+v", items)
		}
		apiHandlerCall(t, updateMenuItems, artist, id, `[]`, http.StatusNoContent)
	})

	t.Run("media and artist", func(t *testing.T) {
		media := apiObject(t, apiHandlerCall(t, getMedia, artist, "", "", http.StatusOK))
		for _, key := range []string{"files", "folders", "tags"} {
			if _, ok := media[key]; !ok {
				t.Errorf("media missing %s: %v", key, media)
			}
		}
		w := apiHandlerCall(t, getAllArtists, artist, "", "", http.StatusOK)
		if !strings.Contains(w.Body.String(), artist.Email) {
			t.Errorf("artists = %s", w.Body.String())
		}
		got := apiObject(t, apiHandlerCall(t, getArtistById, artist, strconv.Itoa(artist.Id), "", http.StatusOK))
		if got["email"] != artist.Email {
			t.Errorf("artist = %v", got)
		}
		if _, ok := got["password"]; ok {
			t.Error("artist response exposed password")
		}
		apiHandlerCall(t, getArtistById, artist, "invalid", "", http.StatusBadRequest)
	})

	t.Run("configuration", func(t *testing.T) {
		apiHandlerCall(t, updateConfiguration, artist, "", `{`, http.StatusBadRequest)
		apiHandlerCall(t, updateConfiguration, artist, "", `{"mailer":{"host":"mail.example.test","port":2525,"password":"secret"},"jinya":{"api_key_expiry":123,"ip_database_url":"https://example.test/db"}}`, http.StatusNoContent)
		got := apiObject(t, apiHandlerCall(t, getConfiguration, artist, "", "", http.StatusOK))
		mailer := got["mailer"].(map[string]any)
		if mailer["host"] != "mail.example.test" || mailer["port"] != float64(2525) {
			t.Errorf("mailer = %v", mailer)
		}
		if _, ok := mailer["password"]; ok {
			t.Error("configuration exposed mail password")
		}
	})
}
