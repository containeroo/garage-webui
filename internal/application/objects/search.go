package objects

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/containeroo/garage-webui/internal/credential"
	"github.com/containeroo/garage-webui/internal/objectaction"
)

const (
	// SearchBatchPages limits the number of listing pages scanned per batch.
	SearchBatchPages = 10
	// MaxSearchQueryBytes limits the filename search text in bytes.
	MaxSearchQueryBytes = 1024
)

// ObjectMetadata describes an object returned by a listing.
type ObjectMetadata struct {
	// Key is the complete object path.
	Key string
	// Size is the object size in bytes.
	Size int64
	// Modified is the timestamp returned by Garage.
	Modified string
}

// ListingPage holds one page of object metadata and its continuation token.
type ListingPage struct {
	// Items contains the objects in this listing page.
	Items []ObjectMetadata
	// Prefixes contains immediate child directories when listing with a delimiter.
	Prefixes []string
	// NextToken identifies the next page, or is empty at the end.
	NextToken string
}

// ListingReader fetches one authorized S3 listing using a prepared URL.
type ListingReader interface {
	List(context.Context, string) (ListingPage, error)
}

// SearchInput describes a filename search within a bucket prefix.
type SearchInput struct {
	// BucketID identifies the bucket to search.
	BucketID string
	// Prefix restricts the search to object paths under this prefix.
	Prefix string
	// Query is the case-insensitive filename substring.
	Query string
	// Continuation resumes a previous search batch.
	Continuation string
}

// SearchResult contains one bounded batch of matches and progress.
type SearchResult struct {
	// Items contains the matching objects in this batch.
	Items []ObjectMetadata
	// NextToken resumes scanning, or is empty when finished.
	NextToken string
	// Prefixes contains immediate child prefixes when listing with a delimiter.
	Prefixes []string
	// Scanned counts the objects inspected in this batch.
	Scanned int
}

// searchPageOptions controls one listing request and excludes duplicate direct-root keys in a partition.
type searchPageOptions struct {
	recursive     bool
	pageSize      int
	rootPrefix    string
	excludeDirect bool
}

// excludesKey reports whether a direct root object belongs to a separate search partition.
func (options searchPageOptions) excludesKey(key string) bool {
	return options.excludeDirect && !strings.Contains(strings.TrimPrefix(key, options.rootPrefix), "/")
}

// searchPage fetches one authorized S3 page. An empty internal query selects
// every object for folder statistics; public searches require a filename.
func (s *Service) searchPage(
	ctx context.Context,
	kind credential.Kind,
	input SearchInput,
	query, cursor string,
	options searchPageOptions,
	reader ListingReader,
) (SearchResult, error) {
	if err := ctx.Err(); err != nil {
		return SearchResult{}, err
	}

	prepared, err := s.Prepare(ctx, kind, Request{
		BucketID:     input.BucketID,
		Action:       objectaction.List,
		Prefix:       input.Prefix,
		Continuation: cursor,
		Recursive:    options.recursive,
		PageSize:     options.pageSize,
	}, time.Now())
	if err != nil {
		return SearchResult{}, err
	}

	page, err := reader.List(ctx, prepared.URL)
	if err != nil {
		return SearchResult{}, err
	}
	if page.NextToken != "" && page.NextToken == cursor {
		return SearchResult{}, errors.New("repeated listing cursor")
	}

	result := SearchResult{
		Items:     make([]ObjectMetadata, 0),
		NextToken: page.NextToken,
		Prefixes:  page.Prefixes,
	}

	for _, item := range page.Items {
		if options.excludesKey(item.Key) {
			continue
		}

		result.Scanned++
		if query == "" || strings.Contains(strings.ToLower(objectFilename(item.Key)), query) {
			result.Items = append(result.Items, item)
		}
	}

	return result, nil
}

// objectFilename returns the final component of an S3 object key.
func objectFilename(key string) string {
	return key[strings.LastIndex(key, "/")+1:]
}

// Search scans a bounded number of recursive listing pages for matching filenames.
func (s *Service) Search(ctx context.Context, kind credential.Kind, input SearchInput, reader ListingReader) (SearchResult, error) {
	if strings.TrimSpace(input.Query) == "" || len(input.Query) > MaxSearchQueryBytes {
		return SearchResult{}, ErrInvalid
	}

	result := SearchResult{Items: []ObjectMetadata{}}
	cursor := input.Continuation
	query := strings.ToLower(input.Query)

	for range SearchBatchPages {
		page, err := s.searchPage(ctx, kind, input, query, cursor, searchPageOptions{recursive: true}, reader)
		if err != nil {
			return SearchResult{}, err
		}

		result.Items = append(result.Items, page.Items...)
		result.Scanned += page.Scanned

		cursor = page.NextToken
		if cursor == "" {
			break
		}
	}
	result.NextToken = cursor

	return result, nil
}
