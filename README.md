# Elephant in Mind

The website at elephantinmind.com. It hosts assessments for professional development programs. The first one is the DISC Assessment at `/disc/`.

It runs on Cloudflare as a single Worker with static files. Pushing to the `main` branch deploys it.

## What is where

| Path | What it holds |
| --- | --- |
| `public/` | The pages people see: the landing page, the DISC assessment pages, styles, fonts and logo |
| `src/index.js` | Entry point. Sends `/api/disc/*` to the DISC code and everything else to the static files |
| `src/disc/api.js` | DISC server code: sign-in, question delivery, scoring, report, PDF, email, admin |
| `src/disc/scoring.mjs` | The scoring rules. Every cutoff is in `SETTINGS` at the top |
| `src/disc/render.mjs` | Builds the report HTML |
| `src/disc/data/` | The 80 questions and all report wording |
| `src/lib/` | Shared pieces: signed tokens, PDF rendering, email sending |
| `src/generated/` | Built file: report styles with fonts embedded, and the logo. Rebuild with `npm run build:assets` |
| `test/` | `npm test` runs the server checks. `node test/dev-server.mjs` runs the site locally with email and PDF stubbed |

## How a participant's answers are handled

1. The participant enters the shared password. The server returns a signed token valid for 12 hours.
2. The browser receives the questions with numbered options. It is never told which option belongs to which style.
3. On submit, the server scores the answers, builds the report, renders a PDF, and emails it to the participant with a blind copy to the administrator.
4. Nothing about the participant is stored. The only stored data is the participant password, the administrator email, and any question edits.

## Cloudflare settings this site relies on

- **Secret `ADMIN_PASSWORD`**: the administrator's password for `/disc/#admin`. Set in the Cloudflare dashboard under the Worker's Settings, Variables and Secrets. Changing it signs everyone out.
- **KV namespace bound as `STORE`**: created automatically on first deploy.
- **Browser Run bound as `BROWSER`**: renders the PDF.
- **Email Sending bound as `EMAIL`**: the domain must be onboarded under Email Service, Email Sending. Emailing participants needs the Workers Paid plan.
- **Variables** in `wrangler.jsonc`: the sender address and name, the default administrator email, and the time zone used for the report date.

## Adding another assessment

Give it its own folder under `src/` and `public/`, its own `/api/<name>/` prefix in `src/index.js`, its own keys in the store (prefix them with `<name>:`), and a tile on the landing page.

## Changing wording

Question wording can be changed on the admin page. Report wording lives in `src/disc/data/report_content.json`. The printed booklet, answer key and paper report copies are produced separately and need reissuing after any wording change.
