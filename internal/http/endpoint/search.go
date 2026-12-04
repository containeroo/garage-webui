package endpoint

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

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

// SearchObjects responds with one bounded batch of recursive search results.
func SearchObjects(services ObjectServices, reader objects.ListingReader) http.HandlerFunc {
	type searchItem struct {
		Key      string `json:"key"`
		Size     int64  `json:"size"`
		Modified string `json:"modified"`
	}
	type searchResponse struct {
		Items     []searchItem `json:"items"`
		NextToken string       `json:"nextToken"`
		Scanned   int          `json:"scanned"`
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
		result, err := service.Search(r.Context(), id.Credential.Kind, objects.SearchInput{
			BucketID:     input.BucketID,
			Prefix:       input.Prefix,
			Query:        input.Query,
			Continuation: input.Continuation,
		}, reader)
		if err != nil {
			httpresponse.Problem(w, transferErrorStatus(err), "cannot search objects")
			return
		}

		response := searchResponse{Items: make([]searchItem, 0, len(result.Items)), NextToken: result.NextToken, Scanned: result.Scanned}
		for _, item := range result.Items {
			response.Items = append(response.Items, searchItem{
				Key:      item.Key,
				Size:     item.Size,
				Modified: item.Modified,
			})
		}

		w.Header().Set("Cache-Control", "no-store")
		httpresponse.Respond(w, http.StatusOK, response)
	}
}
