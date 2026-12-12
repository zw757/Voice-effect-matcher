import handleRequest from "../server.mjs";

export default function match(req, res) {
  req.url = "/api/match";
  return handleRequest(req, res);
}
