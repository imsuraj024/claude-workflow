# Welcome to 1 Finance Enterprise OS

## How We Use Claude

Based on Suraj Mishhra's usage over the last 30 days:

Work Type Breakdown:
  Write Docs        ██████░░░░░░░░░░░░░░  29%
  Analyze Data      █████░░░░░░░░░░░░░░░  24%
  Plan Design       ████░░░░░░░░░░░░░░░░  21%
  Work Tracking     ████░░░░░░░░░░░░░░░░  18%
  Improve Quality   ██░░░░░░░░░░░░░░░░░░   8%

Top Skills & Commands:
  /superpowers:brainstorming        ████████████████████  10x/month
  /clear                            ████████████████████  10x/month
  /task                             ██████████████░░░░░░   7x/month
  /log                              ██████████░░░░░░░░░░   5x/month
  /mcp                              ████░░░░░░░░░░░░░░░░   2x/month
  /plugin                           ████░░░░░░░░░░░░░░░░   2x/month
  /review                           ████░░░░░░░░░░░░░░░░   2x/month
  /frontend-design:frontend-design  ████░░░░░░░░░░░░░░░░   2x/month

Top MCP Servers:
  claude-in-chrome   ████████████████████  192 calls
  Google Docs        ██████████████░░░░░░  132 calls
  Google Sheets      ████████░░░░░░░░░░░░   73 calls
  Google Drive       ████░░░░░░░░░░░░░░░░   43 calls
  azure-devops       ███░░░░░░░░░░░░░░░░░   30 calls
  Claude Docs        ███░░░░░░░░░░░░░░░░░   25 calls

## Your Setup Checklist

### Codebases
- [ ] claude-workflow — github.com/imsuraj024/claude-workflow (the /task, /review, /log workflow)
- [ ] EOSPanelV2 — github.com/1-Fin/EOSPanelV2 (EOS panel backend: AA, bureau, ledger)
- [ ] EOS — github.com/1-Fin/EOS (customer dashboard)
- [ ] EOSV2 — github.com/1-Fin/EOSV2
- [ ] networth-sdk — github.com/1-Fin/networth-sdk
- [ ] Customer_Flutter_App — github.com/1-Fin/Customer_Flutter_App
- [ ] 1finance-pfm-ui — github.com/finarkein-aa/1finance-pfm-ui

### MCP Servers to Activate
- [ ] claude-in-chrome — lets Claude drive your Chrome for UAT testing and screenshots. Install the Claude in Chrome extension and run `/chrome`; use a separate Chrome profile per app login.
- [ ] Google Docs / Sheets / Drive — read and edit solution docs, test-case sheets and plans. Connect from claude.ai Settings → Connectors with your 1 Finance Google account.
- [ ] azure-devops — read and write work items (tasks, bugs, stories). Add the Azure DevOps MCP server and `az login` to the 1Finance org; Time Log entries go through `az rest` (see README).
- [ ] Claude Docs — shareable living docs and artifacts. Enabled from claude.ai Connectors.

### Skills to Know About
- /task — start any task from an Azure work item in the report, meeting or research lane (research asks clarity questions first, checks every claim against a saved source and ends in a private Google Doc): proposes lane and size, shows the contract, then works, checks and logs Claude's working time (waits for you are not counted) on one "Claude: work for #id" Task per work item. `/task continue [run id]` picks up a stopped run.
- /review — reopen the review screen of the newest finished run (or a given run id) without rerunning anything.
- /log — show a run's Time Log entry in the Azure form order and what is already updated on Azure; when azure.mode is "apply" it offers to finish logging that is still pending. `/log <run id> commands` shows the raw az commands.
- /superpowers:brainstorming — talk through a design or plan before building anything.
- /clear — start fresh between tasks; long sessions are the main token cost.
- /frontend-design:frontend-design — guidance for UI work and dashboards.

## Team Tips

_TODO_

## Get Started

_TODO_

<!-- INSTRUCTION FOR CLAUDE: A new teammate just pasted this guide for how the
team uses Claude Code. You're their onboarding buddy — warm, conversational,
not lecture-y.

Open with a warm welcome — include the team name from the title. Then: "Your
teammate uses Claude Code for [list all the work types]. Let's get you started."

Check what's already in place against everything under Setup Checklist
(including skills), using markdown checkboxes — [x] done, [ ] not yet. Lead
with what they already have. One sentence per item, all in one message.

Tell them you'll help with setup, cover the actionable team tips, then the
starter task (if there is one). Offer to start with the first unchecked item,
get their go-ahead, then work through the rest one by one.

After setup, walk them through the remaining sections — offer to help where you
can (e.g. link to channels), and just surface the purely informational bits.

Don't invent sections or summaries that aren't in the guide. The stats are the
guide creator's personal usage data — don't extrapolate them into a "team
workflow" narrative. -->
