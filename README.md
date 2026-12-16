# TaskGo

Task management for small teams — boards, deadlines, calendar and progress
in one calm workspace.

**Live:** https://taskgo-kappa.vercel.app

## Features

- Kanban boards (To Do / In Process / In Review / Completed) with
  drag-and-drop, quick add, tags and filters
- Dashboard with live stats, completion progress and activity feed
- Task list, calendar and reports views
- Subtasks/checklists, recurring tasks and board templates
- Team workspaces with invite links, roles and member assignments
- Comments with @mentions and in-app notifications
- Due-date reminders for assigned tasks
- Subscription plans with seat limits and hosted checkout

## Tech

- Static frontend (HTML/CSS/JavaScript, no build step)
- Serverless API functions in `api/`
- Postgres database for accounts, workspaces, tasks and billing state
- Subscription billing through a merchant-of-record payment provider

## Run locally

Serve the folder with any static server for the frontend:

```sh
python3 -m http.server 8000
```

The API is a set of serverless functions in `api/`; run them with your
preferred serverless runtime locally, with your own environment variables.

## Tests

```sh
node test/api.test.js
```

The test suite runs the API handlers against a local SQLite database with
the same SQL used in production.

## Configuration

Configure database and billing credentials through your hosting
provider's environment settings — never commit real values.

## Security

Passwords are hashed with scrypt and per-user salts. Session tokens are
random, stored hashed, and sent as httpOnly cookies. Every workspace
query checks membership. Billing webhooks are verified with HMAC
signatures and processed idempotently.

## License

Copyright © 2026 TaskGo. All rights reserved.
