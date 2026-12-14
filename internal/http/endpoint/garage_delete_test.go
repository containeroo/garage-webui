package endpoint

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/containeroo/garage-webui/internal/application/buckets"
	"github.com/containeroo/garage-webui/internal/credential"
	"github.com/containeroo/garage-webui/internal/http/auth"
	"github.com/containeroo/garage-webui/internal/http/middleware"
	"github.com/stretchr/testify/assert"
)

// nonemptyBucketServices simulates the application's bucket deletion preflight.
type nonemptyBucketServices struct{ ObjectServices }

// DeleteBucket refuses to remove the bucket while it contains objects.
func (nonemptyBucketServices) DeleteBucket(context.Context, auth.Identity, string) (int, []byte, error) {
	return http.StatusConflict, nil, buckets.ErrBucketNotEmpty
}

// TestGarageDeleteBucketConflict explains what to do when the bucket is not empty.
func TestGarageDeleteBucketConflict(t *testing.T) {
	t.Parallel()

	request := httptest.NewRequest(http.MethodPost, "/api/garage/DeleteBucket?id=bucket", strings.NewReader("{}"))
	request.SetPathValue("operation", "DeleteBucket")
	identity := auth.Identity{
		Credential: auth.Credential{Kind: credential.Admin},
		Scope:      []string{"*"},
	}

	response := httptest.NewRecorder()
	handler := GarageRequest(nil, nonemptyBucketServices{}, slog.Default())
	handler.ServeHTTP(response, middleware.WithIdentity(request, identity))

	assert.Equal(t, http.StatusConflict, response.Code)
	assert.Contains(t, response.Body.String(), "bucket contains objects or incomplete uploads")
	assert.Contains(t, response.Body.String(), "wait for background operations")
}
