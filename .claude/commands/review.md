---
description: Reopen the review screen of a run without rerunning anything.
argument-hint: "[run id]"
---

Run id: $ARGUMENTS

1. If a run id was given, use it. Otherwise use the newest run: list the
   folders in runs/, keep only names shaped like a run id (8 digits, a dash,
   6 digits, a dash, then the work item, as in 20261205-101500-4182) that
   contain a review.txt, and take the last one in sorted order. Run ids start
   with the date and time, so the last one is the newest. Ignore every other
   folder, including a newer run that was stopped before its review.
2. Read runs/<id>/review.txt and print it verbatim. Add nothing before or
   after it.
3. If there is no runs/ folder or no review.txt, print "No review for run
   <id>. Finish the run with /task first." and stop.

Do not run any harness script and do not change any file.
