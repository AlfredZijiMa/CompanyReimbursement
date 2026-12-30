# Engineering notes

[Start the demo](../README.md) · [中文说明](../README.zh-CN.md) · [User guide](../frontend/public/assets/user-manual.html)

## Follow one claim

1. Sign in as `demo_requester`. Open **My reimbursements**, choose the draft for gift wrapping and inspect the generated receipt. The draft has a temporary number.
2. Submit it under **Others** for FACET. The first submission allocates a permanent company number. Search for this number when switching accounts.
3. Under **Review & approval**, `demo_head` can approve the claim or return it with a reason. If returned, correct it as the applicant and submit it again. The ticket keeps its number and records a new review cycle.
4. Continue with `demo_accounting`, `demo_director` and finally `demo_accounting`. The final reviewer checks the approved total and makes the ticket ready for payment.
5. In **Accounting reports**, open **Outstanding dispatches** as `demo_cashier`. Select just this claim and record a simulated collection. Check the saved report in **Report history**, then archive the paid ticket as the applicant.

The two other sample policies start with HR for **Trip / Car** and the applicant's selected arranger for **Commuting**. An administrator can edit the routes under **Reimbursement workflow management**. Existing claims keep their recorded review history.

## Where the code lives

| Concern | Entry points |
| --- | --- |
| Setup and serving | [app.py](../app.py), [bootstrap.py](../scripts/bootstrap.py), [run.py](../backend/run.py) |
| Flask application, configuration and SQLite | [Application factory](../backend/__init__.py), [config.py](../backend/config.py), [database connection](../backend/models/__init__.py), [migrations](../migrations) |
| Synthetic accounts, policies and receipts | [demo.py](../demo.py), [showcase.py](../backend/showcase.py) |
| Authentication, authorization and audit | [Routes](../backend/routes/__init__.py), [authorization.py](../backend/authorization.py), [observability.py](../backend/observability.py) |
| Claims and money | [tickets.py](../backend/tickets.py), [domain.py](../backend/domain.py), [trip_policy.py](../backend/trip_policy.py) |
| Workflow, accounts and reports | [workflow_graph.py](../backend/workflow_graph.py), [management.py](../backend/management.py), [insights.py](../backend/insights.py) |
| Uploads and evidence | [files.py](../backend/files.py), [attachment_storage.py](../backend/attachment_storage.py), [document_preview.py](../backend/document_preview.py), [signed_reports.py](../backend/signed_reports.py) |
| Browser UI | [Navigation](../frontend/src/main.tsx), [inbox](../frontend/src/reimbursements.tsx), [claim detail](../frontend/src/detail.tsx), [accounting reports](../frontend/src/accounting-reports.tsx), [brand styles](../frontend/src/atelier.css) |

## Runtime settings

The launcher starts one Waitress service for the React build and `/api/v1`. The authenticated cookie is scoped by the name `facet_reimbursement_session` so the procurement and reimbursement apps can run on different ports of the same host. Sessions last eight hours. Read-only responses never renew the cookie, so an outstanding notification request cannot restore an old session after sign-out. Use `GET /api/v1/health` to check the service. The frontend fonts, artwork and PDF viewer assets are served locally.

| Setting | Default | Effect |
| --- | --- | --- |
| `--host`, `--port` | `0.0.0.0`, `5000` | Override the values in `app.py` for one launch. Use `127.0.0.1` to limit access to this computer. |
| `FACET_ENV` | Unset | `production` prevents automatic demo creation. The application still expects an existing FACET demo. |
| `FACET_SECRET_KEY` | Generated `session.key` | Optional replacement of at least 32 characters. Rotating the signing key ends existing sessions. |
| `FACET_COOKIE_SECURE` | `false` | Use `true` when serving over HTTPS. Plain HTTP clients will then be unable to keep a normal session. |
| `FACET_LOG_LEVEL` | `INFO` | Controls console and rotating file logs in `instance/logs/backend.log`. |
| `FACET_API_PORT` | `5000` | Vite's development proxy target on the loopback address. |
| `VITE_PORT` | `5173` | Vite development server port. |

The service reads an optional local `.env` at the repository root. Keep it private. Waitress serves HTTP. The sample accounts share credentials, so use only fictional information on a trusted network. The runtime logs include request identifiers, route names, usernames, peer addresses, timing and status. Logs rotate at 5 MiB with five backups. Keep them separate from the append-only business audit trail.

## Analytics assistant

In the regular app, `FACET_RAG_MODE` defaults to `off`. Unknown values disable the panel. Set the mode in the root `.env` or your shell and restart the service. Shell values take precedence. Use `python app.py --host 127.0.0.1` for a local session. Keep all data synthetic.

- `fixture` answers the three suggested questions in each language using scripted matches and local policy text. It requires no API key.
- `deepseek` requires `DEEPSEEK_API_KEY` in the server environment. The optional `DEEPSEEK_MODEL` defaults to `deepseek-flash`. Use [DeepSeek's chat API](https://api-docs.deepseek.com/) only with fictional questions. One request selects up to three policy IDs from the public catalog. Another uses the selected passages and language to choose a metric and explain a rule. Both send the question to DeepSeek and can incur charges. For outstanding balances and partial settlements, FACET displays the reviewed bilingual summary of the selected rule. Other generated explanations can be wrong. Compare them with the cited source.
- `off` hides the panel and disables the ask endpoint. The separate disposable preview command always runs offline.

The bottom-right button opens the assistant for every signed-in account when enabled. The sidebar calls `POST /api/v1/assistant/ask` with the session and CSRF token. Questions are independent. Analytics users get their usual company or department scope. The Analytics page supplies its last applied filters. Other staff get the same visible claims as the ticket query, including review assignments and payment grants. Register users have count, claimed and approved totals from accounting analysis. HR administrators without register access can ask about policies only. The separate `/api/v1/analytics/ask` endpoint still requires analytics permission.

The application stores chat questions, filters, explanations and metric names under the account ID in the local application database. A chat is private to that account. Everyone sharing a demo login can see that login's conversations. Reopening a chat recomputes financial values using current permissions. Delete chats in **Chat history**. Database backups include saved conversations.

### Claim analysis

Try “What is the most expensive claim, and what is the distribution of my claims?” or “我的報銷單中哪張金額最高？分佈如何？” The assistant uses claimed HKD by default. Expand **By status** to see the second breakdown. Shares show the percentage of the total amount. Counts include saved drafts for claimed amounts, exclude missing approvals for approved amounts and include only positive paid or outstanding amounts for those measures.

DeepSeek selects the measure, statistics (highest, lowest, average or median) and grouping (type, status or Hong Kong reporting month). Flask validates these choices and performs decimal calculations locally. Personal analysis is restricted to the signed-in claimant within the authorized scope. Register analysis only supports claimed and approved amounts. History stores the analysis choices and recalculates the results when reopened. The assistant uses applied Analytics filters. Search terms and status tabs on ticket lists do not change the analysis scope.

### Local policy embeddings

Run from the project root with the virtual environment active.

```powershell
python -m pip install -r backend/requirements-embeddings.txt
python -m scripts.build_embeddings
```

The builder verifies the pinned [multilingual MiniLM files](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/tree/2c4055b12046f11709e9df2c122e59ffbdc2f900) and writes 18 normalized vectors for nine bilingual policies to `instance/embeddings/policies.sqlite`. Rebuild after editing the corpus. At query time, MiniLM runs locally on CPU. Cosine similarity ranks policy IDs by their best language match. DeepSeek selects up to three sources from the top five and plans the answer. Without an index the adapter sends the full public title catalog. The index contains no claim records or chats.

The server recomputes scoped totals on each question. It supplies all displayed facts and citation URLs locally. No rows, cookies, filters or amounts are added to provider requests. Anything typed into a question can leave the computer in DeepSeek mode. Keep keys out of questions, frontend variables and tracked files.

To check the offline flow after building, run `python scripts/browser_tests.py analytics-assistant`. Inspect `artifacts/analytics-en.png`, `artifacts/analytics-zh.png` and `artifacts/analytics-comparison.json`. Provider tests use mocks.

## How data stays local

The service only opens `instance/facet/reimbursement.db`. First launch creates an empty staging directory, applies the numbered SQL migrations, hashes fresh passwords and sets up the two companies. It exercises the normal API operations to create receipts, approvals, collections and reports. After checking SQLite integrity and foreign keys, it publishes the complete directory by renaming it. A later launch reuses that directory.

A database header identifies FACET reimbursement files. This catches accidental file mix-ups. It does not authenticate a database obtained from someone else. A missing database in an existing folder, an unrelated database or linked storage causes startup to stop. Inspect and back up the directory before making changes. The test factory requires an explicit isolated database and refuses the installed demo path.

- `instance/facet/attachments` contains generated evidence and later uploads. SQLite records the relative file names, sizes and hashes. Receipt downloads require authorization. No static route serves the storage directory.
- `instance/facet/demo-password.txt` and `admin-password.txt` hold initial values. The administrator has a separate password. The login page supplies usernames only.
- `instance/facet/session.key` signs local sessions. Keep the whole instance directory out of version control and release archives.
- The manual account importer accepts a synthetic directory with username, numeric employee ID, department, supervisor and co-supervisor. Use an em dash for an absent supervisor. It requires explicit database, input and private handover paths. The launcher never invokes this utility.

## Workflow and evidence

Server-side checks enforce role, ticket visibility, assignment and revision. The UI requests a CSRF token before writes. A creation retry reuses the same idempotency key. The two company sequences allocate an `FC` or `FA` number only on first submission. Recall, correction and deletion preserve issued numbers. Audit events and submitted versions keep a record of prior decisions.

The backend uses decimal money calculations. Each foreign-currency line records its original amount, exchange rate and evidence alongside the HKD equivalent. The demo's travel limits are illustrative. Shared or ambiguous meals can require accounting review. The payment operator depends on the approved amount and configured threshold. An unresolved transfer stays with its assigned operator.

Receipts can be PNG, JPEG, BMP, PDF or DOCX. The per-file limit is 10,000,000 bytes. The 34 MiB request limit allows multipart operations. Each ticket supports up to 100 active attachments and each expense can link up to 20. A failed upload remains visible for retry or removal. The built site includes local PDF.js resources for the viewer and a sanitized DOCX preview.

## Back up and verify a copy

Stop writes before making a backup. Keep the SQLite snapshot, its sibling `.attachments` directory and `.manifest.json` file together. Use a new destination for every backup or verification copy.

```sh
python scripts/storage.py backup --database instance/facet/reimbursement.db --output backups/sample.db
python scripts/storage.py restore --source backups/sample.db --output backups/verified.db
```

The storage utility verifies database integrity, foreign keys, attachment sizes and digests. The second command creates an independent copy for inspection. Neither command changes the active service path. A snapshot excludes the signing key and initial password files. For a complete local reset or rollback, stop the service and preserve the full `instance/facet` directory privately.

## Reproduce the checks

Run these from the repository root with the project environment active. Install frontend packages first with `npm --prefix frontend ci`.

```sh
python -m pytest -q
npm --prefix frontend run check:format
npm --prefix frontend run check:i18n
npm --prefix frontend test
npm --prefix frontend run build
cd frontend
npx playwright install chromium
cd ..
python scripts/browser_tests.py
```

On a Linux runner, use `npx playwright install --with-deps chromium`. To use an existing Chrome installation, set `FACET_BROWSER=chrome` in the environment. For a focused test, run `python scripts/browser_tests.py demo workflow trip-policy`. Tests start temporary servers on random loopback ports, generate their own files and use disposable databases. The demo scenario signs into each generated account. The two standalone scenarios open [the optional walkthrough](standalone.html) with the browser offline. This separate single-file simulation has its own browser storage and does not connect to the service. Failed checks write diagnostics under the ignored `artifacts` directory.

## Prepare a source archive

In a Git checkout run

```sh
python scripts/source_release.py
python scripts/source_release.py --zip
```

The checker reads the working copies of both tracked and non-ignored untracked files. It rejects linked files, private paths, database dumps, common credential patterns and unexpected binaries. Only numbered schema migrations may be SQL files. Review screenshots in `docs/images` visually and inspect the file list before publishing. The checks supplement manual review.

The archive is `outputs/facet-reimbursement-source.zip`. It contains the application, build instructions, migrations, tests, docs and license notices. Extract it into a new folder and run `python app.py --setup` to generate a separate workspace with new passwords. Packaging leaves the Git index and remote unchanged.
