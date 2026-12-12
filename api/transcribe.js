import handleRequest from "../server.mjs";

export default function transcribe(req, res) {
  req.url = "/api/transcribe";
  return handleRequest(req, res);
}
