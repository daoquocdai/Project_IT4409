package social

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestDeleteRejectsInvalidCredentialRequests(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, body := range []string{
		`{}`,
		`{"current_credential":"not-base64"}`,
		`{"current_password":"plaintext"}`,
		`{"current_credential":"invalid","user_id":"other"}`,
		`{"current_credential":"invalid"} {}`,
	} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodDelete, "/account", strings.NewReader(body))
		(Handler{}).Delete(c)
		if w.Code != http.StatusBadRequest {
			t.Errorf("invalid request: status %d", w.Code)
		}
		if strings.Contains(w.Body.String(), "plaintext") {
			t.Error("response exposed credential")
		}
	}
}
