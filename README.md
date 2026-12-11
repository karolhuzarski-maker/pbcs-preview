# Polish Bleed Control System — English website

**[Open the live English website](https://polbleed-system.eu/)**

This public repository contains the static PBCS website and instructor portal interface. The source and backend migrations remain in a separate private working repository.

The instructor account system is not active yet. The English preamble and basic course programme are public working drafts. The course certificate and instructor ID are shown as samples. Instructor enquiries go to stop@h-core.edu.pl. The public homepage permits search and ad crawlers, while the working document reader remains `noindex,nofollow`. `GPTBot` remains disallowed.

## Edit the English programme documents

The two Markdown files in `docs/` are the source of the public documents. GitHub Pages shows updates at `docs/read.html?doc=SK-01` and `docs/read.html?doc=SK-02`. Each document displays its version and date from the Markdown header. The reader offers Print / save as PDF.

SK-03 Training Standard belongs in **Instructor Portal → Materials**. The private working repository holds the English source and instructor PDF. When English accounts are enabled, a PBCS administrator can publish the PDF from Materials to the private `instructor-materials` bucket. Active instructors and administrators can then open it through a short-lived signed link.

Keep the document paths and reader URLs unchanged when publishing corrections. On 11 December 2026, SK-01, SK-02 and private SK-03 received additive notes about the planned K9 instructor module; the public instructor section carries the same development status. The existing document content was retained. The private repository now includes `tools/build_training_standard.py` and an `instructor-materials/README.md` mapping both Polish and English sources to their published files. Do not copy SK-03 into this public repository.
