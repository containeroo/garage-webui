package objects

import (
	"context"
	"errors"
	"math"
	"strings"
	"time"

	"github.com/containeroo/garage-webui/internal/credential"
	"github.com/containeroo/garage-webui/internal/objectpath"
)

// FolderStatistics contains recursive object totals computed directly from Garage.
// No derived folder metadata is persisted: external S3 writes remain authoritative.
type FolderStatistics struct {
	Bytes        int64  `json:"bytes"`
	Objects      int64  `json:"objects"`
	LastModified string `json:"lastModified"`
}

// StreamFolderStatistics scans one virtual directory using the shared bounded
// parallel S3 traversal. The callback receives cumulative, provisional totals
// after each listing page and never receives the underlying object keys.
func (s *Service) StreamFolderStatistics(
	ctx context.Context,
	kind credential.Kind,
	bucketID, prefix string,
	reader ListingReader,
	emit func(FolderStatistics) error,
) error {
	if !validBucketRequestID(bucketID) || !strings.HasSuffix(prefix, "/") || !objectpath.ValidDeleteObjectKey(prefix) {
		return ErrInvalid
	}

	var totals FolderStatistics
	var modified time.Time
	return s.streamListingConcurrent(ctx, kind, SearchInput{
		BucketID: bucketID,
		Prefix:   prefix,
		// The empty internal query matches every object. Public searches still
		// require a nonempty filename query.
	}, reader, func(page SearchResult) error {
		for _, item := range page.Items {
			if item.Size < 0 || totals.Bytes > math.MaxInt64-item.Size {
				return errors.New("invalid garage object size")
			}
			totals.Bytes += item.Size
			totals.Objects++
			if item.Modified == "" {
				continue
			}
			when, err := time.Parse(time.RFC3339Nano, item.Modified)
			if err != nil {
				return errors.New("invalid garage object modification time")
			}
			if when.After(modified) {
				modified = when
				totals.LastModified = when.UTC().Format(time.RFC3339Nano)
			}
		}
		return emit(totals)
	})
}
