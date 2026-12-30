# FACET · 棱光珠宝

**A bilingual expense reimbursement app built with Flask, React and SQLite.** Follow a claim from an itemized receipt through review, payment and the weekly accounts. Switch between English and Traditional Chinese at any time.

[中文说明](README.zh-CN.md) · [Engineering notes](docs/engineering.md) · [Demo guide](frontend/public/assets/user-manual.html) · [Offline walkthrough](docs/standalone.html) · [MIT license](LICENSE)

## FACET Assistant · AI chatbot

Ask **“What is the highest claim and how are claims distributed by type and status?”** In this demo, the director can see 13 claims totaling HKD 6,693.40. The largest is HKD 2,180.00.

[![Reimbursement analytics with the FACET Assistant sidebar showing the highest claim and breakdowns by type and status](docs/images/assistant-en.png)](docs/images/assistant-en.png)

DeepSeek interprets the question. FACET calculates the amounts locally using the signed-in account’s permissions and applied Analytics filters. For policy questions, expand **Source** to check the rule behind the answer.

[Try the offline examples without an API key](#try-facet-assistant) · [Full-size view](docs/images/assistant-en.png) · [Traditional Chinese policy example](docs/images/assistant-zh.png)

## What you can explore

- **Employees** save drafts, link receipts to multiple expenses, enter exchange rates, preview travel allowances and print a claim summary. They can recall a submission, correct returned expenses and archive paid claims.
- **Reviewers** compare expenses with evidence, approve or return a claim and see the decision history. The first reviewer depends on the claim type.
- **Accounting and payment teams** confirm adjustments, review totals in HKD, handle settlements in the requested currencies and print signature sheets and weekly reports.
- **Administrators** manage accounts, supervisors, permissions, companies, approval routes and payment assignments. The register retains issued ticket numbers and their history.

The businesses, departments, accounts, expenses, receipts and rates are fictional. Payment actions only update the local demo. No bank connection is involved.

![My reimbursements with counts, filters, claimed amounts and outstanding reviews](docs/images/inbox.png)

## Try it without installation

Save [standalone.html](docs/standalone.html) and open it directly in a browser. Use **Explore as** to switch roles. This single-file walkthrough has its own simplified review process, sample numbers and local browser storage. Use the full app below to try company numbering, evidence checks, currency settlement and account permissions. The AI chatbot requires the Flask app.

## Run locally

Install **Python 3.13** and **Node.js 24** with npm. From the project root, run

```sh
python app.py --setup
```

Setup creates `.venv`, installs the Python packages, runs `npm ci`, builds the frontend and starts Waitress. Use `python3` on macOS or Linux if needed. The first launch applies the migrations and creates 10 accounts, 13 claims and 13 matching receipts. Later launches keep your changes.

![Centered FACET reimbursement sign-in form with a demo role picker](docs/images/sign-in.jpg)

In PyCharm, select the project virtual environment and run [app.py](app.py). To start again from a terminal, use `.\.venv\Scripts\python.exe app.py` on Windows or `.venv/bin/python app.py` on macOS and Linux.

<details>
<summary>Manual installation on Windows</summary>

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe app.py
```

</details>

<details>
<summary>Manual installation on macOS and Linux</summary>

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
python app.py
```

</details>

Open [the sign-in page](http://127.0.0.1:5000/login) and use the prefilled requester account. To switch, open **Demo roles** beside **Username**. The buttons fill in usernames only. In another terminal on the server computer, read the generated password for `demo_requester`.

```powershell
Get-Content .\instance\facet\demo-password.txt
```

On macOS and Linux use `cat instance/facet/demo-password.txt`. The nine non-admin accounts share this initial password. The separate password for `demo_admin` is in `instance/facet/admin-password.txt`. The files contain initial values only.

### Local network and ports

The default address is `0.0.0.0` on port `5000`, so the server also prints available LAN addresses. Use synthetic data on a trusted network. For a local-only session or when port 5000 is busy, run `python app.py --setup --host 127.0.0.1 --port 5085` and open [port 5085](http://127.0.0.1:5085/login). Omit `--setup` on later launches from the virtual environment.

## Five-minute tour

Sign out from the account menu at the bottom of the sidebar to switch roles, or use separate browser profiles. The examples below describe a new demo. Approvals and payment actions change the local records.

| Account | Example | What to try |
| --- | --- | --- |
| `demo_requester` | Draft · FC000009 | Edit a draft, then inspect the returned printing expense and its reason. |
| `demo_head` | FC000008 | Review a purchase of velvet trays under **Review & approval**. |
| `demo_hr` | FC000007 | Check the trade fair train fare in **Trip / Car**. |
| `demo_arranger` | FA000003 | Review the workshop shuttle arranged for **Commuting**. |
| `demo_accounting` | FC000006 · FC000004 | Review a shuttle claim and inspect the capped rail lunch at final accounting. |
| `demo_director` | FC000005 | Inspect the executive decision, then open company analytics. |
| `demo_cashier` | FC000003 | Open **Accounting reports** and compare the HKD and USD amounts due. |
| `demo_treasury` | FA000002 · FA000001 | Inspect a larger dispatch and a transfer in progress. |
| `demo_studio` | FA000002 | Check the applicant's view of the lighting claim. |
| `demo_admin` | Both companies | Inspect permissions, workflow settings, dispatch assignments and the audit log. |

FACET issues numbers starting with `FC`. FACET Atelier uses `FA`. The two independent sequences demonstrate multi-company claims. In the sample policy, the cashier handles up to HKD 1,000 and treasury handles larger amounts.

![Company-wide analytics showing claim totals and the distribution by status](docs/images/monitor.png)

## Try FACET Assistant

After [local setup](#run-locally), activate the project virtual environment and run `python -m scripts.assistant_demo` from the repository root. Open [the local preview](http://127.0.0.1:5085/login) and use `demo_director` with the temporary password file printed in the terminal. This preview always uses a fresh database and offline examples. Stop it with Ctrl+C.

Click **Ask FACET** at the bottom right of any signed-in page. Use **Chat history** to reopen or delete a conversation, **+ New chat** to start another, and the chevron to collapse the sidebar. Questions are handled individually. Your account determines which totals are available.

As the director, open **Analytics**, ask **How much is unpaid and what counts?** and expand **Source**. Select **Commuting**, press **Apply** and ask again. Switching to **繁體中文** gives you the same three questions in Traditional Chinese.

The regular app has the assistant switched off by default. Set `FACET_RAG_MODE=fixture` for scripted examples. For free-form questions like the one pictured above, set `FACET_RAG_MODE=deepseek` and `DEEPSEEK_API_KEY` in your private server-side `.env` at the project root. Restart the service after changing modes. DeepSeek receives your questions, so use fictional data only.

See [assistant configuration](docs/engineering.md#analytics-assistant) to enable offline examples or DeepSeek with a local bilingual embedding index in the regular app.

## Development

Waitress serves the compiled UI and `/api/v1` together. For hot reload, run `npm --prefix frontend run dev` in a second terminal and open [Vite](http://127.0.0.1:5173). Set `FACET_API_PORT` in that terminal if the backend uses a different port. Rebuild to update the compiled site.

With the virtual environment active, run

```sh
python -m pytest -q
npm --prefix frontend test
npm --prefix frontend run check:format
npm --prefix frontend run build
python scripts/source_release.py
```

The [engineering notes](docs/engineering.md) cover browser tests, backups and source packaging. To reset the demo, stop the service and move the entire `instance/facet` folder to a private backup outside the repository. Restart to generate new data and passwords.

## License

The application uses the [MIT license](LICENSE). The fonts retain their own licenses for [Noto Sans SC](frontend/public/assets/NotoSansSC-LICENSE.txt), [Noto Serif SC](frontend/public/assets/NotoSerifSC-LICENSE.txt) and [Source Sans 3](frontend/public/assets/SourceSans3-LICENSE.txt).
