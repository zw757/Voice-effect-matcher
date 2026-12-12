import handleRequest from "../server.mjs";

export default function audio(req, res) {
  const file = new URL(req.url, "http://localhost").searchParams.get("file");
  req.url = "/audio/" + encodeURIComponent(file || "");
  return handleRequest(req, res);
}
