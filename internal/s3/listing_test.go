package s3

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListingReader(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/invalid" {
			_, _ = w.Write([]byte("<broken"))
			return
		}
		_, _ = w.Write([]byte(`<ListBucketResult><Contents><Key>nested%2Ffile%2Bname.txt</Key><Size>12</Size><LastModified>2026-01-01</LastModified></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken></ListBucketResult>`))
	}))
	defer server.Close()
	reader := NewListingReader(server.Client())
	page, err := reader.List(context.Background(), server.URL)
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "nested/file+name.txt", page.Items[0].Key)
	assert.EqualValues(t, 12, page.Items[0].Size)
	assert.Equal(t, "next", page.NextToken)
	_, err = reader.List(context.Background(), server.URL+"/invalid")
	require.Error(t, err)
}

func TestDecodeListingPageRejectsTruncatedListingWithoutCursor(t *testing.T) {
	_, err := decodeListingPage(strings.NewReader(`<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>`))
	require.Error(t, err)
}
