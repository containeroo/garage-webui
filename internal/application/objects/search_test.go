package objects

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/containeroo/garage-webui/internal/credential"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type searchReaderStub struct {
	calls int
	read  func(context.Context, int) (ListingPage, error)
}

func TestObjectFilename(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ key, want string }{
		{"backups/2026/report.pdf", "report.pdf"},
		{"report.pdf", "report.pdf"},
		{"backups/", ""},
		{"", ""},
	} {
		assert.Equal(t, tc.want, objectFilename(tc.key))
	}
}

func (r *searchReaderStub) List(ctx context.Context, _ string) (ListingPage, error) {
	r.calls++
	return r.read(ctx, r.calls)
}

func TestSearchBatchesAndMatchesFilenames(t *testing.T) {
	service := New(&bucketStub{}, &signerStub{})
	reader := &searchReaderStub{read: func(_ context.Context, call int) (ListingPage, error) {
		return ListingPage{Items: []ObjectMetadata{{Key: "REPORT/folder.txt"}, {Key: "nested/Report.TXT", Size: 42}}, NextToken: fmt.Sprint(call)}, nil
	}}
	result, err := service.Search(context.Background(), credential.Admin, SearchInput{BucketID: "bucket", Prefix: "nested/", Query: "report"}, reader)
	require.NoError(t, err)
	assert.Equal(t, SearchBatchPages, reader.calls)
	assert.Equal(t, SearchBatchPages*2, result.Scanned)
	assert.Len(t, result.Items, SearchBatchPages)
	assert.Equal(t, "nested/Report.TXT", result.Items[0].Key)
	assert.Equal(t, fmt.Sprint(SearchBatchPages), result.NextToken)
}

func TestSearchRejectsInvalidInputAndStopsOnReaderErrors(t *testing.T) {
	service := New(&bucketStub{}, &signerStub{})
	reader := &searchReaderStub{read: func(ctx context.Context, _ int) (ListingPage, error) { return ListingPage{}, ctx.Err() }}
	_, err := service.Search(context.Background(), credential.Admin, SearchInput{BucketID: "bucket", Query: " "}, reader)
	require.ErrorIs(t, err, ErrInvalid)
	assert.Zero(t, reader.calls)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = service.Search(ctx, credential.Admin, SearchInput{BucketID: "bucket", Query: "file"}, reader)
	require.ErrorIs(t, err, context.Canceled)
	reader.read = func(context.Context, int) (ListingPage, error) { return ListingPage{NextToken: "same"}, nil }
	_, err = service.Search(context.Background(), credential.Admin, SearchInput{BucketID: "bucket", Query: "file", Continuation: "same"}, reader)
	require.Error(t, err)
	assert.False(t, errors.Is(err, ErrInvalid))
}

// TestStreamSearch reports each page and stops after the final continuation token.
func TestStreamSearch(t *testing.T) {
	t.Parallel()

	t.Run("streams matching pages without waiting for the entire scan", func(t *testing.T) {
		t.Parallel()

		reader := &searchReaderStub{read: func(_ context.Context, call int) (ListingPage, error) {
			if call == 1 {
				return ListingPage{Items: []ObjectMetadata{{Key: "a/REPORT.txt"}, {Key: "a/other.txt"}}, NextToken: "next"}, nil
			}
			return ListingPage{Items: []ObjectMetadata{{Key: "b/report.csv"}}}, nil
		}}
		service := New(&bucketStub{}, &signerStub{})
		var pages []SearchResult
		err := service.StreamSearch(context.Background(), credential.Admin, SearchInput{BucketID: "bucket", Query: "report"}, reader,
			func(page SearchResult) error {
				pages = append(pages, page)
				return nil
			})
		require.NoError(t, err)
		require.Len(t, pages, 2)
		assert.Equal(t, 2, pages[0].Scanned)
		assert.Equal(t, "a/REPORT.txt", pages[0].Items[0].Key)
		assert.Equal(t, 1, pages[1].Scanned)
		assert.Equal(t, "b/report.csv", pages[1].Items[0].Key)
		assert.Equal(t, 2, reader.calls)
	})

	t.Run("stops listing after cancellation", func(t *testing.T) {
		t.Parallel()

		ctx, cancel := context.WithCancel(context.Background())
		reader := &searchReaderStub{read: func(_ context.Context, call int) (ListingPage, error) {
			return ListingPage{Items: []ObjectMetadata{{Key: "a/file.txt"}}, NextToken: "next"}, nil
		}}
		service := New(&bucketStub{}, &signerStub{})
		err := service.StreamSearch(ctx, credential.Admin, SearchInput{BucketID: "bucket", Query: "file"}, reader,
			func(SearchResult) error {
				cancel()
				return nil
			})
		require.ErrorIs(t, err, context.Canceled)
		assert.Equal(t, 1, reader.calls)
	})

	t.Run("stops when the client rejects a streamed page", func(t *testing.T) {
		t.Parallel()

		stop := errors.New("client disconnected")
		reader := &searchReaderStub{read: func(_ context.Context, call int) (ListingPage, error) {
			return ListingPage{Items: []ObjectMetadata{{Key: "file.txt"}}, NextToken: "next"}, nil
		}}
		service := New(&bucketStub{}, &signerStub{})
		err := service.StreamSearch(context.Background(), credential.Admin, SearchInput{BucketID: "bucket", Query: "file"}, reader,
			func(SearchResult) error { return stop })
		require.ErrorIs(t, err, stop)
		assert.Equal(t, 1, reader.calls)
	})

	t.Run("rejects repeated continuation tokens", func(t *testing.T) {
		t.Parallel()

		reader := &searchReaderStub{read: func(_ context.Context, call int) (ListingPage, error) {
			return ListingPage{NextToken: "same"}, nil
		}}
		service := New(&bucketStub{}, &signerStub{})
		err := service.StreamSearch(context.Background(), credential.Admin, SearchInput{BucketID: "bucket", Query: "file", Continuation: "same"}, reader,
			func(SearchResult) error { t.Fatal("must not emit a failed page"); return nil })
		require.ErrorContains(t, err, "repeated listing cursor")
		assert.Equal(t, 1, reader.calls)
	})
}

// TestStreamSearchRejectsCursorCycles prevents nonadjacent cursor loops from scanning forever.
func TestStreamSearchRejectsCursorCycles(t *testing.T) {
	t.Parallel()

	reader := &searchReaderStub{read: func(_ context.Context, call int) (ListingPage, error) {
		if call == 1 {
			return ListingPage{NextToken: "first"}, nil
		}
		return ListingPage{NextToken: "initial"}, nil
	}}
	service := New(&bucketStub{}, &signerStub{})
	emitted := 0
	err := service.StreamSearch(context.Background(), credential.Admin, SearchInput{
		BucketID: "bucket", Query: "file", Continuation: "initial",
	}, reader, func(SearchResult) error {
		emitted++
		return nil
	})
	require.ErrorContains(t, err, "repeated listing cursor")
	assert.Equal(t, 2, reader.calls)
	assert.Equal(t, 1, emitted)
}
