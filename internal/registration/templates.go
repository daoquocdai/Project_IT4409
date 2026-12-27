package registration

import (
	"encoding/base64"
	"fmt"
	"html"
	"time"
)

// verificationEmail supplies both accessible plain text and a compact HTML alternative.
func verificationEmail(from, to, code string) string {
	subject := base64.StdEncoding.EncodeToString([]byte("Mini Hermes - Mã xác thực tài khoản"))
	text := fmt.Sprintf("Xin chào,\r\n\r\nMã xác thực Mini Hermes của bạn là: %s\r\nMã có hiệu lực tối đa 5 phút. Không chia sẻ mã này với bất kỳ ai.\r\n\r\nNếu bạn không yêu cầu đăng ký, hãy bỏ qua email này.\r\n", code)
	body := fmt.Sprintf(`<!doctype html><html lang="vi"><body style="margin:0;background:#eff6ff;font-family:Arial,sans-serif;color:#0f172a"><div style="max-width:520px;margin:32px auto;padding:32px;background:#fff;border-radius:18px"><strong style="color:#2563eb;font-size:20px">Mini Hermes</strong><p style="color:#64748b">Kết nối mọi lúc, mọi nơi</p><h1 style="font-size:24px">Xác thực tài khoản</h1><p>Xin chào,</p><p>Cảm ơn bạn đã đăng ký Mini Hermes. Hãy sử dụng mã sau để hoàn tất đăng ký:</p><div style="padding:20px;text-align:center;background:#eff6ff;border-radius:12px"><p style="color:#64748b">MÃ XÁC THỰC CỦA BẠN</p><strong style="font-size:32px;letter-spacing:8px;color:#2563eb">%s</strong></div><p>Mã có hiệu lực tối đa 5 phút. Không chia sẻ mã này với bất kỳ ai.</p><p>Nếu bạn không yêu cầu đăng ký, vui lòng bỏ qua email này.</p><p style="color:#64748b">Mini Hermes — Email được gửi tự động.</p></div></body></html>`, html.EscapeString(code))
	return "From: " + from + "\r\nTo: " + to + "\r\nSubject: =?UTF-8?B?" + subject + "?=\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=mini-hermes-otp\r\n\r\n--mini-hermes-otp\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + mimeBase64(text) + "--mini-hermes-otp\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + mimeBase64(body) + "--mini-hermes-otp--\r\n"
}

func loginEmail(from, to, code string) string {
	return plainEmail(from, to, "Mini Hermes - Mã đăng nhập bằng Gmail",
		fmt.Sprintf("Xin chào,\r\n\r\nMã đăng nhập Mini Hermes của bạn là: %s\r\nMã có hiệu lực tối đa 5 phút. Không chia sẻ mã này với bất kỳ ai.\r\n\r\nNếu bạn không yêu cầu đăng nhập, hãy bỏ qua email này. Nếu không có mật khẩu của bạn, người khác không thể đăng nhập.\r\n", code))
}

func passwordResetEmail(from, to, code string) string {
	return plainEmail(from, to, "Mini Hermes - Mã đặt lại mật khẩu", fmt.Sprintf("Xin chào,\r\n\r\nMã đặt lại mật khẩu Mini Hermes của bạn là: %s\r\nMã có hiệu lực tối đa 5 phút. Không chia sẻ mã này với bất kỳ ai.\r\n\r\nNếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.\r\n", code))
}

func passwordChangeEmail(from, to string, changedAt time.Time) string {
	return plainEmail(from, to, "Mini Hermes - Thông báo đổi mật khẩu", fmt.Sprintf("Xin chào,\r\n\r\nMật khẩu Mini Hermes đã được thay đổi vào %s.\r\nNếu bạn không thực hiện thay đổi này, hãy liên hệ nhóm vận hành ngay và kiểm tra tài khoản.\r\n\r\nMini Hermes — Email được gửi tự động.\r\n", changedAt.UTC().Format(time.RFC3339)))
}

func plainEmail(from, to, subject, body string) string {
	subject = base64.StdEncoding.EncodeToString([]byte(subject))
	return "From: " + from + "\r\nTo: " + to + "\r\nSubject: =?UTF-8?B?" + subject + "?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + mimeBase64(body)
}

func mimeBase64(value string) string {
	encoded := base64.StdEncoding.EncodeToString([]byte(value))
	result := ""
	for len(encoded) > 76 {
		result += encoded[:76] + "\r\n"
		encoded = encoded[76:]
	}
	return result + encoded + "\r\n"
}
