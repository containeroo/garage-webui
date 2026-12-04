package s3

import (
	"context"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"net/url"

	"github.com/containeroo/garage-webui/internal/application/objects"
)

// maxListingResponseBytes bounds the XML returned for one S3 listing page.
const maxListingResponseBytes = 8 << 20

// ListingReader fetches and decodes S3 object listing pages.
type ListingReader struct{ client *http.Client }

// NewListingReader shares the supplied HTTP client across search requests.
func NewListingReader(client *http.Client) *ListingReader { return &ListingReader{client: client} }

// List retrieves one listing from a server-prepared URL.
func (l *ListingReader) List(ctx context.Context, address string) (objects.ListingPage, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return objects.ListingPage{}, errors.New("cannot prepare listing")
	}

	response, err := l.client.Do(request)
	if err != nil {
		return objects.ListingPage{}, errors.New("cannot list objects")
	}
	defer response.Body.Close() // nolint:errcheck

	if response.StatusCode != http.StatusOK {
		return objects.ListingPage{}, errors.New("garage could not list objects")
	}

	return decodeListingPage(response.Body)
}

// decodeListingPage decodes and validates one bounded S3 listing response.
func decodeListingPage(body io.Reader) (objects.ListingPage, error) {
	var listing struct {
		Items []struct {
			Key      string `xml:"Key"`
			Size     int64  `xml:"Size"`
			Modified string `xml:"LastModified"`
		} `xml:"Contents"`
		Prefixes []struct {
			Prefix string `xml:"Prefix"`
		} `xml:"CommonPrefixes"`
		Truncated bool   `xml:"IsTruncated"`
		NextToken string `xml:"NextContinuationToken"`
	}

	if err := xml.NewDecoder(io.LimitReader(body, maxListingResponseBytes)).Decode(&listing); err != nil {
		return objects.ListingPage{}, errors.New("invalid garage listing")
	}

	if listing.Truncated && listing.NextToken == "" {
		return objects.ListingPage{}, errors.New("invalid garage listing")
	}

	page := objects.ListingPage{
		Items:     make([]objects.ObjectMetadata, 0, len(listing.Items)),
		NextToken: "",
	}

	if listing.Truncated {
		page.NextToken = listing.NextToken
	}

	for _, folder := range listing.Prefixes {
		prefix, err := url.PathUnescape(folder.Prefix)
		if err != nil {
			return objects.ListingPage{}, errors.New("invalid folder prefix")
		}
		page.Prefixes = append(page.Prefixes, prefix)
	}

	for _, item := range listing.Items {
		key, err := url.PathUnescape(item.Key)
		if err != nil {
			return objects.ListingPage{}, errors.New("invalid object key")
		}
		page.Items = append(page.Items, objects.ObjectMetadata{
			Key:      key,
			Size:     item.Size,
			Modified: item.Modified,
		})
	}

	return page, nil
}
