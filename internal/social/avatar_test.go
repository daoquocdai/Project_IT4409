package social

import (
	"bytes"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestReadAvatar(t *testing.T) {
	gin.SetMode(gin.TestMode)
	makePNG := func(width int) []byte {
		var buf bytes.Buffer
		if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, width, 1))); err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}
	for _, tc := range []struct {
		name   string
		body   []byte
		status int
	}{
		{"valid PNG", makePNG(10), http.StatusOK},
		{"invalid image", []byte("not an image"), http.StatusBadRequest},
		{"excessive dimensions", makePNG(4097), http.StatusBadRequest},
		{"excessive size", make([]byte, 2<<20+1), http.StatusRequestEntityTooLarge},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPut, "/account/avatar", bytes.NewReader(tc.body))
			data, ok := ReadAvatar(c)
			if w.Code != tc.status || ok != (tc.status == http.StatusOK) {
				t.Fatalf("status=%d ok=%v; expected status=%d", w.Code, ok, tc.status)
			}
			if ok && !bytes.Equal(data, tc.body) {
				t.Fatal("returned image differs from uploaded bytes")
			}
		})
	}
}
