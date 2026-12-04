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

// statisticsReader adds varying metadata to the existing bounded S3 listing fake.
type statisticsReader struct{ *parallelSearchReader }

// List annotates each returned object with its own size and modification time.
func (r *statisticsReader) List(ctx context.Context, address string) (ListingPage, error) {
	page, err := r.parallelSearchReader.List(ctx, address)
	if err != nil {
		return ListingPage{}, err
	}
	for i := range page.Items {
		page.Items[i].Size = int64(len(page.Items[i].Key))
		page.Items[i].Modified = "2026-12-01T12:00:00Z"
		if page.Items[i].Key == "backups/latest.txt" {
			page.Items[i].Modified = "2026-12-03T14:25:00+01:00"
		}
	}
	return page, nil
}

// TestStreamFolderStatistics proves nested, paginated totals are counted once.
func TestStreamFolderStatistics(t *testing.T) {
	t.Parallel()
	keys := []string{"root.txt", "backups/latest.txt", "backups/note.txt"}
	for i := range 180 {
		keys = append(keys, fmt.Sprintf("backups/folder-%03d/report.txt", i))
	}
	reader := &statisticsReader{&parallelSearchReader{keys: keys, maxPerPage: 7}}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	var snapshots []FolderStatistics
	err := service.StreamFolderStatistics(t.Context(), credential.Admin, "bucket", "backups/", reader, func(stats FolderStatistics) error {
		snapshots = append(snapshots, stats)
		return nil
	})
	require.NoError(t, err)
	require.NotEmpty(t, snapshots)
	last := snapshots[len(snapshots)-1]
	assert.Equal(t, int64(len(keys)-1), last.Objects)
	var bytes int64
	for _, key := range keys[1:] {
		bytes += int64(len(key))
	}
	assert.Equal(t, bytes, last.Bytes)
	assert.Equal(t, "2026-12-03T13:25:00Z", last.LastModified)
	assert.LessOrEqual(t, reader.peak.Load(), int32(SearchWorkers))
	for i := 1; i < len(snapshots); i++ {
		assert.GreaterOrEqual(t, snapshots[i].Objects, snapshots[i-1].Objects)
		assert.GreaterOrEqual(t, snapshots[i].Bytes, snapshots[i-1].Bytes)
	}
}

// TestStreamFolderStatisticsInput rejects root, traversal, and ambiguous folder paths.
func TestStreamFolderStatisticsInput(t *testing.T) {
	t.Parallel()
	service := New(&bucketStub{}, &parallelSearchSigner{})
	for _, prefix := range []string{"", "backups", "../backups/", "backups//", "/backups/"} {
		t.Run(fmt.Sprintf("prefix_%q", prefix), func(t *testing.T) {
			t.Parallel()
			err := service.StreamFolderStatistics(t.Context(), credential.Admin, "bucket", prefix, nil, func(FolderStatistics) error { return nil })
			require.ErrorIs(t, err, ErrInvalid)
		})
	}
}

// TestStreamFolderStatisticsCancel releases the bounded scan on callback failure.
func TestStreamFolderStatisticsCancel(t *testing.T) {
	t.Parallel()
	reader := &statisticsReader{&parallelSearchReader{keys: []string{"dir/a.txt", "dir/b.txt"}, maxPerPage: 1}}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	stop := errors.New("connection closed")
	err := service.StreamFolderStatistics(t.Context(), credential.Admin, "bucket", "dir/", reader, func(FolderStatistics) error { return stop })
	require.ErrorIs(t, err, stop)
}
