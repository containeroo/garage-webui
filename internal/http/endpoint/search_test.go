package endpoint

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/containeroo/garage-webui/internal/application/objects"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDecodeSearchRequest(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name  string
		body  string
		valid bool
	}{
		{"valid", `{"bucketId":"bucket","prefix":"folder/","query":"file","continuationToken":"next"}`, true},
		{"empty query", `{"query":"  "}`, false},
		{"query at limit", `{"query":"` + strings.Repeat("a", objects.MaxSearchQueryBytes) + `"}`, true},
		{"query over limit", `{"query":"` + strings.Repeat("a", objects.MaxSearchQueryBytes+1) + `"}`, false},
		{"oversized body", `{"query":"file","prefix":"` + strings.Repeat("a", maxSearchRequestBytes) + `"}`, false},
		{"unknown field", `{"query":"file","unknown":true}`, false},
		{"trailing JSON", `{"query":"file"}{}`, false},
		{"malformed JSON", `{"query":`, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			request := httptest.NewRequest("POST", "/", strings.NewReader(tc.body))
			_, err := decodeSearchRequest(httptest.NewRecorder(), request)
			if tc.valid {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
}

func TestDecodeSearchRequestDoesNotReuseFields(t *testing.T) {
	t.Parallel()
	decode := func(body string) searchRequest {
		request := httptest.NewRequest("POST", "/", strings.NewReader(body))
		input, err := decodeSearchRequest(httptest.NewRecorder(), request)
		require.NoError(t, err)
		return input
	}
	assert.Equal(t, "previous", decode(`{"query":"file","continuationToken":"previous"}`).Continuation)
	assert.Empty(t, decode(`{"query":"file"}`).Continuation)
}
