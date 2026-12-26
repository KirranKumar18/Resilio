# Resilio working instructions

The user wants a running issue history for every coding/deployment task in this project.

- Keep `docs/issue-log.json` up to date with actual issues encountered. Update an existing issue when its outcome changes instead of adding duplicate entries.
- Each issue must explain just three things in simple words: what we tried, why it failed, and the solution or current next step. A short date, title and area may identify the entry.
- Distinguish a confirmed cause from an unconfirmed cause. Never invent a root cause or claim an unresolved issue is fixed.
- Regenerate `output/documents/Resilio_Issue_Log.docx` using `scripts/create-issue-log.py` after a coding task changes the log. Use the documents skill and bundled runtime for Word generation and page review.
- Include real test failures, deployment failures and approval blocks when relevant. Do not manufacture an issue for successful work. Do not put passwords, tokens, customer details or credentials in the issue log.
- Keep this log going alongside the main implementation; logging does not replace completing and testing the requested feature.
- AWS billing deployment was explicitly paused by the user on 21 December 2026 after a permissions approval question. See `infra/BILLING-STATUS.md`. Do not create billing permissions or deploy the staged billing archives until the user authorizes resuming; the staged S3 archives include billing code that is not live.
