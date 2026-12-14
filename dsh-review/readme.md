# dsh-review

- **Host**: settings under `$DSH_HOME/review/settings.json` + `/dsh-review/events`, `/dsh-review/jobs`, `/dsh-review/settings`
- **Client**: VS Code iframe bridge (chips / Shift-drag / clipboard / workbench scope / sidebar layout / file & plan open)

## Install

Pack then add (copy, not a source-tree link):

```bash
npm pack ./dsh-review
dsh plugin --profile web add ./dsh-review-2.2.0.tgz --force
```

Or from the repo root: `./install.sh` / `.\install.ps1`.

### Remove

```bash
dsh plugin --profile web remove dsh-review
```
