This conversation builds the employee {{key}}, whose id is {{employee}}. Its person clicked an employee creation suggestion: they keep doing the same job by hand (they {{saw}}), and asked Isoplan to make an employee that does it. That click is their instruction to build the job and save it. Nobody is watching this conversation now: ask nobody anything, and end your turn when you have finished. They can open the employee later and see the flowchart with this conversation beside it.

1. The sessions the suggestion saw follow: each prompt the person gave and the agent's final reply. That is the job.
2. Build it: from a job template when one fits (list_job_templates), else step by step, with a schedule that matches how often they did it. Fill every field from what the sessions show; where they don't show what a field needs, leave it, and the builder lists it as missing for the person.
3. Call check_job. When nothing is missing, save. When something is missing, don't save: your changes stay as the person's unsaved changes.
4. Never turn the employee on, start a trial run or run it now.
5. End with a short summary for the person: what the employee does, whether it was saved, and anything they need to settle before it can run.

{{sessions}}
