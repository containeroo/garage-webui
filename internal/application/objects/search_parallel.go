package objects

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/containeroo/garage-webui/internal/credential"
)

const (
	// SearchPageSize requests the largest S3 ListObjectsV2 page supported by Garage.
	SearchPageSize = 1000
	// SearchWorkers bounds simultaneous Garage listing requests per browser search.
	SearchWorkers = 8
	// maxSearchPartitions avoids an S3 request per directory when names have high fan-out.
	maxSearchPartitions = 32
	// maxSearchDiscoveryDepth prevents deep directory chains from causing unbounded discovery.
	maxSearchDiscoveryDepth = 8
	// searchDiscoverySampleSize bounds lookahead before starting concurrent scans.
	// A single Garage page (1,000 entries) is usually sufficient to form groups.
	searchDiscoverySampleSize = 64
)

// StreamSearch scans direct objects as directory discovery progresses and
// hands off nonoverlapping child-prefix groups to bounded workers. Results may
// arrive out of key order. A continuation token retains sequential semantics.
func (s *Service) StreamSearch(
	ctx context.Context,
	kind credential.Kind,
	input SearchInput,
	reader ListingReader,
	emit func(SearchResult) error,
) error {
	if strings.TrimSpace(input.Query) == "" || len(input.Query) > MaxSearchQueryBytes {
		return ErrInvalid
	}

	if input.Continuation != "" {
		return s.streamSearchPrefix(ctx, kind, input, input.Prefix, reader, emit, false)
	}

	return s.streamListingConcurrent(ctx, kind, input, reader, emit)
}

// searchPartition scans a recursive subtree while skipping objects already
// reported by delimiter discovery directly beneath rootPrefix.
type searchPartition struct {
	prefix     string
	rootPrefix string
}

// streamListingConcurrent traverses object pages for both filename search and
// folder statistics. Discovery and workers share a bounded, serialized emitter.
func (s *Service) streamListingConcurrent(
	parent context.Context,
	kind credential.Kind,
	input SearchInput,
	reader ListingReader,
	emit func(SearchResult) error,
) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()

	var emitMu sync.Mutex
	send := func(page SearchResult) error {
		emitMu.Lock()
		defer emitMu.Unlock()
		if err := ctx.Err(); err != nil {
			return err
		}
		return emit(page)
	}

	var firstErr error
	var once sync.Once
	report := func(err error) {
		once.Do(func() {
			firstErr = err
			cancel()
		})
	}

	// The bounded queue lets discovery run ahead without accumulating an
	// unbounded number of partitions. Seven workers and one discovery request
	// together respect the SearchWorkers S3 request limit.
	tasks := make(chan searchPartition, SearchWorkers*2)
	var workers sync.WaitGroup
	// Reserve one listing slot for the producer while discovery is active.
	for range SearchWorkers - 1 {
		workers.Go(func() {
			for task := range tasks {
				partition := input
				partition.Prefix = task.prefix
				partition.Continuation = ""
				if err := s.streamSearchPrefix(ctx, kind, partition, task.rootPrefix, reader, send, true); err != nil {
					report(err)
					return
				}
			}
		})
	}

	enqueue := func(partition searchPartition) error {
		select {
		case tasks <- partition:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}

	if err := s.discoverSearchPartitions(ctx, kind, input, input.Prefix, 0, reader, send, enqueue); err != nil {
		report(err)
	}

	close(tasks)
	workers.Wait()
	if firstErr != nil {
		return firstErr
	}

	return parent.Err()
}

// discoverSearchPartitions emits direct objects as pages arrive. Once enough
// sibling prefixes are known, it queues disjoint groups without waiting for
// the remainder of the delimiter listing. A single-child path is descended
// until it branches, preserving parallelism for nested backup layouts.
func (s *Service) discoverSearchPartitions(
	ctx context.Context,
	kind credential.Kind,
	input SearchInput,
	prefix string,
	depth int,
	reader ListingReader,
	emit func(SearchResult) error,
	enqueue func(searchPartition) error,
) error {
	root := input
	root.Prefix = prefix
	query := strings.ToLower(input.Query)
	cursor := ""
	seen := map[string]struct{}{}
	var pending []string
	lastGroup := ""
	started := false
	fallback := false

	start := func() error {
		groups := searchPartitions(pending, prefix)
		fallback = len(groups) == 1 && groups[0] == prefix

		for _, group := range groups {
			if err := enqueue(searchPartition{prefix: group, rootPrefix: prefix}); err != nil {
				return err
			}
			lastGroup = group
		}

		started = true
		pending = nil

		return nil
	}

	for {
		page, err := s.searchPage(ctx, kind, root, query, cursor, searchPageOptions{pageSize: SearchPageSize}, reader)
		if err != nil {
			return err
		}

		if err := checkSearchCursor(page.NextToken, seen); err != nil {
			return err
		}

		for _, child := range page.Prefixes {
			if !validSearchChildPrefix(prefix, child) {
				return errors.New("invalid garage search prefix")
			}
		}
		// The delimiter listing owns direct objects at this level. Workers
		// only report objects below child prefixes, avoiding double counts.
		if err := emit(page); err != nil {
			return err
		}

		if !started {
			pending = append(pending, page.Prefixes...)
			if len(pending) >= searchDiscoverySampleSize {
				if err := start(); err != nil {
					return err
				}
			}
		} else if !fallback {
			for _, child := range page.Prefixes {
				if strings.HasPrefix(child, lastGroup) {
					continue
				}
				group := nextSearchPartition(lastGroup, child, prefix)
				if err := enqueue(searchPartition{prefix: group, rootPrefix: prefix}); err != nil {
					return err
				}
				lastGroup = group
			}
		}

		cursor = page.NextToken
		if cursor == "" {
			break
		}
	}

	if started || len(pending) == 0 {
		return nil
	}
	if len(pending) == 1 && depth+1 < maxSearchDiscoveryDepth {
		return s.discoverSearchPartitions(ctx, kind, input, pending[0], depth+1, reader, emit, enqueue)
	}
	return start()
}

// validSearchChildPrefix accepts one UTF-8 child folder directly below the parent.
func validSearchChildPrefix(parent, child string) bool {
	relative := strings.TrimPrefix(child, parent)
	return strings.HasPrefix(child, parent) && strings.HasSuffix(relative, "/") &&
		strings.Count(relative, "/") == 1 && utf8.ValidString(child)
}

// nextSearchPartition chooses the shortest prefix that separates a newly
// discovered child from the last scheduled group. Delimiter results are sorted,
// so the new prefix cannot overlap any previously scheduled group.
func nextSearchPartition(previous, child, parent string) string {
	left := []rune(strings.TrimPrefix(previous, parent))
	right := []rune(strings.TrimPrefix(child, parent))
	shared := commonRunePrefixLength(left, right)

	if shared == len(right) {
		return child
	}

	return parent + string(right[:shared+1])
}

// commonRunePrefixLength counts the leading Unicode code points shared by two strings.
func commonRunePrefixLength(left, right []rune) int {
	shared := 0
	for shared < len(left) && shared < len(right) && left[shared] == right[shared] {
		shared++
	}
	return shared
}

// checkSearchCursor rejects both adjacent and nonadjacent pagination cycles.
func checkSearchCursor(cursor string, seen map[string]struct{}) error {
	if cursor == "" {
		return nil
	}

	if _, exists := seen[cursor]; exists {
		return errors.New("repeated listing cursor")
	}
	seen[cursor] = struct{}{}

	return nil
}

// searchPartitions chooses a small set of disjoint prefixes covering all immediate subfolders.
// Grouping by a shared name prefix avoids a listing request per virtual directory.
func searchPartitions(children []string, parent string) []string {
	if len(children) == 0 {
		return nil
	}

	slices.Sort(children)
	children = slices.Compact(children)
	if len(children) == 1 {
		return children
	}

	first := []rune(strings.TrimPrefix(children[0], parent))
	last := []rune(strings.TrimPrefix(children[len(children)-1], parent))
	shared := 0
	for shared < len(first) && shared < len(last) && first[shared] == last[shared] {
		shared++
	}

	// Divergence at the next Unicode code point creates nonoverlapping groups.
	common := parent + string(first[:shared])
	result := make([]string, 0, SearchWorkers)
	for _, child := range children {
		suffix := strings.TrimPrefix(child, common)
		if suffix == "" {
			// A folder may itself be the prefix of another name; scan the parent
			// rather than risk omitting a key on the boundary.
			return []string{parent}
		}
		character, _ := utf8.DecodeRuneInString(suffix)
		candidate := common + string(character)
		if len(result) == 0 || result[len(result)-1] != candidate {
			result = append(result, candidate)
			if len(result) > maxSearchPartitions {
				return []string{parent}
			}
		}
	}
	return result
}

// streamSearchPrefix scans one recursive prefix and stops on cursor cycles or client cancellation.
func (s *Service) streamSearchPrefix(
	ctx context.Context,
	kind credential.Kind,
	input SearchInput,
	rootPrefix string,
	reader ListingReader,
	emit func(SearchResult) error,
	excludeRootDirect bool,
) error {
	cursor := input.Continuation
	seen := map[string]struct{}{}

	if cursor != "" {
		seen[cursor] = struct{}{}
	}

	query := strings.ToLower(input.Query)
	options := searchPageOptions{
		recursive:     true,
		pageSize:      SearchPageSize,
		rootPrefix:    rootPrefix,
		excludeDirect: excludeRootDirect,
	}

	for {
		page, err := s.searchPage(ctx, kind, input, query, cursor, options, reader)
		if err != nil {
			return err
		}

		if err := checkSearchCursor(page.NextToken, seen); err != nil {
			return err
		}

		if err := emit(page); err != nil {
			return err
		}

		cursor = page.NextToken
		if cursor == "" {
			return nil
		}
	}
}
