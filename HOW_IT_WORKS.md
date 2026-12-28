# How the Docker, AWS and CI pieces work

Read this before you talk about it in an interview. Each section ends with a
question an interviewer might ask.

## The core idea: one set of handlers, three places to run them
Every file in `api/` is written for Vercel: it gets a `req` and a `res` and
calls things like `res.status(200).json(...)`. Instead of rewriting them,
`server/shim.ts` builds fake `req`/`res` objects with the same methods, and
`server/routes.ts` maps URLs to handlers. Now the same code runs:

| Where | Entry point | How a request gets in |
| --- | --- | --- |
| Vercel | `api/*.ts` directly | Vercel calls the file |
| Docker | `server/node.ts` | Node's built-in `http` server |
| AWS Lambda | `server/lambda.ts` | API Gateway sends an event object |

`routes.ts` also copies the `vercel.json` rewrites: `/api/airnow/aq/...`
becomes `/api/airnow?upstreamPath=/aq/...`, which is what the handler expects.

*Q: Why not just rewrite the handlers for Express or Lambda?* Because a
small adapter layer keeps one source of truth. A bug fixed in `api/airnow.ts`
is fixed everywhere, and there's one set of tests.

## Docker (`Dockerfile`)
A **multi-stage build**:
1. The `build` stage installs every dependency and builds the React app
   (`dist/`) and bundles the server into one file with esbuild
   (`dist-server/server.mjs`).
2. The final stage starts from a clean `node:24-alpine` image and copies
   only those two folders in, so there's no source code or dev tools in the image.

It runs as the non-root `node` user and has a `HEALTHCHECK` that hits
`/healthz`. Try it: `docker build -t mframapa . && docker run -p 8080:8080 --env-file .env mframapa`.

*Q: Why two stages?* A smaller image is faster to pull and has less attack
surface, because compilers and dev dependencies never ship.

## AWS Lambda + API Gateway (`template.yaml`)
This is an **AWS SAM** template (infrastructure as code). It creates:
- one Lambda function running `dist-lambda/index.mjs` (Node 24, ARM)
- an HTTP API in API Gateway that sends `ANY /api/{proxy+}` to that function
- CORS limited to your front-end origin
- a CloudWatch log group that keeps logs for 14 days

API keys are passed in as `NoEcho` parameters, so they never appear in the
template or the console output.

*Q: Serverless vs. a container, when would you pick each?* Lambda is great
for spiky, low-traffic APIs like this one: you pay per request and it scales
to zero. A container is better for long-running processes or steady traffic.

## CI/CD (`.github/workflows/`)
- `ci.yml` runs on every push and PR: `npm ci`, the 55 tests, type-check and
  build, bundle both servers, lint the AWS template with `cfn-lint`, then build
  the Docker image and smoke-test the running container.
- `deploy-aws.yml` (manual for now) logs in to AWS with **OIDC**: GitHub asks
  AWS for a short-lived token, so no permanent AWS keys are stored anywhere.
  Then it runs `sam deploy`.

*Q: Why OIDC instead of access keys?* Long-lived keys can leak and work until
someone rotates them. OIDC tokens expire within the hour and only work from
this repo.

## Things fixed along the way
- `package-lock.json` was out of sync with `package.json` (vitest and jsdom
  missing), so `npm ci` failed. It's regenerated.
- `server/node.ts` resolves each requested file and refuses anything outside
  `dist/`, so a path-traversal request like `/../../etc/passwd` can't read
  files from the container. A test request confirmed it.

## What you can honestly say on your resume
"Containerized Mframapa with a multi-stage Docker build and deployed its API
to AWS Lambda + API Gateway using an AWS SAM template, with a GitHub Actions
pipeline (tests, build, cfn-lint, container smoke test) and OIDC-based deploys."
Only use that line once you've done the AWS steps and can explain each part.
