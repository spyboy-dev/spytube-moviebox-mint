# SPYTube MovieBox mint

Mint-only MovieBox rows endpoint for Vercel. Returns rows JSON with
direct CDN URLs; no video bytes pass through this host.

- `GET /health`
- `GET /moviebox?title=Deadpool%20%26%20Wolverine&year=2024&type=movie`
- `GET /moviebox?title=Squid%20Game&year=2021&type=tv&season=1&episode=1`

Deploy: import this repo into Vercel, root directory is the repo
root, framework preset Other, no build command, no env vars.
