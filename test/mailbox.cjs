// Reads codes from test/fake-gmail.cjs, so tests go through the real email step.
// It uses node:http because browser tests replace globalThis.fetch.
const http = require("node:http");

function mailTo(email) {
  const base = (process.env.MAIL_TEST_URL || "http://localhost:8025").replace(/\/$/, "");
  return new Promise((resolve, reject) => {
    http.get(base + "/messages?to=" + encodeURIComponent(email), (response) => {
      let body = "";
      response.setEncoding("utf8").on("data", (chunk) => { body += chunk; }).on("end", () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    }).on("error", reject);
  });
}

// Returns the newest email to an address once more than `after` have arrived.
async function mailedCode(email, after = 0) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const messages = await mailTo(email);
    if (messages.length > after) return messages.at(-1);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("no email arrived for " + email);
}

module.exports = { mailTo, mailedCode };
