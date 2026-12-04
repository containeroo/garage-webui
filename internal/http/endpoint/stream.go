package endpoint

import (
	"encoding/json"
	"net/http"
	"time"
)

// ndjsonStream writes individually flushed events for long-running S3 scans.
// The caller must serialize concurrent Send calls before writing a response.
type ndjsonStream struct {
	writer     http.ResponseWriter
	controller *http.ResponseController
	started    bool
}

// newNDJSONStream prepares an HTTP stream without committing its response yet.
func newNDJSONStream(w http.ResponseWriter) *ndjsonStream {
	return &ndjsonStream{writer: w, controller: http.NewResponseController(w)}
}

// Send commits and flushes one event, disabling the ordinary HTTP write deadline.
func (s *ndjsonStream) Send(value any) error {
	if !s.started {
		_ = s.controller.SetWriteDeadline(time.Time{})
		s.writer.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
		s.writer.Header().Set("Cache-Control", "no-store, no-transform")
		s.writer.Header().Set("X-Accel-Buffering", "no")
		s.started = true
	}
	if err := json.NewEncoder(s.writer).Encode(value); err != nil {
		return err
	}
	return s.controller.Flush()
}
