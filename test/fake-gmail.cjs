// Stand-in for Google's token and Gmail endpoints, for local trials and tests.
// It accepts any OAuth credentials, delivers nothing and shows each email at
// http://localhost:8025. Never use it on a public server.
const http = require("node:http");

const port = Number(process.env.PORT || 8025);
const messages = [];

function decodeMessage(raw) {
  const source = Buffer.from(raw, "base64url").toString("utf8");
  const header = (name) => source.match(new RegExp("^" + name + ": (.*)$", "im"))?.[1].trim() || "";
  const subject = header("Subject").replace(/=\?UTF-8\?B\?(.*?)\?=/i, (_, value) => Buffer.from(value, "base64").toString("utf8"));
  // The first base64 body is always the plain-text version.
  const body = source.match(/Content-Type: text\/plain[\s\S]*?\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/i)?.[1] || "";
  const text = Buffer.from(body, "base64").toString("utf8");
  return { to: header("To"), subject, text, code: text.match(/\b\d{6}\b/)?.[0] || "", at: new Date().toISOString() };
}

const escape = (value) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const json = (status, value) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(value));
  };
  let body = "";
  for await (const chunk of request) body += chunk;
  if (request.method === "POST" && url.pathname === "/token") {
    return json(200, { access_token: "test", token_type: "Bearer", expires_in: 3600 });
  }
  if (request.method === "POST" && url.pathname === "/gmail/v1/users/me/messages/send") {
    try { messages.push(decodeMessage(JSON.parse(body).raw)); } catch { return json(400, { error: { message: "invalid message" } }); }
    if (messages.length > 200) messages.shift();
    return json(200, { id: String(messages.length) });
  }
  if (url.pathname === "/messages") {
    const to = url.searchParams.get("to");
    return json(200, messages.filter((message) => !to || message.to === to));
  }
  if (url.pathname === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    const list = messages.toReversed().map((m) => `<article><h2>${escape(m.subject)}</h2><p>Đến: ${escape(m.to)} · ${escape(m.at)}</p><pre>${escape(m.text)}</pre></article>`).join("");
    return response.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Hộp thư thử</title><style>body{font:16px system-ui;max-width:640px;margin:24px auto;padding:0 16px}article{border-top:1px solid #ccc}pre{white-space:pre-wrap;font:inherit}h2{font-size:1rem}</style><h1>Hộp thư thử</h1><p>Email của Mini Hermes khi chạy thử, không gửi ra ngoài.</p>${list || "<p>Chưa có email nào.</p>"}`);
  }
  json(404, { error: { message: "not found" } });
}).listen(port, () => console.log("fake Gmail listening on " + port));
