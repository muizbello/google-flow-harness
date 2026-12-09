# Google Flow image harness: scope and design

Version 0.2 provides project creation, automatic sequencing, conservative image-result matching and pause/resume. Prompt submission has been manually verified. The new creation and completion paths have local test coverage and await live verification.

Current limitations: image settings and project naming remain manual. Automatic runs require Show tile details and Clear prompt on submit. Completion requires a new loaded image with the exact prompt in its nearby single-image container, stable across polls with no visible progress indicator. Ambiguous or missing evidence stops the run for manual review. The panel and Flow tab must stay open. Downloading projects is not implemented.

The goal is to turn a Markdown scene breakdown into one Google Flow project containing separate images generated sequentially. Images are the primary output to limit credit usage. Downloading the project is optional.

The Chrome side panel contains a file picker, prompt preview, queue status and start/pause/resume controls. Plain JavaScript, HTML and CSS use built-in extension APIs without third-party runtime packages. A content script operates the existing signed-in Flow tab. Queue execution stays in the panel rather than the transient background worker, and progress is saved in Chrome local extension storage. Keep the Flow tab open while running; after navigation or interruption, reconcile pending work before resuming.

Markdown uses a project heading and one second-level heading per scene. Validate and preview all scenes before generation. Create one project, submit one image prompt, observe its result, save progress, then continue. Use one image output per scene and wait for completion before submitting the next. Verify those settings in the browser. Pause on errors, login challenges or uncertain submissions; never blindly retry a potentially charged generation. Resume uses the persisted prompts, bound project, and generation attempt IDs; importing another file explicitly replaces the saved queue after confirmation. Treat prompt text as data when rendering the preview.

Optional project download follows only after its browser workflow is verified. Model choice is made in Flow's image settings. Video generation and timeline assembly are outside the initial scope.

The verified entry points are the contenteditable textbox labeled "What do you want to create?" and the submit button labeled "Start generation". Project creation and completion matching still need verification against the current rendered page. Diagnostic exports help inspect those controls without collecting cookies, authorization headers or raw session storage.

Verification before release includes parsing, queue ordering, pause/resume, interruption, project creation and completion-matching tests using simulated browser outcomes; syntax and core/runner type checks; and a small live generation run. Full browser API type checking and lint configuration remain outstanding. CI never signs in to Flow or spends generation credits.
