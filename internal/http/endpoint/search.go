package endpoint

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/containeroo/garage-webui/internal/application/objects"
	"github.com/containeroo/garage-webui/internal/http/middleware"
	httpresponse "github.com/containeroo/garage-webui/internal/http/response"
)

// maxSearchRequestBytes bounds the complete JSON request, including its cursor.
const maxSearchRequestBytes = 16 << 10

type searchRequest struct {
	BucketID     string `json:"bucketId"`
	Prefix       string `json:"prefix"`
	Query        string `json:"query"`
	Continuation string `json:"continuationToken"`
}

// decodeSearchRequest validates exactly one bounded JSON search request.
func decodeSearchRequest(w http.ResponseWriter, r *http.Request) (searchRequest, error) {
	var input searchRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSearchRequestBytes))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return searchRequest{}, err
	}

	if strings.TrimSpace(input.Query) == "" || len(input.Query) > objects.MaxSearchQueryBytes {
		return searchRequest{}, errors.New("invalid search query")
	}

	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return searchRequest{}, errors.New("invalid trailing search request data")
	}

	return input, nil
}

// SearchObjects streams recursive filename matches as one NDJSON batch per S3 listing page.
func SearchObjects(services ObjectServices, reader objects.ListingReader) http.HandlerFunc {
	// searchItem contains public metadata for one matching object.
	type searchItem struct {
		Key      string `json:"key"`
		Size     int64  `json:"size"`
		Modified string `json:"modified"`
	}
	// searchEvent is a single streamed batch, completion, or error notification.
	type searchEvent struct {
		Type    string       `json:"type"`
		Items   []searchItem `json:"items"`
		Scanned int          `json:"scanned"`
		Message string       `json:"message,omitempty"`
	}

	return func(w http.ResponseWriter, r *http.Request) {
		input, err := decodeSearchRequest(w, r)
		if err != nil {
			httpresponse.Problem(w, http.StatusBadRequest, "invalid search request")
			return
		}

		id, _ := middleware.RequestIdentity(r)
		service, err := services.ForIdentity(id)
		if err != nil {
			httpresponse.Problem(w, http.StatusForbidden, "object services unavailable")
			return
		}

		controller := http.NewResponseController(w)
		started := false
		// send serializes each page separately and flushes it to the connected browser.
		send := func(event searchEvent) error {
			if !started {
				// Search scans may exceed the general HTTP write timeout.
				// Cancellation remains tied to the request context and disconnection.
				_ = controller.SetWriteDeadline(time.Time{})
				w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
				w.Header().Set("Cache-Control", "no-store, no-transform")
				w.Header().Set("X-Accel-Buffering", "no")
				started = true
			}
			if err := json.NewEncoder(w).Encode(event); err != nil {
				return err
			}
			return controller.Flush()
		}

		err = service.StreamSearch(r.Context(), id.Credential.Kind, objects.SearchInput{
			BucketID:     input.BucketID,
			Prefix:       input.Prefix,
			Query:        input.Query,
			Continuation: input.Continuation,
		}, reader, func(batch objects.SearchResult) error {
			items := make([]searchItem, 0, len(batch.Items))
			for _, item := range batch.Items {
				items = append(items, searchItem{Key: item.Key, Size: item.Size, Modified: item.Modified})
			}
			return send(searchEvent{Type: "batch", Items: items, Scanned: batch.Scanned})
		})
		if err != nil {
			if r.Context().Err() != nil {
				return
			}
			if !started {
				httpresponse.Problem(w, transferErrorStatus(err), "cannot search objects")
				return
			}
			_ = send(searchEvent{Type: "error", Message: "cannot search objects"})
			return
		}

		_ = send(searchEvent{Type: "done"})
	}
}
