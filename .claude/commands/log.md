---
description: Show what is updated on Azure for a run and what still needs updating, and finish pending logging when azure.mode is apply.
argument-hint: "[run id] [commands]"
---

Arguments: $ARGUMENTS

1. Pick the run. If the arguments hold a run id, use it. Otherwise use the
   newest run that has an azure-log.json: list the folders in runs/, keep only
   names shaped like a run id (8 digits, a dash, 6 digits, a dash, then the
   work item, as in 20261205-101500-4182) that contain azure-log.json, and
   take the last one in sorted order. Ignore every other folder, including a
   newer run that never reached logging.

2. Read runs/<id>/azure-log.json, written by harness/azure-log.mjs. If it is
   missing, print "Nothing logged for run <id>. Finish the run with /task
   first." and stop. Also read azure.mode in config/workflow.config.json: that
   is the mode now, which can differ from the mode saved in the file.

3. If the arguments hold the word "commands", or the file has no entry
   (azure-log stopped before it planned anything), print the raw view and
   stop: Run, Minutes, Hours, Mode, Task and Time Log lines, leaving out any
   the file has no value for, then one line per entry in commands, two-space
   indented: "planned  <command>" when executed is false, or
   "ran  <command>  exit <exitCode>" when it is true. End with
   "Stopped  <error>" when the file has an error.

4. Otherwise print the plain view. Every write step whose done is not true,
   including one that failed, is still to update. Leave out the read steps
   (whoami, count, find, show). Use the real Task id (#<entry.taskId>) once
   there is one.

   Read the entry and steps fields; do not parse command text. entry is
   { taskId, taskTitle, minutes, hours, date, type, comment }; steps is
   [{ step, done }]. A write step (create, link, timelog, update) is updated
   when its done is true. In a dry run entry.taskId is null and every done is
   false.

   First the Time Log entry, in the Azure Time Log form order, from entry:
   Hours and Mins split from minutes (75 min is 1 and 15), Date, Type and
   Comment. Its status is "updated" or "still to update" by
   the rule above, or "off" when timeLog is "off" (then print no table).

   Then the other write steps as lines:
   - create: Task "<entry.taskTitle>" under #<workItem>
   - link: Task linked under #<workItem>
   - update: Completed Work +<entry.hours> h on the Task
   When action is "none", the Task already had this time: say so under
   Updated on Azure.

   Layout, left-aligned, no other text:

   Run <runId> for #<workItem>

   Time Log  <status>, on the child Task, never on #<workItem>

   | Hours | Mins | Date | Type | Comment |
   |---|---|---|---|---|
   | <h> | <m> | <YYYY-MM-DD> | <type> | <comment> |

   Updated on Azure
     <one line per updated step, or "Nothing yet.">

   Do not list pending steps; step 5 still uses them.

   Then, only when it applies, one last line:
   - the file has an error: "Stopped  <error>"
   - pending steps and azure.mode is "dry-run": "To write it, set azure.mode
     to "apply" in config/workflow.config.json, then run /log <runId> again."

5. Finish pending logging. Only when there are pending steps and azure.mode in
   the config is "apply": ask with selectable choices, "Finish logging" first,
   then "Not now". On "Finish logging", run
   node harness/azure-log.mjs --run <runId>
   (never add --finish or --apply; it logs the time measured when the run
   finished), then read runs/<id>/azure-log.json again and print the
   plain view once more. A rerun never logs the same run twice: it reuses the
   child Task and the Time Log entry id claude-run-<runId>.

Time Log entries go on the child Task, never on the parent work item. Do not
change any file yourself; only harness/azure-log.mjs writes, in step 5.
