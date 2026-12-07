package catalog

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

// hostsSeen answers every request with an empty JSON document and records
// which host and path each one went to.
type hostsSeen struct{ urls []string }

func (h *hostsSeen) RoundTrip(r *http.Request) (*http.Response, error) {
	h.urls = append(h.urls, r.URL.Host+r.URL.Path)
	body := `{}`
	if strings.HasSuffix(r.URL.Path, "/me/storefront") {
		body = `{"data":[{"id":"us"}]}`
	}
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
}

// Apple throttles search on amp-api within a few fresh terms; its web player
// searches on the edge host instead, and so must Orchard. Everything else
// stays on amp-api.
func TestSearchUsesTheEdgeHost(t *testing.T) {
	seen := &hostsSeen{}
	c := New(func(context.Context) (string, string, error) { return "dev", "mut", nil }, Config{})
	c.hc = &http.Client{Transport: seen}

	if _, err := c.Search(context.Background(), "faouzia", nil, 5); err != nil {
		t.Fatal(err)
	}
	want := []string{"amp-api.music.apple.com/v1/me/storefront", "amp-api-edge.music.apple.com/v1/catalog/us/search"}
	if strings.Join(seen.urls, " ") != strings.Join(want, " ") {
		t.Fatalf("requests went to %v, want %v", seen.urls, want)
	}
}
