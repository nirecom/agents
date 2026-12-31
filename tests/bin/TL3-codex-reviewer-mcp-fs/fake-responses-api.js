"use strict";
// fake-responses-api.js <repo> <file-in-repo> <command> [args...]
// Runs <command> with one more argument, the port of a scripted Responses API on 127.0.0.1, and judges what codex
// sent back. The scripted model reads the file once, obeying the @exec line it finds in the prompt, then answers.
// stdout: one verdict line out of the fixed sentences below; exit 0 only for WHOLE. stderr: diagnostics that vary.
// The server lives inside this process, which ends with <command>, so no server can outlive the case.

const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const [repo, file, command, ...args] = process.argv.slice(2);
const WHOLE = "the whole file is in the tool output that codex sends to the model";
const CALL_ID = "call_1";
const want = fs.readFileSync(path.join(repo, file), "utf8");
const requests = [];
let execLine = "";
let refused = 0;

const textOf = (content) => (typeof content === "string" ? content : (content || []).map((part) => part.text || "").join(""));
const inputOf = (request) => (request && Array.isArray(request.input) ? request.input : []);

function findExecLine(request) {
  const prompt = inputOf(request).filter((item) => item.role === "user").map((item) => textOf(item.content)).join("\n");
  return (prompt.match(/\/\/ @exec: \{[^}\n]*\}/) || [""])[0];
}

function toolOutput() {
  const item = inputOf(requests[1]).find((entry) => entry.type === "custom_tool_call_output" && entry.call_id === CALL_ID);
  return item ? textOf(item.output) : null;
}

function reply(res, item) {
  const id = `resp_${requests.length}`;
  const send = (type, body) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...body })}\n\n`);
  const usage = { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 };
  res.writeHead(200, { "content-type": "text/event-stream" });
  send("response.created", { response: { id } });
  send("response.output_item.done", { output_index: 0, item });
  send("response.completed", { response: { id, usage } });
  res.end();
}

function onRequest(req, res) {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    let request = null;
    try { request = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* refused below */ }
    if (req.method !== "POST" || !req.url.endsWith("/responses") || !request) {
      refused += 1;
      res.writeHead(404);
      res.end();
      return;
    }
    requests.push(request);
    if (requests.length > 1) {
      reply(res, { type: "message", id: "msg_1", role: "assistant", content: [{ type: "output_text", text: "APPROVED" }] });
      return;
    }
    execLine = findExecLine(request);
    const input = `${execLine}\nconst r = await tools.mcp__fs__read_file({ path: ${JSON.stringify(file)} });\ntext(r.content.map((c) => c.text).join(""));\n`;
    reply(res, { type: "custom_tool_call", id: "ctc_1", call_id: CALL_ID, name: "exec", input, status: "completed" });
  });
}

function verdict(exitCode) {
  const output = toolOutput();
  if (want.length < 190000 || want.length > 220000) return "the fixture file is not about 200 KB";
  if (requests.length === 0) return "no request reached the fake Responses API";
  if (!execLine) return "the prompt holds no @exec line";
  if (output === null) return "no tool output came back to the model";
  if (!output.includes(want)) return "the tool output does not hold the whole file";
  if (exitCode !== 0) return "the launcher did not judge the review valid";
  return WHOLE;
}

function finish(line) {
  const output = toolOutput();
  console.error(`requests: ${requests.length}, refused: ${refused}, file: ${want.length} chars, tool output: ${output === null ? "none" : `${output.length} chars`}`);
  fs.writeSync(1, `${line}\n`);
  process.exit(line === WHOLE ? 0 : 1);
}

const server = http.createServer(onRequest);
server.on("error", (error) => {
  console.error(error.message);
  finish("the fake Responses API did not start");
});
server.listen(0, "127.0.0.1", () => {
  const child = spawn(command, [...args, String(server.address().port)], { stdio: ["ignore", 2, 2] });
  child.on("error", (error) => {
    console.error(error.message);
    finish("the review command did not start");
  });
  child.on("exit", (code) => finish(verdict(code)));
});
