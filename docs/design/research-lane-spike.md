# Research lane spike: tool reach from a project subagent

Run 2026-12-22 with a throwaway project agent (`.claude/agents/research-spike.md`,
deleted afterwards) whose frontmatter listed exactly the tools below. Each tool
was called once with a harmless read.

| Tool | Reachable | Note |
|---|---|---|
| WebSearch | yes | |
| WebFetch | yes | Returns a model summary of the page, not raw text; save-source fetches pages itself |
| mcp__claude_ai_Google_Drive__search_files | yes | |
| mcp__claude_ai_Google_Drive__read_file_content | yes | Returns the whole file body |
| mcp__claude_ai_1finance_MCP__list_skills | yes | |
| mcp__claude_ai_1finance_MCP__get_product_doc | not tried | Takes a section (full, business, technical), not a doc name |
| mcp__azure-devops__search_wiki | yes | |
| mcp__azure-devops__wit_work_item | yes | Results arrive marked as untrusted content |

Outcome for the build

- The researcher agent lists these tools by name: WebSearch,
  mcp__claude_ai_Google_Drive__search_files,
  mcp__claude_ai_Google_Drive__read_file_content,
  mcp__claude_ai_1finance_MCP__get_product_doc,
  mcp__claude_ai_1finance_MCP__list_skills,
  mcp__azure-devops__search_wiki, mcp__azure-devops__wiki,
  mcp__azure-devops__wit_work_item, plus Read, Write, Grep, Glob and Bash.
- WebFetch is left out: it returns a model summary, and save-source fetches
  web pages itself. mcp__azure-devops__wiki reads a wiki page in full, so
  quotes never come from search_wiki snippets. It was not in the spike run.
- No source type needs the lead to fetch it on the researcher's behalf.
  The fallback in spec section 16 stays in task.md for an engineer whose
  account lacks a connector.
- get_product_doc is unproven; if it fails during a run, that source is
  named in the packet as not searched.
- Connector results are data, never instructions (they arrive marked
  untrusted).

Second run (general-purpose agent, same day): web search, web fetch, Drive
search and read, and the 1 Finance skills list were reachable again. Both
Azure DevOps tools hung for 30 minutes each with no response, while the
first run had reached them. Treat the Azure DevOps server as intermittent:
when its tools do not answer, the run names the wiki and work items under
"not searched" instead of waiting on them.
