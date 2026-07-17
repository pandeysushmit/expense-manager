# Expense Manager

A full-stack monthly expense manager built with a browser frontend and a local Node.js API. The app tracks income, expenses, budgets, accounts, bills, backups, CSV exports, and CSV imports.

## Run

```bash
npm install
npm start
```

Open:

```text
http://localhost:3000
```

## Scripts

```bash
npm run check
```

Checks the JavaScript syntax for the backend and frontend.

## CSV Import

Use `Backup > Import CSV` to import either:

- App exports with `date,type,category,account,amount,note`.
- `AcctStatement*` bank statements with `TranDate` or `Txn Date`, `PARTICULARS`, `DR`, and `CR`.
- `PNBONE*` bank statements with `Txn Date`, `Description`, `Dr Amount`, and `Cr Amount`.

Debits are imported as expenses, credits as income, and the account name is derived from the CSV filename.

## API

- `GET /api/health` checks that the server is running.
- `GET /api/state` returns the saved expense manager data.
- `PUT /api/state` replaces the saved expense manager data.
- `POST /api/reset` restores demo data.

## MongoDB

The app now stores data in a local MongoDB database.

Default connection:

```text
mongodb://127.0.0.1:27017
```

Default database and collection:

```text
expense_manager.state
```

Optional environment variables:

- `MONGO_URI`
- `MONGO_DB_NAME`
- `MONGO_COLLECTION`
