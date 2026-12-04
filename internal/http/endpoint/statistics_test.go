package endpoint

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/containeroo/garage-webui/internal/application/objects"
	"github.com/containeroo/garage-webui/internal/credential"
	"github.com/containeroo/garage-webui/internal/http/auth"
	"github.com/containeroo/garage-webui/internal/http/middleware"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// statisticsHandler uses the same scoped, fake signer as the search endpoint tests.
func statisticsHandler(reader objects.ListingReader) http.HandlerFunc {
	service := objects.New(searchBucketResolver{}, searchStreamSigner{})
	handler := FolderStatistics(searchStreamServices{service: service}, reader)
	return func(w http.ResponseWriter, r *http.Request) {
		id := auth.Identity{Credential: auth.Credential{Kind: credential.S3}}
		handler(w, middleware.WithIdentity(r, id))
	}
}

// TestFolderStatisticsHTTP streams incremental metadata without listing object keys.
func TestFolderStatisticsHTTP(t *testing.T) {
	t.Parallel()
	t.Run("progress and completion", func(t *testing.T) {
		t.Parallel()
		reader := &searchStreamReader{read: func(_ context.Context, call int) (objects.ListingPage, error) {
			if call == 1 {
				return objects.ListingPage{Items: []objects.ObjectMetadata{{Key: "dir/a.txt", Size: 7, Modified: "2026-12-01T00:00:00Z"}}, NextToken: "second"}, nil
			}
			return objects.ListingPage{Items: []objects.ObjectMetadata{{Key: "dir/b.txt", Size: 13, Modified: "2026-12-03T00:00:00Z"}}}, nil
		}}
		recorder := httptest.NewRecorder()
		statisticsHandler(reader)(recorder, httptest.NewRequest(http.MethodPost, "/api/objects/statistics", strings.NewReader(`{"bucketId":"bucket","prefix":"dir/"}`)))
		require.Equal(t, http.StatusOK, recorder.Code)
		assert.Contains(t, recorder.Header().Get("Content-Type"), "application/x-ndjson")
		lines := bufio.NewScanner(strings.NewReader(recorder.Body.String()))
		var events []map[string]any
		for lines.Scan() {
			var event map[string]any
			require.NoError(t, json.Unmarshal(lines.Bytes(), &event))
			events = append(events, event)
			assert.NotContains(t, event, "items")
			assert.NotContains(t, event, "key")
		}
		require.NoError(t, lines.Err())
		require.Len(t, events, 3)
		assert.Equal(t, "progress", events[0]["type"])
		assert.Equal(t, float64(7), events[0]["bytes"])
		assert.Equal(t, float64(20), events[1]["bytes"])
		assert.Equal(t, float64(2), events[1]["objects"])
		assert.Equal(t, "2026-12-03T00:00:00Z", events[1]["lastModified"])
		assert.Equal(t, "done", events[2]["type"])
	})
	t.Run("invalid input before streaming", func(t *testing.T) {
		t.Parallel()
		for _, input := range []string{`{"bucketId":"bucket","prefix":"../"}`, `{"bucketId":"bucket","prefix":"dir/","extra":true}`, `{"bucketId":"bucket","prefix":"dir/"} {}`} {
			recorder := httptest.NewRecorder()
			statisticsHandler(nil)(recorder, httptest.NewRequest(http.MethodPost, "/api/objects/statistics", strings.NewReader(input)))
			assert.Equal(t, http.StatusBadRequest, recorder.Code)
		}
	})
	t.Run("opaque upstream errors", func(t *testing.T) {
		t.Parallel()
		reader := &searchStreamReader{read: func(context.Context, int) (objects.ListingPage, error) {
			return objects.ListingPage{}, errors.New("internal secret")
		}}
		recorder := httptest.NewRecorder()
		statisticsHandler(reader)(recorder, httptest.NewRequest(http.MethodPost, "/api/objects/statistics", strings.NewReader(`{"bucketId":"bucket","prefix":"dir/"}`)))
		assert.Equal(t, http.StatusBadGateway, recorder.Code)
		assert.NotContains(t, recorder.Body.String(), "internal secret")
	})
}
