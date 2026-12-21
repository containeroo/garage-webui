package bootstrap

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/containeroo/garage-webui/internal/cli"
	"github.com/containeroo/garage-webui/internal/database"
	"github.com/containeroo/garage-webui/web"
	themes "github.com/containeroo/themekit"
	"github.com/containeroo/tinyflags"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestThemeStartupValidation(t *testing.T) {
	t.Parallel()

	t.Run("missing default theme", func(t *testing.T) {
		t.Parallel()
		app, err := New(t.Context(), cli.Flags{}, slog.Default(), web.Assets, fstest.MapFS{})
		require.ErrorContains(t, err, "default theme \"Light\" missing")
		assert.Nil(t, app)
	})

	t.Run("invalid custom theme", func(t *testing.T) {
		t.Parallel()
		directory := t.TempDir()
		require.NoError(t, os.WriteFile(filepath.Join(directory, "Broken.yaml"), []byte("invalid: ["), 0o600))
		app, err := New(t.Context(), cli.Flags{ThemeDirectory: directory}, slog.Default(), web.Assets, themes.Files)
		require.ErrorContains(t, err, "parse theme Broken.yaml")
		assert.Nil(t, app)
	})
}

func TestDatabaseOwnership(t *testing.T) {
	t.Parallel()

	t.Run("shutdown", func(t *testing.T) {
		t.Parallel()

		cfg := cli.Flags{
			Database:      database.Config{URL: tinyflags.NewSecret("sqlite:" + filepath.Join(t.TempDir(), "console.db"))},
			GarageURL:     "http://garage.example:3903",
			SessionSecret: tinyflags.NewSecret("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="),
			S3Region:      "garage",
		}
		cfg.Server.PublicURL = "http://console.example"

		app, err := New(t.Context(), cfg, slog.Default(), web.Assets, themes.Files)

		require.NoError(t, err)
		t.Cleanup(app.Close)
		t.Run("/healthz", func(t *testing.T) {
			// Run before closing the shared application.

			path := "/healthz"
			response := httptest.NewRecorder()
			app.Management().ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			assert.Equal(t, http.StatusOK, response.Code)
		})

		t.Run("/readyz", func(t *testing.T) {
			// Run before closing the shared application.

			path := "/readyz"
			response := httptest.NewRecorder()
			app.Management().ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			assert.Equal(t, http.StatusOK, response.Code)
		})
		app.Close()

		// Both failed startup and normal shutdown must release the SQLite process lock.
		reopened, err := database.Open(context.Background(), cfg.Database, slog.Default())
		require.NoError(t, err)
		reopened.Close()
	})

	t.Run("authentication initialization fails", func(t *testing.T) {
		t.Parallel()

		cfg := cli.Flags{
			Database:      database.Config{URL: tinyflags.NewSecret("sqlite:" + filepath.Join(t.TempDir(), "console.db"))},
			GarageURL:     "http://garage.example:3903",
			SessionSecret: tinyflags.NewSecret("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="),
			S3Region:      "garage",
		}
		cfg.Server.PublicURL = "http://console.example"

		cfg.SessionSecret = tinyflags.NewSecret("invalid")

		app, err := New(t.Context(), cfg, slog.Default(), web.Assets, themes.Files)

		require.Error(t, err)
		assert.Nil(t, app)

		// Both failed startup and normal shutdown must release the SQLite process lock.
		reopened, err := database.Open(context.Background(), cfg.Database, slog.Default())
		require.NoError(t, err)
		reopened.Close()
	})

	t.Run("S3 validation fails", func(t *testing.T) {
		t.Parallel()

		cfg := cli.Flags{
			Database:      database.Config{URL: tinyflags.NewSecret("sqlite:" + filepath.Join(t.TempDir(), "console.db"))},
			GarageURL:     "http://garage.example:3903",
			SessionSecret: tinyflags.NewSecret("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="),
			S3Region:      "garage",
		}
		cfg.Server.PublicURL = "http://console.example"

		cfg.S3PublicURL = "invalid"

		app, err := New(t.Context(), cfg, slog.Default(), web.Assets, themes.Files)

		require.Error(t, err)
		assert.Nil(t, app)

		// Both failed startup and normal shutdown must release the SQLite process lock.
		reopened, err := database.Open(context.Background(), cfg.Database, slog.Default())
		require.NoError(t, err)
		reopened.Close()
	})
}
