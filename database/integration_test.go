package database_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"jinya.de/goji/api/middleware"
	"jinya.de/goji/auth"
	"jinya.de/goji/configuration"
	"jinya.de/goji/database"
	"jinya.de/goji/database/migrations"
)

func setupDatabase(t *testing.T) {
	t.Helper()
	connectionString := os.Getenv("DATABASE_URL")
	if connectionString == "" {
		t.Skip("set DATABASE_URL to run PostgreSQL integration tests")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, connectionString)
	if err != nil {
		t.Fatalf("connect to PostgreSQL: %v", err)
	}
	if _, err := conn.Exec(ctx, "select pg_advisory_lock(hashtext('goji_test_integration'))"); err != nil {
		conn.Close(context.Background())
		t.Fatalf("lock test database: %v", err)
	}
	schema := "goji_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	identifier := pgx.Identifier{schema}.Sanitize()
	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+identifier); err != nil {
		conn.Close(context.Background())
		t.Fatalf("create test schema: %v", err)
	}
	t.Cleanup(func() {
		if database.GetDbMap() != nil {
			if err := database.GetDbMap().Db.Close(); err != nil {
				t.Errorf("close database: %v", err)
			}
			database.ResetDatabaseForTests()
		}
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if _, err := conn.Exec(ctx, "DROP SCHEMA "+identifier+" CASCADE"); err != nil {
			t.Errorf("drop test schema: %v", err)
		}
		if err := conn.Close(ctx); err != nil {
			t.Errorf("close schema connection: %v", err)
		}
	})
	if strings.HasPrefix(connectionString, "postgres://") || strings.HasPrefix(connectionString, "postgresql://") {
		u, err := url.Parse(connectionString)
		if err != nil {
			t.Fatal(err)
		}
		query := u.Query()
		query.Set("search_path", schema)
		u.RawQuery = query.Encode()
		connectionString = u.String()
	} else {
		connectionString += " search_path=" + schema
	}
	t.Setenv("DATABASE_URL", connectionString)
	database.SetupDatabase()
}

func TestPostgresIntegration(t *testing.T) {
	setupDatabase(t)
	db := database.GetDbMap()
	if !migrations.CheckMigration(db, "Migrate202609160005convertTimestampToDate") {
		t.Fatal("timestamp migration not recorded")
	}
	migrations.Migrate202609160005convertTimestampToDate(db)
	var columnType string
	if err := db.Db.QueryRow(`select data_type from information_schema.columns where table_schema = current_schema() and table_name = 'analytics' and column_name = 'timestamp'`).Scan(&columnType); err != nil || columnType != "date" {
		t.Fatalf("analytics timestamp type = %q, error = %v", columnType, err)
	}

	artist := &database.Artist{Email: "artist@example.test", ArtistName: "Artist", Enabled: true, Roles: []string{auth.RoleWriter}}
	if err := artist.SetPassword("old password"); err != nil {
		t.Fatal(err)
	}
	if err := artist.Create(); err != nil {
		t.Fatal(err)
	}
	found, err := database.FindArtistByEmail(artist.Email)
	if err != nil || found == nil || found.Id != artist.Id || !reflect.DeepEqual(found.Roles, artist.Roles) {
		t.Fatalf("artist lookup = %+v, error = %v", found, err)
	}
	if err := (&database.Artist{Email: artist.Email, Roles: []string{}}).Create(); err == nil {
		t.Fatal("duplicate email accepted")
	}

	t.Run("configuration", func(t *testing.T) {
		t.Setenv("SITE_TITLE", "environment")
		value := "database"
		if err := configuration.SetString("site", "title", &value); err != nil {
			t.Fatal(err)
		}
		if got := configuration.GetString("site", "title", "fallback"); got != value {
			t.Fatalf("configuration = %q", got)
		}
		if err := configuration.SetString("site", "title", nil); err != nil {
			t.Fatal(err)
		}
		if got := configuration.GetString("site", "title", "fallback"); got != "environment" {
			t.Fatalf("environment fallback = %q", got)
		}
		if err := configuration.SetInteger("site", "limit", 42); err != nil {
			t.Fatal(err)
		}
		if got := configuration.GetInteger("site", "limit", 0); got != 42 {
			t.Fatalf("integer = %d", got)
		}
	})

	t.Run("categories and folders", func(t *testing.T) {
		parent := &database.BlogCategory{Name: "Parent"}
		if err := parent.Create(); err != nil {
			t.Fatal(err)
		}
		child := &database.BlogCategory{Name: "Child", ParentId: &parent.Id}
		if err := child.Create(); err != nil {
			t.Fatal(err)
		}
		child.Name = "Updated"
		if err := child.Update(); err != nil {
			t.Fatal(err)
		}
		found, err := database.FindBlogCategoryById(child.Id)
		if err != nil || found == nil || found.Name != "Updated" {
			t.Fatalf("category = %+v, error = %v", found, err)
		}
		foundParent, err := found.GetParent()
		if err != nil || foundParent == nil || foundParent.Id != parent.Id {
			t.Fatalf("parent = %+v, error = %v", foundParent, err)
		}
		folder := &database.Folder{Name: "root"}
		if err := folder.Create(); err != nil {
			t.Fatal(err)
		}
		nested := &database.Folder{Name: "nested", ParentId: &folder.Id}
		if err := nested.Create(); err != nil {
			t.Fatal(err)
		}
		children, err := folder.GetFolders()
		if err != nil || len(children) != 1 || children[0].Id != nested.Id {
			t.Fatalf("child folders = %+v, error = %v", children, err)
		}
		if err := child.Delete(); err != nil {
			t.Fatal(err)
		}
		deleted, err := database.FindBlogCategoryById(child.Id)
		if err != nil || deleted != nil {
			t.Fatalf("deleted category = %+v, error = %v", deleted, err)
		}
	})

	t.Run("media and content", func(t *testing.T) {
		tag := &database.FileTag{Name: "photo", Color: "blue", Emoji: "camera"}
		if err := tag.Create(); err != nil {
			t.Fatal(err)
		}
		file := &database.File{CreatorId: artist.Id, UpdatedById: artist.Id, Name: "photo.jpg", Path: "/photo.jpg", Type: "image/jpeg"}
		if err := file.Create([]database.FileTag{*tag}); err != nil {
			t.Fatal(err)
		}
		tags, err := file.GetTags()
		if err != nil || len(tags) != 1 || tags[0].Id != tag.Id || !database.FilePathExists(file.Path) {
			t.Fatalf("file tags = %+v, error = %v", tags, err)
		}
		if err := file.Tag([]database.FileTag{*tag, *tag}); err == nil {
			t.Fatal("duplicate tags accepted")
		}
		tags, err = file.GetTags()
		if err != nil || len(tags) != 1 || tags[0].Id != tag.Id {
			t.Fatalf("tag transaction was not rolled back: %+v, %v", tags, err)
		}
		if err := file.Tag(nil); err != nil {
			t.Fatal(err)
		}
		tags, err = file.GetTags()
		if err != nil || len(tags) != 0 {
			t.Fatalf("tags not removed: %+v, %v", tags, err)
		}
		upload := &database.UploadingFile{Id: "upload-1", FileId: file.Id}
		if err := upload.Create(); err != nil {
			t.Fatal(err)
		}
		for i := 1; i >= 0; i-- {
			chunk := &database.UploadingFileChunk{UploadingFileId: upload.Id, ChunkPath: "/chunk", ChunkPosition: i}
			if err := chunk.Create(); err != nil {
				t.Fatal(err)
			}
		}
		chunks, err := upload.GetChunks()
		if err != nil || len(chunks) != 2 || chunks[0].ChunkPosition != 0 || chunks[1].ChunkPosition != 1 {
			t.Fatalf("upload chunks = %+v, error = %v", chunks, err)
		}
		foundUpload, err := database.FindUploadingFileByFile(file.Id)
		if err != nil || foundUpload == nil || foundUpload.Id != upload.Id {
			t.Fatalf("upload = %+v, error = %v", foundUpload, err)
		}
		for _, chunk := range chunks {
			if err := chunk.Delete(); err != nil {
				t.Fatal(err)
			}
		}
		if err := upload.Delete(); err != nil {
			t.Fatal(err)
		}

		page := &database.ModernPage{Name: "Modern", CreatorId: artist.Id, UpdatedById: artist.Id}
		if err := page.Create(); err != nil {
			t.Fatal(err)
		}
		sections := []database.ModernPageSection{{Html: new("first")}, {FileId: &file.Id}}
		if err := page.ReplaceSections(sections); err != nil {
			t.Fatal(err)
		}
		gotSections, err := page.GetSections()
		if err != nil || len(gotSections) != 2 || gotSections[0].Position != 0 || gotSections[0].Html == nil || *gotSections[0].Html != "first" || gotSections[1].FileId == nil || *gotSections[1].FileId != file.Id {
			t.Fatalf("page sections = %+v, error = %v", gotSections, err)
		}
		pageJSON, err := json.Marshal(page)
		if err != nil || !strings.Contains(string(pageJSON), `"sectionCount":2`) {
			t.Fatalf("page JSON = %s, error = %v", pageJSON, err)
		}
		classic := &database.ClassicPage{Title: "Classic", Content: "Hello", CreatorId: artist.Id, UpdatedById: artist.Id}
		if err := classic.Create(); err != nil {
			t.Fatal(err)
		}
		classic.Content = "Updated"
		if err := classic.Update(); err != nil {
			t.Fatal(err)
		}
		foundClassic, err := database.FindClassicPageById(classic.Id)
		if err != nil || foundClassic == nil || foundClassic.Content != "Updated" {
			t.Fatalf("classic page = %+v, error = %v", foundClassic, err)
		}
		gallery := &database.Gallery{Name: "Gallery", Type: "grid", Orientation: "landscape", CreatorId: artist.Id, UpdatedById: artist.Id}
		if err := gallery.Create(); err != nil {
			t.Fatal(err)
		}
		foundGallery, err := database.FindGalleryById(gallery.Id)
		if err != nil || foundGallery == nil || foundGallery.Name != gallery.Name {
			t.Fatalf("gallery = %+v, error = %v", foundGallery, err)
		}
		post := &database.BlogPost{Title: "Post", Slug: "post", Public: true, CreatorId: artist.Id, UpdatedById: artist.Id, HeaderImageId: &file.Id}
		if err := post.Create(); err != nil {
			t.Fatal(err)
		}
		foundPost, err := database.FindBlogPostBySlug(post.Slug)
		if err != nil || foundPost == nil || foundPost.Id != post.Id {
			t.Fatalf("post = %+v, error = %v", foundPost, err)
		}
		postJSON, err := json.Marshal(post)
		if err != nil || !strings.Contains(string(postJSON), "photo.jpg") {
			t.Fatalf("post JSON = %s, error = %v", postJSON, err)
		}
	})

	t.Run("credentials and middleware", func(t *testing.T) {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		plainKey, key, err := database.NewApiKey(artist, r)
		if err != nil {
			t.Fatal(err)
		}
		if err := key.Create(); err != nil {
			t.Fatal(err)
		}
		got, err := database.FindApiKeyByKey(plainKey)
		if err != nil || got == nil || got.UserId != artist.Id {
			t.Fatalf("key lookup = %+v, error = %v", got, err)
		}
		handler := middleware.CheckAuthenticationAndRole(auth.RoleReader)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if middleware.GetUserFromRequest(r).Id != artist.Id {
				t.Error("wrong authenticated artist")
			}
			w.WriteHeader(http.StatusNoContent)
		}))
		r.Header.Set("Authorization", "Bearer "+plainKey)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, r)
		if response.Code != http.StatusNoContent {
			t.Fatalf("authorized response = %d: %s", response.Code, response.Body.String())
		}
		response = httptest.NewRecorder()
		middleware.CheckAuthenticationAndRole(auth.RoleAdmin)(handler).ServeHTTP(response, r)
		if response.Code != http.StatusForbidden {
			t.Fatalf("missing role response = %d", response.Code)
		}
		plainToken, token, err := database.NewApiToken("test", nil, artist)
		if err != nil {
			t.Fatal(err)
		}
		if err := token.Create(); err != nil {
			t.Fatal(err)
		}
		r.Header.Set("Authorization", "Bearer "+plainToken)
		response = httptest.NewRecorder()
		handler.ServeHTTP(response, r)
		if response.Code != http.StatusNoContent {
			t.Fatalf("token response = %d: %s", response.Code, response.Body.String())
		}
		deviceCode, device, err := database.NewKnownDevice(artist, r)
		if err != nil {
			t.Fatal(err)
		}
		if err := device.Create(); err != nil {
			t.Fatal(err)
		}
		storedDevice, err := database.FindKnownDeviceByKey(deviceCode)
		if err != nil || storedDevice == nil || storedDevice.Id != device.Id || !artist.ValidateDevice(device.DeviceKey) {
			t.Fatalf("device lookup = %+v, error = %v", storedDevice, err)
		}
		if err := artist.ChangePassword("wrong", "new password"); err == nil {
			t.Fatal("incorrect old password accepted")
		}
		if err := artist.ChangePassword("old password", "new password"); err != nil {
			t.Fatal(err)
		}
		if !artist.ValidatePassword("new password") || artist.ValidatePassword("old password") {
			t.Fatal("password was not updated")
		}
		got, err = database.FindApiKeyByKey(plainKey)
		if err != nil || got != nil {
			t.Fatalf("password change did not revoke key: %+v, %v", got, err)
		}
	})

	t.Run("theme and menu", func(t *testing.T) {
		theme := &database.Theme{Name: "integration", DisplayName: "Integration", Configuration: map[string]map[string]any{"general": {"enabled": true}}, Description: map[string]string{"en": "Test"}, ScssVariables: map[string]string{"color": "blue"}}
		if err := theme.Create(); err != nil {
			t.Fatal(err)
		}
		got, err := database.FindThemeByName(theme.Name)
		if err != nil || got == nil || got.Description["en"] != "Test" || got.ScssVariables["color"] != "blue" {
			t.Fatalf("theme = %+v, error = %v", got, err)
		}
		asset := &database.ThemeAsset{ThemeId: theme.Id, Name: "main.css", Path: "/main.css"}
		if err := asset.Create(); err != nil {
			t.Fatal(err)
		}
		foundAsset, err := database.FindThemeAssetByThemeAndName(theme.Name, asset.Name)
		if err != nil || foundAsset == nil || foundAsset.Path != asset.Path {
			t.Fatalf("asset = %+v, error = %v", foundAsset, err)
		}
		if err := asset.Delete(); err != nil {
			t.Fatal(err)
		}
		menu := &database.Menu{Name: "Navigation"}
		if err := menu.Create(); err != nil {
			t.Fatal(err)
		}
		items := []database.MenuItem{{MenuId: &menu.Id, Title: "Parent", Children: []database.MenuItem{{Title: "Child", Route: new("/child")}}}}
		if err := menu.ReplaceItems(items); err != nil {
			t.Fatal(err)
		}
		gotItems, err := menu.GetItems()
		if err != nil || len(gotItems) != 1 || gotItems[0].Title != "Parent" {
			t.Fatalf("menu items = %+v, error = %v", gotItems, err)
		}
		children, err := gotItems[0].GetItems()
		if err != nil || len(children) != 1 || children[0].Title != "Child" {
			t.Fatalf("menu child items = %+v, error = %v", children, err)
		}
		if err := menu.ReplaceItems(nil); err != nil {
			t.Fatal(err)
		}
		data, err := json.Marshal(menu)
		if err != nil || !strings.Contains(string(data), "Navigation") {
			t.Fatalf("menu JSON = %s, error = %v", data, err)
		}
		if err := menu.Delete(); err != nil {
			t.Fatal(err)
		}
	})
}
