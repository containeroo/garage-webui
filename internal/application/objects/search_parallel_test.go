package objects

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/containeroo/garage-webui/internal/credential"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// parallelSearchSigner signs a deterministic URL that exposes the partition parameters.
type parallelSearchSigner struct{ signerStub }

// ListPrefixURL passes the signed listing parameters to the in-memory fake.
func (s *parallelSearchSigner) ListPrefixURL(
	_ context.Context, _, _, prefix, cursor string, recursive bool, pageSize int, _ time.Time,
) (string, error) {
	query := url.Values{"prefix": {prefix}, "cursor": {cursor}, "size": {strconv.Itoa(pageSize)}}
	if !recursive {
		query.Set("delimiter", "/")
	}
	return "http://s3.test/list?" + query.Encode(), nil
}

// parallelSearchReader simulates S3 pagination, delimiter grouping and concurrent fetches.
type parallelSearchReader struct {
	keys       []string
	active     atomic.Int32
	peak       atomic.Int32
	requests   atomic.Int32
	maxPerPage int
	failPrefix string
}

// List reads one listing page, respecting the prefix, delimiter and cursor.
func (r *parallelSearchReader) List(ctx context.Context, address string) (ListingPage, error) {
	u, err := url.Parse(address)
	if err != nil {
		return ListingPage{}, err
	}
	prefix := u.Query().Get("prefix")
	if r.failPrefix != "" && prefix == r.failPrefix {
		return ListingPage{}, errors.New("simulated partition failure")
	}
	if size := u.Query().Get("size"); size != "1000" {
		return ListingPage{}, fmt.Errorf("unexpected search page size: %s", size)
	}
	inFlight := r.active.Add(1)
	defer r.active.Add(-1)
	for {
		peak := r.peak.Load()
		if inFlight <= peak || r.peak.CompareAndSwap(peak, inFlight) {
			break
		}
	}
	r.requests.Add(1)
	select {
	case <-time.After(time.Millisecond):
	case <-ctx.Done():
		return ListingPage{}, ctx.Err()
	}

	// CommonPrefixes consumes a result slot just like Contents in ListObjectsV2.
	type entry struct {
		key       string
		directory bool
	}
	entries := make([]entry, 0)
	seen := map[string]bool{}
	for _, key := range r.keys {
		if !strings.HasPrefix(key, prefix) {
			continue
		}
		if u.Query().Get("delimiter") == "/" {
			rest := strings.TrimPrefix(key, prefix)
			if index := strings.IndexByte(rest, '/'); index >= 0 {
				child := prefix + rest[:index+1]
				if !seen[child] {
					seen[child] = true
					entries = append(entries, entry{key: child, directory: true})
				}
				continue
			}
		}
		entries = append(entries, entry{key: key})
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].key < entries[j].key })
	start := 0
	if cursor := u.Query().Get("cursor"); cursor != "" {
		start, err = strconv.Atoi(cursor)
		if err != nil {
			return ListingPage{}, err
		}
	}
	if start > len(entries) {
		return ListingPage{}, errors.New("cursor beyond listing")
	}
	limit := r.maxPerPage
	if limit <= 0 {
		limit = 1000
	}
	end := min(start+limit, len(entries))
	page := ListingPage{}
	for _, item := range entries[start:end] {
		if item.directory {
			page.Prefixes = append(page.Prefixes, item.key)
		} else {
			page.Items = append(page.Items, ObjectMetadata{Key: item.key})
		}
	}
	if end < len(entries) {
		page.NextToken = strconv.Itoa(end)
	}
	return page, nil
}

// TestParallelSearchCoversAllObjects verifies root-file deduplication, directory grouping and pagination.
func TestParallelSearchCoversAllObjects(t *testing.T) {
	t.Parallel()
	keys := []string{"folder-0-note.txt", "README.txt", "folder-0/"}
	for directory := range 70 {
		for object := range 4 {
			keys = append(keys, fmt.Sprintf("folder-%03d/report-%03d.txt", directory, object))
		}
	}
	reader := &parallelSearchReader{keys: keys, maxPerPage: 3}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	counts := map[string]int{}
	scanned := 0
	err := service.StreamSearch(context.Background(), credential.S3, SearchInput{
		BucketID: "bucket", Query: ".txt",
	}, reader, func(page SearchResult) error {
		for _, item := range page.Items {
			counts[item.Key]++
		}
		scanned += page.Scanned
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, len(keys), scanned)
	assert.Len(t, counts, len(keys)-1) // The zero-byte directory marker does not match .txt.
	for _, key := range keys {
		if key == "folder-0/" {
			continue
		}
		assert.Equal(t, 1, counts[key], "duplicate or missing key %s", key)
	}
	assert.Greater(t, reader.peak.Load(), int32(1), "directory groups should scan concurrently")
	assert.LessOrEqual(t, reader.peak.Load(), int32(SearchWorkers))
	assert.Less(t, reader.requests.Load(), int32(200), "avoid one request per directory")
}

// TestParallelSearchUnderPrefix avoids duplicate direct objects with a non-root search prefix.
func TestParallelSearchUnderPrefix(t *testing.T) {
	t.Parallel()
	reader := &parallelSearchReader{keys: []string{
		"photos/album-1/a.jpg", "photos/album-2/b.jpg", "photos/album-1-cover.jpg",
		"other/album-1/c.jpg",
	}, maxPerPage: 2}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	found := map[string]int{}
	scanned := 0
	err := service.StreamSearch(context.Background(), credential.S3, SearchInput{
		BucketID: "bucket", Prefix: "photos/", Query: "a",
	}, reader, func(page SearchResult) error {
		scanned += page.Scanned
		for _, item := range page.Items {
			found[item.Key]++
		}
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, 3, scanned)
	assert.Equal(t, map[string]int{
		"photos/album-1/a.jpg": 1, "photos/album-1-cover.jpg": 1,
	}, found)
}

// TestSearchPartitions groups large sets of virtual directories by a small number of prefixes.
func TestSearchPartitions(t *testing.T) {
	t.Parallel()
	t.Run("many sibling directories", func(t *testing.T) {
		t.Parallel()
		children := make([]string, 64000)
		for i := range children {
			children[i] = fmt.Sprintf("folder-%05d/", i)
		}
		partitions := searchPartitions(children, "")
		assert.Equal(t, []string{"folder-0", "folder-1", "folder-2", "folder-3", "folder-4", "folder-5", "folder-6"}, partitions)
	})
	t.Run("unicode prefixes remain valid", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, []string{"é", "ü"}, searchPartitions([]string{"übe/", "école/"}, ""))
	})
	t.Run("single directory", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, []string{"backup/"}, searchPartitions([]string{"backup/"}, ""))
	})
	t.Run("no directories", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, searchPartitions(nil, ""))
	})
}

// TestParallelSearchCancel stops partition workers when the stream callback rejects a page.
func TestParallelSearchCancel(t *testing.T) {
	t.Parallel()
	reader := &parallelSearchReader{keys: []string{
		"folder-0/report.txt", "folder-1/report.txt", "folder-2/report.txt",
	}}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	stop := errors.New("client disconnected")
	err := service.StreamSearch(context.Background(), credential.Admin, SearchInput{
		BucketID: "bucket", Query: "report",
	}, reader, func(page SearchResult) error {
		if len(page.Items) > 0 {
			return stop
		}
		return nil
	})
	require.ErrorIs(t, err, stop)
	assert.LessOrEqual(t, reader.peak.Load(), int32(SearchWorkers))
}

// TestParallelSearchFailedPartition returns one failure and cancels remaining listing work.
func TestParallelSearchFailedPartition(t *testing.T) {
	t.Parallel()
	reader := &parallelSearchReader{keys: []string{
		"folder-0/report.txt", "folder-1/report.txt", "folder-2/report.txt",
	}, failPrefix: "folder-1"}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	err := service.StreamSearch(context.Background(), credential.Admin, SearchInput{
		BucketID: "bucket", Query: "report",
	}, reader, func(SearchResult) error { return nil })
	require.ErrorContains(t, err, "simulated partition failure")
}

// TestParallelSearchDrillsThroughSingleDirectory parallelizes nested directory layouts.
func TestParallelSearchDrillsThroughSingleDirectory(t *testing.T) {
	t.Parallel()
	keys := []string{"backups/README.txt", "backups/2026/notes.txt"}
	for i := range 120 {
		keys = append(keys, fmt.Sprintf("backups/2026/folder-%04d/report.txt", i))
	}
	reader := &parallelSearchReader{keys: keys, maxPerPage: 3}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	counts := map[string]int{}
	scanned := 0
	err := service.StreamSearch(context.Background(), credential.Admin, SearchInput{
		BucketID: "bucket", Query: "txt",
	}, reader, func(page SearchResult) error {
		scanned += page.Scanned
		for _, item := range page.Items {
			counts[item.Key]++
		}
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, len(keys), scanned)
	assert.Len(t, counts, len(keys))
	for _, key := range keys {
		assert.Equal(t, 1, counts[key])
	}
	assert.Greater(t, reader.peak.Load(), int32(1))
	assert.LessOrEqual(t, reader.peak.Load(), int32(SearchWorkers))
}

// TestParallelSearchFlatBucket keeps all root objects without requiring directory partitions.
func TestParallelSearchFlatBucket(t *testing.T) {
	t.Parallel()
	reader := &parallelSearchReader{keys: []string{"readme.txt", "report.txt", "notes.txt"}, maxPerPage: 1}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	scanned := 0
	found := 0
	err := service.StreamSearch(context.Background(), credential.S3, SearchInput{
		BucketID: "bucket", Query: "txt",
	}, reader, func(page SearchResult) error {
		scanned += page.Scanned
		found += len(page.Items)
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, 3, scanned)
	assert.Equal(t, 3, found)
	assert.Equal(t, int32(1), reader.peak.Load())
}

// TestNextSearchPartition keeps later delimiter pages in disjoint ranges.
func TestNextSearchPartition(t *testing.T) {
	t.Parallel()

	t.Run("new sibling group", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "folder-1", nextSearchPartition("folder-09", "folder-100/", ""))
	})
	t.Run("nested prefix", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "backups/2026/folder-1", nextSearchPartition("backups/2026/folder-09", "backups/2026/folder-100/", "backups/2026/"))
	})
	t.Run("unicode codepoint", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "ü", nextSearchPartition("é", "über/", ""))
	})
}

// discoveryGateReader blocks a later delimiter page to prove that workers
// deliver matching objects before directory discovery finishes.
type discoveryGateReader struct {
	*parallelSearchReader
	blocked chan struct{}
	release chan struct{}
}

// List holds discovery after the first 64 prefixes have been seen.
func (r *discoveryGateReader) List(ctx context.Context, address string) (ListingPage, error) {
	u, err := url.Parse(address)
	if err != nil {
		return ListingPage{}, err
	}
	if u.Query().Get("delimiter") == "/" && u.Query().Get("cursor") == "72" {
		select {
		case <-r.blocked:
		default:
			close(r.blocked)
		}
		select {
		case <-r.release:
		case <-ctx.Done():
			return ListingPage{}, ctx.Err()
		}
	}
	return r.parallelSearchReader.List(ctx, address)
}

// TestParallelSearchStreamsBeforeDiscoveryFinishes verifies that first matches
// arrive while the producer is still walking delimiter pages.
func TestParallelSearchStreamsBeforeDiscoveryFinishes(t *testing.T) {
	t.Parallel()
	keys := []string{"report-root.txt", "folder-0-note.txt"}
	for i := range 160 {
		keys = append(keys, fmt.Sprintf("folder-%03d/report-%03d.txt", i, i))
	}
	reader := &discoveryGateReader{
		parallelSearchReader: &parallelSearchReader{keys: keys, maxPerPage: 8},
		blocked:              make(chan struct{}),
		release:              make(chan struct{}),
	}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	matches := make(chan string, 200)
	finished := make(chan error, 1)
	go func() {
		finished <- service.StreamSearch(context.Background(), credential.S3, SearchInput{
			BucketID: "bucket", Query: "report",
		}, reader, func(page SearchResult) error {
			for _, item := range page.Items {
				matches <- item.Key
			}
			return nil
		})
	}()
	select {
	case <-reader.blocked:
	case <-time.After(5 * time.Second):
		close(reader.release)
		t.Fatal("discovery did not reach its second page window")
	}

	// A nested report must arrive before the remaining directory list is released.
	foundNested := false
	deadline := time.After(5 * time.Second)
	for !foundNested {
		select {
		case key := <-matches:
			foundNested = strings.Contains(key, "/report-")
		case <-deadline:
			close(reader.release)
			t.Fatal("no worker matches were emitted before discovery completed")
		}
	}
	close(reader.release)
	require.NoError(t, <-finished)
	assert.LessOrEqual(t, reader.peak.Load(), int32(SearchWorkers))
}

// TestParallelSearchCrossesDiscoveryPages checks that newly discovered sibling
// groups do not duplicate earlier groups, even with direct-root key collisions.
func TestParallelSearchCrossesDiscoveryPages(t *testing.T) {
	t.Parallel()
	keys := []string{"folder-0-report.txt", "readme.txt"}
	for i := range 640 {
		keys = append(keys, fmt.Sprintf("folder-%03d/report.txt", i))
	}
	reader := &parallelSearchReader{keys: keys, maxPerPage: 3}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	counts := map[string]int{}
	scanned := 0
	err := service.StreamSearch(context.Background(), credential.S3, SearchInput{
		BucketID: "bucket", Query: "report",
	}, reader, func(page SearchResult) error {
		scanned += page.Scanned
		for _, item := range page.Items {
			counts[item.Key]++
		}
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, len(keys), scanned)
	assert.Len(t, counts, len(keys)-1)
	for _, key := range keys {
		if key != "readme.txt" {
			assert.Equal(t, 1, counts[key], "duplicate or missing %s", key)
		}
	}
	assert.Greater(t, reader.peak.Load(), int32(1))
	assert.LessOrEqual(t, reader.peak.Load(), int32(SearchWorkers))
	assert.Less(t, reader.requests.Load(), int32(640), "avoid a recursive request per directory")
}

// TestParallelSearchFallbackOverlapsNoDirectKeys exercises the broad recursive
// fallback when the first batch contains too many unrelated prefix families.
func TestParallelSearchFallbackOverlapsNoDirectKeys(t *testing.T) {
	t.Parallel()
	keys := []string{"A-report.txt", "z-report.txt"}
	for i := range 80 {
		keys = append(keys, fmt.Sprintf("%c-dir/report.txt", rune(0x100+i)))
	}
	reader := &parallelSearchReader{keys: keys, maxPerPage: 1000}
	service := New(&bucketStub{}, &parallelSearchSigner{})
	found := map[string]int{}
	scanned := 0
	err := service.StreamSearch(context.Background(), credential.S3, SearchInput{
		BucketID: "bucket", Query: "report",
	}, reader, func(page SearchResult) error {
		scanned += page.Scanned
		for _, item := range page.Items {
			found[item.Key]++
		}
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, len(keys), scanned)
	assert.Len(t, found, len(keys))
	for _, key := range keys {
		assert.Equal(t, 1, found[key], "duplicate or missing %s", key)
	}
}
