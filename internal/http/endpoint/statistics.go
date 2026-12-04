package endpoint

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/containeroo/garage-webui/internal/application/objects"
	"github.com/containeroo/garage-webui/internal/http/middleware"
	httpresponse "github.com/containeroo/garage-webui/internal/http/response"
)

// folderStatisticsRequest names a single selected virtual S3 directory.
type folderStatisticsRequest struct {
	BucketID string `json:"bucketId"`
	Prefix   string `json:"prefix"`
}

// decodeFolderStatisticsRequest rejects oversized, trailing, and unknown JSON fields.
func decodeFolderStatisticsRequest(w http.ResponseWriter, r *http.Request) (folderStatisticsRequest, error) {
	var input folderStatisticsRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSearchRequestBytes))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return folderStatisticsRequest{}, err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return folderStatisticsRequest{}, errors.New("invalid trailing statistics request data")
	}
	return input, nil
}

// FolderStatistics streams cumulative virtual-directory totals without persisting an index.
func FolderStatistics(services ObjectServices, reader objects.ListingReader) http.HandlerFunc {
	type statisticsEvent struct {
		Type string `json:"type"`
		objects.FolderStatistics
		Message string `json:"message,omitempty"`
	}

	return func(w http.ResponseWriter, r *http.Request) {
		input, err := decodeFolderStatisticsRequest(w, r)
		if err != nil {
			httpresponse.Problem(w, http.StatusBadRequest, "invalid folder statistics request")
			return
		}
		id, _ := middleware.RequestIdentity(r)
		service, err := services.ForIdentity(id)
		if err != nil {
			httpresponse.Problem(w, http.StatusForbidden, "object services unavailable")
			return
		}

		stream := newNDJSONStream(w)
		err = service.StreamFolderStatistics(r.Context(), id.Credential.Kind, input.BucketID, input.Prefix, reader, func(totals objects.FolderStatistics) error {
			return stream.Send(statisticsEvent{Type: "progress", FolderStatistics: totals})
		})
		if err != nil {
			if r.Context().Err() != nil {
				return
			}
			if !stream.started {
				status := transferErrorStatus(err)
				if errors.Is(err, objects.ErrInvalid) {
					status = http.StatusBadRequest
				}
				httpresponse.Problem(w, status, "cannot calculate folder statistics")
				return
			}
			_ = stream.Send(statisticsEvent{Type: "error", Message: "cannot calculate folder statistics"})
			return
		}
		_ = stream.Send(statisticsEvent{Type: "done"})
	}
}
