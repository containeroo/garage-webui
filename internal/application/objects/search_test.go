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
