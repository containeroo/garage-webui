package endpoint

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/containeroo/garage-webui/internal/application/objects"
	"github.com/containeroo/garage-webui/internal/credential"
	"github.com/containeroo/garage-webui/internal/http/auth"
	"github.com/containeroo/garage-webui/internal/http/middleware"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// searchBucketResolver resolves the test bucket without external Garage services.
type searchBucketResolver struct{}

// ResolveBucket supplies the same bucket identifier and S3 alias to the test signer.
func (searchBucketResolver) ResolveBucket(_ context.Context, bucket string) (string, string, error) {
	return bucket, bucket, nil
}

// searchStreamSigner overrides only the listing operation used by recursive search.
type searchStreamSigner struct{ objects.Signer }

// ListPrefixURL returns a stable test URL while exercising real object request validation.
func (searchStreamSigner) ListPrefixURL(_ context.Context, _, _, _, _ string, _ bool, _ int, _ time.Time) (string, error) {
	return "http://example.invalid/list", nil
}

// searchStreamServices exposes the test object service without implementing unrelated endpoints.
type searchStreamServices struct {
	ObjectServices
	service *objects.Service
}

// ForIdentity supplies the tested service for an authenticated request.
func (s searchStreamServices) ForIdentity(auth.Identity) (*objects.Service, error) {
	return s.service, nil
}

// searchStreamReader simulates multiple S3 listing pages.
type searchStreamReader struct {
	read  func(context.Context, int) (objects.ListingPage, error)
	calls int
}

// List returns the next simulated listing page.
func (r *searchStreamReader) List(ctx context.Context, _ string) (objects.ListingPage, error) {
	r.calls++
	return r.read(ctx, r.calls)
}

// searchHandler creates an authenticated streaming handler using a bounded fake S3 reader.
func searchHandler(reader objects.ListingReader) http.HandlerFunc {
	service := objects.New(searchBucketResolver{}, searchStreamSigner{})
	endpoint := SearchObjects(searchStreamServices{service: service}, reader)
	return func(w http.ResponseWriter, r *http.Request) {
		id := auth.Identity{Credential: auth.Credential{Kind: credential.S3}}
		endpoint(w, middleware.WithIdentity(r, id))
	}
}

// TestSearchStreamHTTP reports distinct batch and completion events as NDJSON.
func TestSearchStreamHTTP(t *testing.T) {
	t.Parallel()

	t.Run("flushes first matching page while the next S3 page is pending", func(t *testing.T) {
		t.Parallel()

		release := make(chan struct{})
		var once sync.Once
		reader := &searchStreamReader{read: func(ctx context.Context, call int) (objects.ListingPage, error) {
			if call == 1 {
				return objects.ListingPage{
					Items:     []objects.ObjectMetadata{{Key: "nested/REPORT.txt", Size: 42}},
					NextToken: "page-two",
				}, nil
			}
			select {
			case <-release:
				return objects.ListingPage{Items: []objects.ObjectMetadata{{Key: "nested/other.txt"}}}, nil
			case <-ctx.Done():
				return objects.ListingPage{}, ctx.Err()
			}
		}}
		server := httptest.NewServer(searchHandler(reader))
		defer server.Close()
		defer once.Do(func() { close(release) })

		client := &http.Client{Timeout: 5 * time.Second}
		response, err := client.Post(server.URL, "application/json", strings.NewReader(`{"bucketId":"bucket","query":"report"}`))
		require.NoError(t, err)
		defer response.Body.Close() // nolint:errcheck
		require.Equal(t, http.StatusOK, response.StatusCode)
		assert.Contains(t, response.Header.Get("Content-Type"), "application/x-ndjson")

		lines := bufio.NewScanner(response.Body)
		require.True(t, lines.Scan(), "first page should flush before the next page finishes")
		var first struct {
			Type    string `json:"type"`
			Scanned int    `json:"scanned"`
			Items   []struct {
				Key string `json:"key"`
			} `json:"items"`
		}
		require.NoError(t, json.Unmarshal(lines.Bytes(), &first))
		assert.Equal(t, "batch", first.Type)
		assert.Equal(t, 1, first.Scanned)
		require.Len(t, first.Items, 1)
		assert.Equal(t, "nested/REPORT.txt", first.Items[0].Key)

		once.Do(func() { close(release) })
		require.True(t, lines.Scan())
		assert.Contains(t, lines.Text(), `"type":"batch"`)
		require.True(t, lines.Scan())
		assert.Contains(t, lines.Text(), `"type":"done"`)
		require.False(t, lines.Scan())
		require.NoError(t, lines.Err())
	})

	t.Run("returns a normal problem before streaming when Garage cannot list", func(t *testing.T) {
		t.Parallel()

		reader := &searchStreamReader{read: func(context.Context, int) (objects.ListingPage, error) {
			return objects.ListingPage{}, errors.New("private S3 failure")
		}}
		recorder := httptest.NewRecorder()
		searchHandler(reader)(recorder, httptest.NewRequest(http.MethodPost, "/api/objects/search", strings.NewReader(`{"bucketId":"bucket","query":"report"}`)))
		assert.Equal(t, http.StatusBadGateway, recorder.Code)
		assert.Contains(t, recorder.Body.String(), "cannot search objects")
		assert.NotContains(t, recorder.Body.String(), "private S3 failure")
	})

	t.Run("returns a streamed error after an earlier successful page", func(t *testing.T) {
		t.Parallel()

		reader := &searchStreamReader{read: func(_ context.Context, call int) (objects.ListingPage, error) {
			if call == 1 {
				return objects.ListingPage{NextToken: "second", Items: []objects.ObjectMetadata{{Key: "report.txt"}}}, nil
			}
			return objects.ListingPage{}, io.ErrUnexpectedEOF
		}}
		recorder := httptest.NewRecorder()
		searchHandler(reader)(recorder, httptest.NewRequest(http.MethodPost, "/api/objects/search", strings.NewReader(`{"bucketId":"bucket","query":"report"}`)))
		assert.Equal(t, http.StatusOK, recorder.Code)
		assert.Contains(t, recorder.Body.String(), `"type":"batch"`)
		assert.Contains(t, recorder.Body.String(), `"type":"error"`)
		assert.NotContains(t, recorder.Body.String(), `"type":"done"`)
	})
}
