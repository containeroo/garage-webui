package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/containeroo/garage-webui/internal/assembly"
	"github.com/containeroo/garage-webui/internal/garage/admin"
	"github.com/containeroo/garage-webui/internal/http/auth"
	"github.com/containeroo/garage-webui/internal/http/endpoint"
	"github.com/containeroo/garage-webui/internal/postgres"
	"github.com/containeroo/garage-webui/internal/sqlite"
	"github.com/containeroo/garage-webui/internal/storage"
	"github.com/containeroo/garage-webui/web"
	"github.com/containeroo/tinyflags"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSQLiteGarageCredentialFlow(t *testing.T) {
	t.Parallel()

	store, err := sqlite.Open(context.Background(), "sqlite:"+filepath.Join(t.TempDir(), "console.db"), slog.Default())
	require.NoError(t, err)
	defer store.Close()
	testGarageCredentialFlow(t, store)
}

func TestGarageCredentialFlow(t *testing.T) {
	t.Parallel()

	dsn := os.Getenv("GARAGE_WEBUI_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set GARAGE_WEBUI_TEST_DATABASE_URL for PostgreSQL integration tests")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	require.NoError(t, err)
	defer pool.Close()
	schema := pgx.Identifier{fmt.Sprintf("credential_test_%d", time.Now().UnixNano())}.Sanitize()
	_, err = pool.Exec(ctx, `
		CREATE SCHEMA
	`+schema)
	require.NoError(t, err)
	defer pool.Exec(ctx, `DROP SCHEMA `+schema+` CASCADE`) // nolint:errcheck
	config, err := pgxpool.ParseConfig(dsn)
	require.NoError(t, err)
	config.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, config)
	require.NoError(t, err)
	defer db.Close()
	store := postgres.New(db)
	require.NoError(t, store.Migrate(ctx, slog.Default()))
	testGarageCredentialFlow(t, store)
}

func testGarageCredentialFlow(t *testing.T, store storage.Store) {
	t.Helper()
	revoked := false
	scope := []string{string(admin.OpListBuckets), string(admin.OpListAdminTokens), string(admin.OpCreateAdminToken), string(admin.OpUpdateAdminToken), string(admin.OpDeleteAdminToken)}
	calls := []string{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if revoked || r.Header.Get("Authorization") != "Bearer private-admin" {
			w.WriteHeader(401)
			return
		}
		op := strings.TrimPrefix(r.URL.Path, "/v2/")
		calls = append(calls, op)
		w.Header().Set("Content-Type", "application/json")
		if op == string(admin.OpGetCurrentAdminTokenInfo) {
			json.NewEncoder(w).Encode(map[string]any{"name": "alice", "scope": scope}) // nolint:errcheck
			return
		}
		if op == string(admin.OpCreateAdminToken) {
			w.Write([]byte(`{"id":"new","name":"bob","scope":["ListBuckets"],"secretToken":"shown-once"}`)) // nolint:errcheck
			return
		}
		w.Write([]byte(`[]`)) // nolint:errcheck
	}))
	defer upstream.Close()
	s3server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.NotContains(t, r.Header.Get("Authorization"), "private-admin")
		if !strings.HasPrefix(r.URL.Query().Get("X-Amz-Credential"), "GKbucket/") {
			w.WriteHeader(403)
			return
		}
		assert.Empty(t, r.Header.Get("Cookie"), "browser session cookie leaked upstream")
		if r.URL.Path == "/allowed/file.txt" {
			if r.Method == http.MethodPut {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			w.Header().Set("ETag", "test-etag")
			w.Header().Set("Content-Type", "text/plain")
			if r.Header.Get("Range") == "bytes=0-3" {
				w.Header().Set("Content-Range", "bytes 0-3/8")
				w.WriteHeader(http.StatusPartialContent)
			}
			_, _ = w.Write([]byte("data"))
			return
		}
		w.Write([]byte(`<ListAllMyBucketsResult><Buckets><Bucket><Name>allowed</Name></Bucket></Buckets></ListAllMyBucketsResult>`)) // nolint:errcheck
	}))
	defer s3server.Close()
	authentication, err := auth.New(store, auth.Config{PublicURL: "http://console.example", GarageURL: upstream.URL, S3URL: s3server.URL, S3PublicURL: "https://browser-s3.example", Region: "garage", SessionSecret: tinyflags.NewSecret(base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{3}, 32)))})
	require.NoError(t, err)
	handler := New(Config{
		Authentication:  authentication,
		Objects:         assembly.New(authentication.Service, store, "http://console.example"),
		LoginLimiter:    store,
		S3Origin:        "https://browser-s3.example",
		PublicURL:       "http://console.example",
		Logger:          slog.Default(),
		Assets:          web.Assets,
		TransferOptions: endpoint.TransferOptions{ResponseHeaderTimeout: time.Second},
	}).Handler()
	call := func(method, path, body string, cookie *http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.RemoteAddr = "127.0.0.1:9000"
		r.Header.Set("Origin", "http://console.example")
		r.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	assert.Equal(t, 401, call("GET", "/api/garage/ListBuckets", "", nil).Code)
	assert.Equal(t, 400, call("POST", "/api/login", `{"username":"old","password":"old"}`, nil).Code)
	login := call("POST", "/api/login", `{"kind":"admin","token":"private-admin"}`, nil)
	require.Equal(t, 204, login.Code)
	cookie := login.Result().Cookies()[0]
	state := call("GET", "/api/session", "", cookie)
	assert.Contains(t, state.Body.String(), `"user":"alice"`)
	assert.NotContains(t, state.Body.String(), "private-admin")
	assert.Equal(t, 200, call("GET", "/api/garage/ListBuckets", "", cookie).Code)
	assert.Equal(t, 403, call("POST", "/api/garage/CreateBucket", `{}`, cookie).Code)
	assert.Equal(t, 200, call("POST", "/api/garage/CreateAdminToken", `{"name":"bob","scope":["ListBuckets"]}`, cookie).Code)
	assert.Contains(t, call("POST", "/api/garage/CreateAdminToken", `{}`, cookie).Body.String(), "shown-once")
	forged := httptest.NewRequest("POST", "/api/garage/CreateAdminToken", strings.NewReader(`{}`))
	forged.AddCookie(cookie)
	forged.Header.Set("Origin", "https://attacker.example")
	forged.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, forged)
	assert.Equal(t, 403, w.Code)
	scope = []string{string(admin.OpListBuckets)}
	assert.Equal(t, 403, call("GET", "/api/garage/ListAdminTokens", "", cookie).Code)
	revoked = true
	assert.Equal(t, 401, call("GET", "/api/garage/ListBuckets", "", cookie).Code)
	revoked = false
	assert.Equal(t, 204, call("POST", "/api/logout", `{}`, cookie).Code)
	assert.Equal(t, 401, call("GET", "/api/garage/ListBuckets", "", cookie).Code)
	login = call("POST", "/api/login", `{"kind":"s3","accessKeyId":"GKbucket","secretAccessKey":"s3-secret"}`, nil)
	require.Equal(t, 204, login.Code)
	cookie = login.Result().Cookies()[0]
	assert.Equal(t, 200, call("GET", "/api/garage/ListBuckets", "", cookie).Code)
	assert.Contains(t, call("GET", "/api/garage/ListBuckets", "", cookie).Body.String(), "allowed")
	t.Run("/api/garage/ListAdminTokens", func(t *testing.T) {
		path := "/api/garage/ListAdminTokens"
		assert.Equal(t, 403, call("GET", path, "", cookie).Code)
	})

	t.Run("/api/garage/ListKeys", func(t *testing.T) {
		path := "/api/garage/ListKeys"
		assert.Equal(t, 403, call("GET", path, "", cookie).Code)
	})

	t.Run("/api/garage/GetClusterStatus", func(t *testing.T) {
		path := "/api/garage/GetClusterStatus"
		assert.Equal(t, 403, call("GET", path, "", cookie).Code)
	})

	t.Run("/api/garage/GetBucketInfo?id=other", func(t *testing.T) {
		path := "/api/garage/GetBucketInfo?id=other"
		assert.Equal(t, 403, call("GET", path, "", cookie).Code)
	})
	assert.Equal(t, 200, call("GET", "/api/garage/GetBucketInfo?id=allowed", "", cookie).Code)
	assert.Equal(t, 400, call("POST", "/api/objects/presign", `{"bucketId":"other","action":"list"}`, cookie).Code)
	signed := call("POST", "/api/objects/presign", `{"bucketId":"allowed","action":"list"}`, cookie)
	assert.Equal(t, 200, signed.Code)
	assert.Contains(t, signed.Body.String(), "GKbucket")
	assert.Contains(t, signed.Body.String(), "https://browser-s3.example/")
	assert.NotContains(t, signed.Body.String(), s3server.URL)
	assert.NotContains(t, signed.Body.String(), "s3-secret")
	transferURL := func(input string) string { return "/api/objects/transfer?" + url.Values{"request": {input}}.Encode() }
	listing := call("GET", transferURL(`{"bucketId":"allowed","action":"list"}`), "", cookie)
	assert.Equal(t, 200, listing.Code)
	assert.Contains(t, listing.Body.String(), "allowed")
	assert.NotContains(t, listing.Body.String(), "X-Amz-Signature")
	assert.Equal(t, 400, call("GET", transferURL(`{"bucketId":"other","action":"list"}`), "", cookie).Code)
	assert.Equal(t, 400, call("GET", transferURL(`{"bucketId":"allowed","action":"delete","key":"file.txt"}`), "", cookie).Code)
	assert.Equal(t, 401, call("GET", transferURL(`{"bucketId":"allowed","action":"list"}`), "", nil).Code)
	assert.Equal(t, 403, call("PUT", transferURL(`{"bucketId":"allowed","action":"upload","key":"file.txt","size":4}`), "data", cookie).Code)
	assert.Equal(t, 400, call("PUT", transferURL(`{"bucketId":"allowed","action":"upload","key":"file.txt","size":5}`), "data", cookie).Code)
	request := httptest.NewRequest("GET", transferURL(`{"bucketId":"allowed","action":"download","key":"file.txt"}`), nil)
	request.AddCookie(cookie)
	request.Header.Set("Range", "bytes=0-3")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	require.Equal(t, 206, response.Code)
	assert.Equal(t, "bytes 0-3/8", response.Header().Get("Content-Range"))
	assert.Equal(t, "test-etag", response.Header().Get("ETag"))
	assert.Contains(t, response.Header().Get("Content-Security-Policy"), "sandbox")
	assert.Equal(t, "data", response.Body.String())
	request = httptest.NewRequest("PUT", transferURL(`{"bucketId":"allowed","action":"upload","key":"file.txt","size":4}`), strings.NewReader("data"))
	request.AddCookie(cookie)
	request.Header.Set("Origin", "https://untrusted.example")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	assert.Equal(t, 403, response.Code)

	t.Run("/api/users", func(t *testing.T) {
		path := "/api/users"
		r := call("GET", path, "", cookie)
		assert.Equal(t, 404, r.Code)
	})

	t.Run("/api/groups", func(t *testing.T) {
		path := "/api/groups"
		r := call("GET", path, "", cookie)
		assert.Equal(t, 404, r.Code)
	})

	t.Run("/api/registration", func(t *testing.T) {
		path := "/api/registration"
		r := call("GET", path, "", cookie)
		assert.Equal(t, 404, r.Code)
	})

	t.Run("/auth/login", func(t *testing.T) {
		path := "/auth/login"
		r := call("GET", path, "", cookie)
		assert.Equal(t, 404, r.Code)
	})
}
