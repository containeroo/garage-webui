package endpoint

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/containeroo/garage-webui/internal/application/objects"
	"github.com/containeroo/garage-webui/internal/objectaction"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestObjectRequestToRequest preserves all public object operation fields without exposing search page sizing.
func TestObjectRequestToRequest(t *testing.T) {
	t.Parallel()

	t.Run("all object operation fields", func(t *testing.T) {
		t.Parallel()

		input := objectRequest{
			BucketID:     "bucket",
			Action:       objectaction.MultipartCopyPart,
			Key:          "folder/destination.txt",
			Continuation: "next",
			Prefix:       "folder/",
			Recursive:    true,
			SourceKey:    "folder/source.txt",
			UploadID:     "upload-id",
			PartNumber:   3,
			RangeStart:   100,
			RangeEnd:     200,
		}

		assert.Equal(t, objects.Request{
			BucketID:     input.BucketID,
			Action:       input.Action,
			Key:          input.Key,
			Continuation: input.Continuation,
			Prefix:       input.Prefix,
			Recursive:    input.Recursive,
			SourceKey:    input.SourceKey,
			UploadID:     input.UploadID,
			PartNumber:   input.PartNumber,
			RangeStart:   input.RangeStart,
			RangeEnd:     input.RangeEnd,
		}, input.toRequest())
	})

	t.Run("search page size is not browser configurable", func(t *testing.T) {
		t.Parallel()

		var input objectRequest
		decoder := json.NewDecoder(strings.NewReader(`{"bucketId":"bucket","action":"list","pageSize":1000}`))
		decoder.DisallowUnknownFields()

		require.Error(t, decoder.Decode(&input))
		assert.Zero(t, input.toRequest().PageSize)
	})
}
