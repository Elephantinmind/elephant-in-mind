# Elephant in Mind

The website at elephantinmind.com. It hosts assessments for professional development programs: the DISC Assessment at `/disc/`, the Emotional Intelligence Development Inventory (EIDI) at `/eidi/`, the Professional Conflict Navigation Inventory (PCNI) at `/pcni/`, the Critical Thinking and Problem Solving Index (CTPSI) at `/ctpsi/`, the Professional Time Management Inventory (PTMI) at `/ptmi/`, the Change Adaptability and Management Inventory (CAMI) at `/cami/` and the Self-Care Prioritization Inventory (SCPI) at `/scpi/`.

It runs on Cloudflare as a single Worker with static files. Pushing to the `main` branch deploys it.

## What is where

| Path | What it holds |
| --- | --- |
| `public/` | The pages people see: the landing page, the DISC pages (`public/disc/`), the EIDI pages (`public/eidi/`), the PCNI pages (`public/pcni/`), the CAMI pages (`public/cami/`), the CTPSI pages (`public/ctpsi/`), the PTMI pages (`public/ptmi/`), the SCPI pages (`public/scpi/`), styles, fonts and logo |
| `src/index.js` | Entry point. Sends `/api/disc/*` to the DISC code, `/api/eidi/*` to the EIDI code, `/api/pcni/*` to the PCNI code, `/api/cami/*` to the CAMI code, `/api/ctpsi/*` to the CTPSI code, `/api/ptmi/*` to the PTMI code, `/api/scpi/*` to the SCPI code and everything else to the static files |
| `src/disc/api.js` | DISC server code: sign-in, question delivery, scoring, report, PDF, email, admin |
| `src/disc/scoring.mjs` | The scoring rules. Every cutoff is in `SETTINGS` at the top |
| `src/disc/render.mjs` | Builds the report HTML |
| `src/disc/data/` | The 80 questions and all report wording |
| `src/eidi/api.js` | EIDI server code: sign-in, statement delivery, scoring, report, PDF, email, admin |
| `src/eidi/scoring.mjs` | The EIDI scoring rules. Every cutoff is in `SETTINGS` at the top |
| `src/eidi/render.mjs` | Builds the EIDI report HTML |
| `src/eidi/data/` | The EIDI framework (competencies, labels), the 100 statements and all report wording |
| `src/pcni/api.js` | PCNI server code: sign-in, item delivery, scoring, report, PDF, email, admin |
| `src/pcni/scoring.mjs` | The PCNI scoring rules. Every cutoff is in `SETTINGS` at the top |
| `src/pcni/render.mjs` | Builds the PCNI report HTML |
| `src/pcni/data/` | The PCNI framework (approaches, competencies, labels, parts), the 75 statements and 10 scenarios, and all report wording |
| `src/cami/api.js` | CAMI server code: sign-in, item delivery, scoring, report, PDF, email, admin |
| `src/cami/scoring.mjs` | The CAMI scoring rules. Every cutoff is in `SETTINGS` at the top |
| `src/cami/render.mjs` | Builds the CAMI report HTML |
| `src/cami/data/` | The CAMI framework (domains, competencies, labels, parts), the 96 statements and 24 scenarios with their points and reasons, and all report wording |
| `src/ctpsi/api.js` | CTPSI server code: sign-in, item delivery, scoring, report, PDF, email, admin |
| `src/ctpsi/scoring.mjs` | The CTPSI scoring rules. Every cutoff is in `SETTINGS` at the top |
| `src/ctpsi/render.mjs` | Builds the two-page CTPSI report HTML |
| `src/ctpsi/data/` | The CTPSI framework (domains, competencies, labels, parts), the 9 statements and 36 scenarios with their best-fitting responses and reasons, and all report wording |
| `src/ptmi/api.js` | PTMI server code: sign-in, item delivery, scoring, report, PDF, email, admin |
| `src/ptmi/scoring.mjs` | The PTMI scoring rules. Every cutoff is in `SETTINGS` at the top |
| `src/ptmi/render.mjs` | Builds the two-page PTMI report HTML |
| `src/ptmi/data/` | The PTMI framework (domains, dimensions, main scores, labels), the 48 statements and all report wording |
| `src/scpi/api.js` | SCPI server code: sign-in, item delivery, scoring, report, PDF, email, admin |
| `src/scpi/scoring.mjs` | The SCPI scoring rules and activity profile. Every cutoff is in `SETTINGS` at the top |
| `src/scpi/render.mjs` | Builds the four-page SCPI report HTML |
| `src/scpi/data/` | The SCPI framework (dimensions, labels, pattern rules, instructions), the 55 statements, the 15 activity questions and all report wording |
| `src/lib/` | Shared pieces: signed tokens, PDF rendering, email sending |
| `src/generated/` | Built files: report styles with fonts embedded, the logo, and the EIDI, PCNI, CAMI, CTPSI, PTMI and SCPI report styles. Rebuild with `npm run build:assets` |
| `test/` | `npm test` runs the server checks. `node test/dev-server.mjs` runs the site locally with email and PDF stubbed |

## How a participant's answers are handled

1. The participant enters the shared password. The server returns a signed token valid for 12 hours.
2. The browser receives the questions with numbered options. It is never told which option belongs to which style.
3. On submit, the server scores the answers, builds the report, renders a PDF, and emails it to the participant with a blind copy to the administrator.
4. Nothing about the participant is stored. The only stored data is the participant password, the administrator email, and any question edits.

## The EIDI

The EIDI works the same way as DISC, with these differences:

- It has its own participant password and administrator email, stored under `eidi:settings`. Its admin page is at `/eidi/#admin` and uses the same `ADMIN_PASSWORD`.
- A sign-in to one assessment does not open the other.
- Statements reach the browser under opaque keys, so the browser is never told which subcompetency a statement belongs to.
- Stored keys are `eidi:settings`, `eidi:overrides` and short-lived `eidi:sent:*` markers that stop a double email.
- The EIDI pages reuse `/disc/report.css` and `/disc/app.css` for the shared look and add `/eidi/report.css` and `/eidi/app.css`.

## The PCNI

The PCNI works the same way as the EIDI, with these differences:

- It has its own participant password and administrator email, stored under `pcni:settings`. Its admin page is at `/pcni/#admin` and uses the same `ADMIN_PASSWORD`. A sign-in to one assessment does not open another.
- It has four parts: 15 approach statements rated for everyday disagreements, the same 15 rated for heated disagreements, 60 navigation statements, and 10 scenarios with four responses each. Statements are shuffled inside each part, and each scenario's responses are shuffled.
- Statements, scenarios and scenario responses reach the browser under opaque keys, so the browser is never told what an item scores or what a response is worth.
- An approach statement has one wording used in Parts 1 and 2. Its ID ending `Q01` to `Q03` is the everyday rating and `Q04` to `Q06` is the heated rating of the same statement.
- The admin page can change the wording of a statement, a scenario or a scenario's responses. Points for responses are fixed in `src/pcni/data/questions.json`. Edits are stored under `pcni:overrides`; a scenario response is stored as `<scenario ID>#<position>`.
- Stored keys are `pcni:settings`, `pcni:overrides` and short-lived `pcni:sent:*` markers that stop a double email.
- The PCNI pages reuse `/disc/report.css` and `/disc/app.css` for the shared look and add `/pcni/report.css` and `/pcni/app.css`. After changing `public/pcni/report.css`, run `npm run build:assets` so the PDF matches.
- The report notes written for each scenario response (`report_content.json`, `scenario`) describe the original responses. If a response is reworded on the admin page so that its meaning changes, update its note there too.

## The CAMI

The CAMI works the same way as the PCNI, with these differences:

- It has its own participant password and administrator email, stored under `cami:settings`. Its admin page is at `/cami/#admin` and uses the same `ADMIN_PASSWORD`. A sign-in to one assessment does not open another.
- It has two parts: 96 statements (four for each of 24 subcompetencies) and 24 scenarios (one for each subcompetency) with four responses each. Statements are shuffled inside Part 1, scenarios inside Part 2, and each scenario's responses are shuffled.
- A subcompetency score comes from its four statements. A competency score is 80% its behavioral score (the average of its subcompetencies) and 20% its situational score (the average of its four scenarios). Domains average two competencies and the overall score averages all six.
- The report explains a scenario response with the `reason` stored beside it in `src/cami/data/questions.json`. If a response is reworded on the admin page so that its meaning changes, update its reason there too.
- Stored keys are `cami:settings`, `cami:overrides` and short-lived `cami:sent:*` markers that stop a double email.
- The CAMI pages reuse `/disc/report.css` and `/disc/app.css` for the shared look and add `/cami/report.css` and `/cami/app.css`. After changing `public/cami/report.css`, run `npm run build:assets` so the PDF matches.

## The CTPSI

The CTPSI works the same way as the CAMI, with these differences:

- It has its own participant password and administrator email, stored under `ctpsi:settings`. Its admin page is at `/ctpsi/#admin` and uses the same `ADMIN_PASSWORD`. A sign-in to one assessment does not open another.
- It is a skill test. Part 1 is 9 self-rating statements (one for each of 9 competencies) on one screen. Part 2 is 36 scenarios (four for each competency), each with its own question and four responses, of which one is the best-fitting response. Scenarios are shuffled inside Part 2 and each scenario's responses are shuffled.
- A scenario scores 100 for the best-fitting response and 0 otherwise. A competency is its count out of four. A main score, one for each of the three domains, averages its three competencies, which is the count out of 12. There is no overall score. The statements give a reported-behavior score for each domain, shown beside the main score; they never change it.
- The report names one of nine patterns (`pattern` in `scoring.mjs`), compares each main score with reported behavior, and shows one activity for each of the three lowest competencies. It never shows a scenario, a response or which response was best.
- The report is two pages and is sized to fit them. `test/ctpsi.mjs` holds word limits for the report wording. After changing report wording, `public/ctpsi/report.css` or `src/ctpsi/render.mjs`, print the sample report from the admin page and check that it is still two pages.
- The admin page can change the wording of a statement, or of a scenario, its question and its responses. Which response is best-fitting is fixed in `src/ctpsi/data/questions.json`. Edits are stored under `ctpsi:overrides`; a scenario's question is stored as `<scenario ID>?` and a response as `<scenario ID>#<position>`.
- Stored keys are `ctpsi:settings`, `ctpsi:overrides` and short-lived `ctpsi:sent:*` markers that stop a double email.
- The CTPSI pages reuse `/disc/report.css` and `/disc/app.css` for the shared look and add `/ctpsi/report.css` and `/ctpsi/app.css`. After changing `public/ctpsi/report.css`, run `npm run build:assets` so the PDF matches.

## The PTMI

The PTMI works the same way as the CTPSI, with these differences:

- It has its own participant password and administrator email, stored under `ptmi:settings`. Its admin page is at `/ptmi/#admin` and uses the same `ADMIN_PASSWORD`. A sign-in to one assessment does not open another.
- It is a self-rating assessment with no scenarios and no right answers: 48 statements, four for each of 12 dimensions, shown in four screens of 12 in a shuffled order. Each is answered Never, Rarely, Sometimes, Often, Almost Always or Not Applicable.
- A dimension is the average of its answered statements (0, 25, 50, 75, 100), from at least three of four. There are three main scores and no overall score: Disruptive Multitasking Frequency (MT01 and MT02, both needed), Procrastination Frequency (PR01 to PR04) and Prioritization Effectiveness (PT01 to PT04), the last two from at least three of their four dimensions. Backtasking (MT03) and Attention Protection (MT04) are not part of a main score.
- Two sets of labels share the same cut-offs. Frequency labels go on Disruptive Multitasking, Procrastination, MT01 to MT03 and PR01 to PR04, where a lower score is generally preferred (Backtasking has no preferred direction). Development labels go on Prioritization, MT04 and PT01 to PT04, where a higher score is preferred. Nothing is reverse-scored. The report shows a result in the preferred range in green: under 50 for the first group, 70 or above for the second.
- The report shows an interpretation for each main score, up to three most favorable dimensions, at most one of ten patterns (`matches` and `patterns` in `scoring.mjs`), and one activity for each of the three dimensions with the most room to improve (`activities`). It never shows a statement.
- The report is two pages and is sized to fit them. `test/ptmi.mjs` holds word limits for the report wording. After changing report wording, `public/ptmi/report.css` or `src/ptmi/render.mjs`, print the sample report from the admin page and check that it is still two pages.
- The admin page can change the wording of a statement. Edits are stored under `ptmi:overrides` by statement ID.
- Stored keys are `ptmi:settings`, `ptmi:overrides` and short-lived `ptmi:sent:*` markers that stop a double email.
- The PTMI pages reuse `/disc/report.css` and `/disc/app.css` for the shared look and add `/ptmi/report.css` and `/ptmi/app.css`. After changing `public/ptmi/report.css`, run `npm run build:assets` so the PDF matches.

## The SCPI

The SCPI works the same way as the PTMI, with these differences:

- It has its own participant password and administrator email, stored under `scpi:settings`. Its admin page is at `/scpi/#admin` and uses the same `ADMIN_PASSWORD`. A sign-in to one assessment does not open another.
- It has two parts. Part 1 is 55 statements (11 for each of five dimensions) on five screens of 11, answered Never to Almost Always or Not Applicable, in a new shuffled order for each participant. Part 2 is 15 activity questions on three screens of 5 (short, medium, long), in a fixed order. The first question on each Part 2 screen takes a whole number from 0 to 999; the other four take a number of days from 0 to 7.
- Part 1 is scored. A dimension score is 1 + 99 x (average answer / 4), from at least 8 of its 11 statements; the overall score is the average of the five dimension scores and needs all five. Part 2 is never scored: the report shows the three activity counts, their shares and the twelve "days out of 7" answers.
- If an activity count is smaller than a number of days on the same screen, the page shows a prompt to check. Choosing Next again continues.
- The report is four pages and is sized to fit them: scores, activity profile and recommendations on pages 1 and 2; the activity ideas on page 3; the plan worksheet on page 4. `test/scpi.mjs` holds word limits for the report wording. After changing report wording, `public/scpi/report.css` or `src/scpi/render.mjs`, print the sample report from the admin page and check that it is still four pages.
- The admin page can change the wording of a statement or an activity question. Edits are stored under `scpi:overrides` by ID.
- Stored keys are `scpi:settings`, `scpi:overrides` and short-lived `scpi:sent:*` markers that stop a double email.
- The SCPI pages reuse `/disc/report.css` and `/disc/app.css` for the shared look and add `/scpi/report.css` and `/scpi/app.css`. After changing `public/scpi/report.css`, run `npm run build:assets` so the PDF matches.

## The 7 Trials of Leadership

Address `/trials/`, admin page `/trials/#admin`. It asks no questions. A participant who has taken all seven assessments types in 49 numbers from their seven reports and receives a 9-page leadership archetype profile. Page 9 describes all thirteen archetypes and is the same in every report.

- `src/trials/data/framework.json` holds the entry screens, the 38 scores used for matching, the 13 archetypes (name, title, signature weights, balance factor, symbol drawing), the five Leadership Attributes and every setting. `src/trials/data/report_content.json` holds all report wording. Every name is in these two files.
- `src/trials/scoring.mjs` checks the entries (`validate`, `warnings`) and works out the profile (`profile`). It reuses `src/disc/scoring.mjs` to show the DISC style, strength and differential from the eight answer counts. `src/trials/render.mjs` builds the report.
- The browser receives only the entry screens. Signatures, weights and wording stay on the server.
- Report styles are in `public/trials/report.css`. Every class starts with `h7-` so that nothing collides with the shared report styles. Headings use the Lora typeface (`public/fonts/lora-latin-*.woff2`, SIL Open Font License, licence text in `public/fonts/LORA-LICENSE.txt`).
- Stored keys: `trials:settings` and short-lived `trials:sent:*`. Token role `trials-participant`. It has its own participant password. Nothing a participant types is stored.
- There is no wording editor on its admin page and no paper version.
- A change to what any of the seven reports prints means updating the entry screens in `framework.json`.
- `public/trials/7-Trials-Score-Finder.pdf` is the Score Finder job aid, linked from the name and email screen and from "Before you begin". It shows the page and heading for every number, with pictures cut from the seven sample reports. It is a finished file, not built by this repository: if the layout of any of the seven reports changes, or an entry is added or renamed, it must be made again.
- On the landing page (`public/index.html`) this tile is last, boxed (`tile-trials`), with a line above its link saying that the seven assessments must be taken first.

## Cloudflare settings this site relies on

- **Secret `ADMIN_PASSWORD`**: the administrator's password for `/disc/#admin`, `/eidi/#admin`, `/pcni/#admin`, `/cami/#admin`, `/ctpsi/#admin`, `/ptmi/#admin` and `/scpi/#admin`. Set in the Cloudflare dashboard under the Worker's Settings, Variables and Secrets. Changing it signs everyone out.
- **KV namespace bound as `STORE`**: created automatically on first deploy.
- **Browser Run bound as `BROWSER`**: renders the PDF.
- **Email Sending bound as `EMAIL`**: the domain must be onboarded under Email Service, Email Sending. Emailing participants needs the Workers Paid plan.
- **Variables** in `wrangler.jsonc`: the sender address and name, the default administrator email, and the time zone used for the report date.

## Adding another assessment

Give it its own folder under `src/` and `public/`, its own `/api/<name>/` prefix in `src/index.js`, its own keys in the store (prefix them with `<name>:`), and a tile on the landing page. The tiles appear in the order they are written in `public/index.html`, so the order can be changed there at any time.

## Changing wording

Question wording can be changed on each assessment's admin page. Report wording lives in `src/disc/data/report_content.json`, `src/eidi/data/report_content.json`, `src/pcni/data/report_content.json`, `src/cami/data/report_content.json`, `src/ctpsi/data/report_content.json`, `src/ptmi/data/report_content.json`, `src/scpi/data/report_content.json` and `src/trials/data/report_content.json`. The printed booklet, answer key and paper report copies are produced separately and need reissuing after any wording change.
