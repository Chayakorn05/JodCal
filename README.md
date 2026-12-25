# JodCal

[![CI](https://github.com/Chayakorn05/JodCal/actions/workflows/ci.yml/badge.svg)](https://github.com/Chayakorn05/JodCal/actions/workflows/ci.yml)

A mobile-first web app for tracking meals, exercise and body weight.

**Live app:** https://jodcal-theta.vercel.app (sign-up needs an invite code)

## What problem does it solve?

It is hard to know how much you have eaten when the food has no label. JodCal has a database of Thai dishes and common foods, and shows how many calories you have left today. The interface is in Thai.

## Screenshots

| Today | Log a meal | Energy trend | Input check |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/home.png" width="190" alt="Home page with calories left, macros and sugar for today"> | <img src="docs/screenshots/log-meal.png" width="190" alt="Meal form with a dish from the food database and its data source"> | <img src="docs/screenshots/nutrition.png" width="190" alt="Bar chart of energy per day against the daily goal"> | <img src="docs/screenshots/validation.png" width="190" alt="Goal form with an error because the macros do not match the calorie goal"> |

*The real app at phone size, with sample data.*

## Main features

- Search 287 foods, scan a barcode, or let AI estimate a meal from a photo. You can edit the AI result before saving.
- Set a calorie goal from your body data and activity level, or enter your own calories and macros.
- See charts for energy, protein, weight and BMI.
- Save new meals without internet. They are sent the next time you open the app online.
- Get meal reminders, download your data, or delete your account.

## Tech stack

| Part | Tools |
|---|---|
| Frontend | React, TypeScript, Vite, PWA |
| Backend | Node.js, Hono, Zod |
| Database | PostgreSQL (Supabase), Drizzle ORM |
| Tests | Vitest, Playwright |
| CI and hosting | GitHub Actions, Vercel |

## How it works

```text
Browser (React) ──> API (Hono on Vercel) ──> PostgreSQL + private photo storage (Supabase)
                          ├──> AI service (OpenAI-compatible API)
                          └──> Open Food Facts (barcodes)
```

- `src/client` is the web app, `src/server` is the API, and `src/shared` has the validation rules and formulas that both use.
- The server calculates all saved values again. It does not trust numbers from the browser.
- Each user can only read and change their own data.

## Run it locally

You need Node.js 22. You do not need to install PostgreSQL, because the app creates a local database in `data/`.

```bash
npm install
npm run dev
```

Open http://localhost:5173 and create an account. No invite code is needed locally. AI features stay off until you copy `.env.example` to `.env` and add your own AI settings.

## Run the tests

```bash
npm run typecheck
npm test
npm run test:e2e
```

`npm test` checks the formulas and the API. `npm run test:e2e` tests the pages in a real browser and needs Google Chrome. CI runs all of them on every pull request.

## Current limitations

- AI results are estimates. So are 15 dishes in the food database and the sugar values of many others.
- Editing, deleting, and logging weight or exercise need internet.
- There is no "forgot password" email. An admin must reset the password.
- The camera and reminders were tested on an Android emulator, but not fully on real phones.

More details (in Thai): [deployment and backup](DEPLOY.md) · [progress and test notes](docs/PROGRESS.md)
