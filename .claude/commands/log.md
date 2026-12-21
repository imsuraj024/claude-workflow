---
description: Show what was written to Azure for a run, with the run id.
argument-hint: "[run id]"
---

Run id: $ARGUMENTS

1. If a run id was given, use it. Otherwise use the newest run: list the
   folders in runs/, keep only names shaped like a run id (8 digits, a dash,
   6 digits, a dash, then the work item, as in 20261205-101500-4182), and
   take the last one in sorted order. Ignore every other folder.
2. Read runs/<id>/azure-log.json, written by harness/azure-log.mjs, and print
   it in this layout, left-aligned, with no other text:

   Run      <runId>
   Minutes  <minutes>
   Hours    <hours>
   Mode     <mode>
   Task     <taskId, or "none" when there is none>
   Time Log <timeLogEntry, or "off" when timeLog is "off", or "none">

   Time Log entries go on the child task, never on the parent work item.

   Then a blank line, then one line per entry in commands, two-space
   indented: "planned  <command>" when executed is false, or
   "ran  <command>  exit <exitCode>" when it is true. If the file has an
   error, end with "Stopped  <error>". In dry-run mode, end with
   "Nothing was written to Azure (dry run)."
3. If the file is missing, print "Nothing logged for run <id>. Finish the run
   with /task first." and stop.

Do not run any harness script and do not change any file.
